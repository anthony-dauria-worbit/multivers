import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import type { Account, Character, ProfileSummary, StateResponse } from "../../../shared/types";
import { api, ApiError, setAuthToken, setOnUnauthorized, type UniverseMeta } from "./api";

// L'état vit sur le serveur ; l'application en garde une copie qu'elle rafraîchit régulièrement.
// Le profil choisi est mémorisé sur l'appareil (chaque personne choisit le sien au lancement).

export type ToastKind = "error" | "success" | "info";

const KEY_TOKEN = "multivers.token";
const KEY_PROFILE = "multivers.profileId";
const KEY_UNIVERSE = "multivers.universeId";

interface Store {
  ready: boolean;
  account: Account | null; // compte connecté
  profiles: ProfileSummary[]; // personas du compte
  universes: UniverseMeta[];
  profileId: string | null;
  universeId: string;
  data: StateResponse | null;
  offset: number; // heure serveur - heure locale
  toast?: { msg: string; kind: ToastKind; id: number };

  init: () => Promise<void>;
  authenticate: (mode: "login" | "signup", b: { username: string; password: string; displayName?: string; inviteCode?: string }) => Promise<string | null>;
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
  profiles: [],
  universes: [],
  profileId: null,
  universeId: "harry-potter",
  data: null,
  offset: 0,

  init: async () => {
    setOnUnauthorized(() => void get().logout());
    const [token, pid, uid] = await Promise.all([AsyncStorage.getItem(KEY_TOKEN), AsyncStorage.getItem(KEY_PROFILE), AsyncStorage.getItem(KEY_UNIVERSE)]);
    if (uid) set({ universeId: uid });
    try {
      set({ universes: await api.universes() });
      if (token) {
        setAuthToken(token);
        const me = await api.me();
        const valid = pid && me.personas.some((p) => p.id === pid) ? pid : null;
        set({ account: me.account, profiles: me.personas, profileId: valid });
        if (valid) await get().refresh();
      }
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) get().showToast((e as Error).message);
    } finally {
      set({ ready: true });
    }
  },

  // Connexion ou inscription. Renvoie un message d'erreur, ou null si tout va bien.
  authenticate: async (mode, b) => {
    try {
      const r = mode === "login" ? await api.login(b) : await api.signup(b);
      setAuthToken(r.token);
      await AsyncStorage.setItem(KEY_TOKEN, r.token);
      set({ account: r.account, profiles: r.personas, profileId: null, data: null });
      if (r.claimed) get().showToast(`${r.claimed} persona${r.claimed > 1 ? "s" : ""} existante${r.claimed > 1 ? "s" : ""} rattachée${r.claimed > 1 ? "s" : ""} à ton compte`, "success");
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  },

  logout: async () => {
    if (get().account) await api.logout().catch(() => {});
    setAuthToken(null);
    await AsyncStorage.multiRemove([KEY_TOKEN, KEY_PROFILE]);
    set({ account: null, profiles: [], profileId: null, data: null });
  },

  loadProfiles: async () => {
    try {
      set({ profiles: await api.profiles() });
    } catch (e) {
      get().showToast((e as Error).message);
    }
  },

  selectProfile: async (id) => {
    set({ profileId: id, data: null });
    if (id) {
      await AsyncStorage.setItem(KEY_PROFILE, id);
      await get().refresh();
    } else {
      await AsyncStorage.removeItem(KEY_PROFILE);
    }
  },

  setUniverse: async (id) => {
    set({ universeId: id, data: null });
    await AsyncStorage.setItem(KEY_UNIVERSE, id);
    await get().refresh();
  },

  refresh: async () => {
    const { profileId, universeId } = get();
    if (!profileId) return;
    try {
      const data = await api.state(profileId, universeId);
      if (get().profileId === profileId) set({ data, offset: data.now - Date.now() });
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
    s.conversations.some((c) => c.pending || c.messages.some((m) => m.createdAt > now))
  );
}
