import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import type { Account, Character, ProfileSummary, StateResponse, DirectThreadSummary } from "../../../shared/types";
import { api, ApiError, onTokensChange, refreshSession, setTokens, type AuthResponse, type UniverseMeta } from "./api";

// L'état vit sur le serveur ; l'application en garde une copie qu'elle rafraîchit régulièrement.
// Le profil choisi est mémorisé sur l'appareil (chaque personne choisit le sien au lancement).

export type ToastKind = "error" | "success" | "info";

const KEY_TOKENS = "multivers.session"; // jetons d'accès et de rafraîchissement
const KEY_OLD_TOKEN = "multivers.token"; // ancien format (avant la connexion par e-mail)
const KEY_PROFILE = "multivers.profileId";
const KEY_UNIVERSE = "multivers.universeId";

interface Store {
  ready: boolean;
  account: Account | null; // compte connecté
  isAdmin: boolean; // peut créer des invitations
  profiles: ProfileSummary[]; // personas du compte
  universes: UniverseMeta[];
  profileId: string | null;
  universeId: string;
  data: StateResponse | null;
  direct: DirectThreadSummary[]; // conversations avec les autres joueurs
  offset: number; // heure serveur - heure locale
  toast?: { msg: string; kind: ToastKind; id: number };

  init: () => Promise<void>;
  // Ouvre la session à partir d'une réponse de connexion (code e-mail, ancien mot de passe, rattachement d'e-mail).
  startSession: (r: AuthResponse) => Promise<void>;
  logout: () => Promise<void>;
  loadProfiles: () => Promise<void>;
  selectProfile: (id: string | null) => Promise<void>;
  setUniverse: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  // Exécute une action serveur qui renvoie l'état complet, et l'applique.
  run: <T extends StateResponse>(fn: (pid: string, uid: string) => Promise<T>) => Promise<T | undefined>;
  showToast: (msg: string, kind?: ToastKind) => void;
}

export const useStore = create<Store>((set, get) => ({
  ready: false,
  account: null,
  isAdmin: false,
  profiles: [],
  universes: [],
  profileId: null,
  universeId: "harry-potter",
  data: null,
  direct: [],
  offset: 0,

  init: async () => {
    // Jetons renouvelés en arrière-plan : on les sauvegarde ; session perdue : retour à la connexion.
    onTokensChange((t) => {
      if (t) void AsyncStorage.setItem(KEY_TOKENS, JSON.stringify(t));
      else void get().logout();
    });
    const [saved, pid, uid] = await Promise.all([AsyncStorage.getItem(KEY_TOKENS), AsyncStorage.getItem(KEY_PROFILE), AsyncStorage.getItem(KEY_UNIVERSE)]);
    void AsyncStorage.removeItem(KEY_OLD_TOKEN);
    if (uid) set({ universeId: uid });
    try {
      set({ universes: await api.universes() });
      const t = saved ? (JSON.parse(saved) as AuthResponse) : null;
      if (t && t.refreshExpiresAt > Date.now()) {
        setTokens(t);
        if (t.accessExpiresAt - Date.now() < 60_000) await refreshSession();
        const me = await api.me();
        const valid = pid && me.personas.some((p) => p.id === pid) ? pid : null;
        set({ account: me.account, profiles: me.personas, profileId: valid, isAdmin: !!me.isAdmin });
        if (valid && me.account.email) await get().refresh();
      }
    } catch (e) {
      if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) get().showToast((e as Error).message);
    } finally {
      set({ ready: true });
    }
  },

  startSession: async (r) => {
    const t = { accessToken: r.accessToken, accessExpiresAt: r.accessExpiresAt, refreshToken: r.refreshToken, refreshExpiresAt: r.refreshExpiresAt };
    setTokens(t);
    await AsyncStorage.setItem(KEY_TOKENS, JSON.stringify(t));
    set({ account: r.account, profiles: r.personas, profileId: null, data: null });
    api.me().then((m) => set({ isAdmin: !!m.isAdmin })).catch(() => {});
    if (r.claimed) get().showToast(`${r.claimed} persona${r.claimed > 1 ? "s" : ""} existante${r.claimed > 1 ? "s" : ""} rattachée${r.claimed > 1 ? "s" : ""} à ton compte`, "success");
  },

  logout: async () => {
    if (get().account) await api.logout().catch(() => {});
    setTokens(null);
    await AsyncStorage.multiRemove([KEY_TOKENS, KEY_PROFILE]);
    set({ account: null, profiles: [], profileId: null, data: null, direct: [], isAdmin: false });
  },

  loadProfiles: async () => {
    try {
      set({ profiles: await api.profiles() });
    } catch (e) {
      get().showToast((e as Error).message);
    }
  },

  selectProfile: async (id) => {
    set({ profileId: id, data: null, direct: [] });
    if (id) {
      await AsyncStorage.setItem(KEY_PROFILE, id);
      await get().refresh();
    } else {
      await AsyncStorage.removeItem(KEY_PROFILE);
    }
  },

  setUniverse: async (id) => {
    set({ universeId: id, data: null, direct: [] });
    await AsyncStorage.setItem(KEY_UNIVERSE, id);
    await get().refresh();
  },

  refresh: async () => {
    const { profileId, universeId } = get();
    if (!profileId) return;
    try {
      const [data, direct] = await Promise.all([api.state(profileId, universeId), api.directList(profileId, universeId).catch(() => null)]);
      if (get().profileId === profileId) set({ data, offset: data.now - Date.now(), ...(direct ? { direct } : {}) });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) await get().selectProfile(null);
    }
  },

  run: async (fn) => {
    const { profileId, universeId } = get();
    if (!profileId) return;
    try {
      const data = await fn(profileId, universeId);
      set({ data, offset: data.now - Date.now() });
      return data;
    } catch (e) {
      get().showToast((e as Error).message);
    }
  },

  showToast: (msg, kind = "error") => {
    const id = Date.now();
    set({ toast: { msg, kind, id } });
    setTimeout(() => get().toast?.id === id && set({ toast: undefined }), 3800);
  },
}));

// ---------- Sélecteurs ----------

export function useCharacters(): Character[] {
  return useStore((s) => s.data?.characters) ?? [];
}

export function useCharacter(id: string | undefined): Character | undefined {
  return useCharacters().find((c) => c.id === id);
}

export const serverNow = () => Date.now() + useStore.getState().offset;

// Faut-il rafraîchir souvent ? (génération en cours ou contenus qui doivent encore « arriver »)
export function isBusy(d: StateResponse | null): boolean {
  if (!d) return false;
  const now = serverNow();
  const s = d.state;
  return (
    !!s.feedPending ||
    s.posts.some((p) => p.pending || (p.wave && p.wave.end > now)) ||
    s.conversations.some((c) => c.pending || c.messages.some((m) => m.createdAt > now)) ||
    (s.stories ?? []).some((r) => r.pending || r.entries.some((e) => e.createdAt > now))
  );
}
