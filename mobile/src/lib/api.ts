import Constants from "expo-constants";
import { Platform } from "react-native";
import type { Account, AuthTokens, Character, Persona, PersonaField, ProfileSummary, StateResponse, StoryTemplate, DirectEntry, DirectMessage, DirectThreadSummary, PublicPersona } from "../../../shared/types";

// Adresse du serveur (le Mac qui fait tourner l'IA).
// - Web servi par le serveur lui-même (PWA) : même origine.
// - Web en développement (Expo sur le port 8081) : même machine, port 3001.
// - Application native : EXPO_PUBLIC_API_URL, sinon l'IP de la machine de développement.
function resolveBase(): string {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return env.replace(/\/$/, "");
  if (Platform.OS === "web" && typeof window !== "undefined") {
    const { protocol, hostname, port } = window.location;
    return port === "8081" ? `${protocol}//${hostname}:3001` : "";
  }
  const host = Constants.expoConfig?.hostUri?.split(":")[0] ?? "localhost";
  return `http://${host}:3001`;
}

export const API_BASE = resolveBase();

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
    public code?: string,
  ) {
    super(message);
  }
}

// Session : jeton d'accès (24 h) + jeton de rafraîchissement. Quand le jeton d'accès expire,
// l'API le renouvelle automatiquement (une seule fois, même si plusieurs requêtes échouent en même temps).
let tokens: AuthTokens | null = null;
let onTokens: ((t: AuthTokens | null) => void) | null = null;
let refreshing: Promise<boolean> | null = null;
export function setTokens(t: AuthTokens | null) {
  tokens = t;
}
// Le store est prévenu à chaque renouvellement (pour sauvegarder) ou en cas de session perdue (null).
export function onTokensChange(fn: (t: AuthTokens | null) => void) {
  onTokens = fn;
}

const REQUEST_TIMEOUT_MS = 170_000;

async function rawFetch(method: string, path: string, body?: unknown, withAuth = true): Promise<Response> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (withAuth && tokens) headers.Authorization = `Bearer ${tokens.accessToken}`;
  // Délai maximal : une requête jamais aboutie (réseau coupé, téléphone en veille) ne doit pas
  // bloquer l'interface indéfiniment. Le serveur abandonne lui-même une génération après 150 s.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`${API_BASE}/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) throw new ApiError("Le serveur met trop de temps à répondre. Réessaie.");
    throw new ApiError("Serveur injoignable. Vérifie ta connexion internet.");
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshSession(): Promise<boolean> {
  if (!tokens?.refreshToken) return false;
  refreshing ??= (async () => {
    try {
      const res = await rawFetch("POST", "/auth/refresh", { refreshToken: tokens!.refreshToken }, false);
      if (!res.ok) throw new Error("refresh");
      const data = (await res.json()) as AuthTokens;
      tokens = { accessToken: data.accessToken, accessExpiresAt: data.accessExpiresAt, refreshToken: data.refreshToken, refreshExpiresAt: data.refreshExpiresAt };
      onTokens?.(tokens);
      return true;
    } catch {
      tokens = null;
      onTokens?.(null);
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  // Jeton sur le point d'expirer : on le renouvelle avant l'appel.
  if (tokens && tokens.accessExpiresAt - Date.now() < 60_000 && !path.startsWith("/auth/")) await refreshSession();
  let res = await rawFetch(method, path, body);
  if (res.status === 401 && tokens) {
    const err = (await res.clone().json().catch(() => ({}))) as { code?: string };
    if (err.code === "token_expired" && (await refreshSession())) res = await rawFetch(method, path, body);
    else if (err.code === "unauthenticated") {
      tokens = null;
      onTokens?.(null);
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { error?: string }).error || `Erreur ${res.status}`, res.status, (data as { code?: string }).code);
  return data as T;
}

export interface InviteInfo {
  id: string;
  hint: string;
  label: string;
  createdAt: number;
  expiresAt: number;
  usedBy?: string;
  usedAt?: number;
  revoked?: boolean;
}

export interface AuthResponse extends AuthTokens {
  account: Account;
  personas: ProfileSummary[];
  claimed?: number;
  isNew?: boolean;
  emailRequired?: boolean;
}

export interface UniverseMeta {
  personaFields: PersonaField[];
  id: string;
  name: string;
  emoji: string;
  tagline: string;
  appName: string;
  accent: string;
}

const U = (pid: string, uid: string) => `/personas/${pid}/universes/${uid}`;

export const api = {
  // Messages entre joueurs
  directory: (pid: string, uid: string) => request<PublicPersona[]>("GET", `${U(pid, uid)}/directory`),
  directList: (pid: string, uid: string) => request<DirectThreadSummary[]>("GET", `${U(pid, uid)}/direct`),
  directOpen: (pid: string, uid: string, personaId: string) => request<DirectThreadSummary>("POST", `${U(pid, uid)}/direct`, { personaId }),
  directGet: (pid: string, uid: string, tid: string, since = 0) => request<DirectEntry>("GET", `${U(pid, uid)}/direct/${tid}?since=${since}`),
  directSend: (pid: string, uid: string, tid: string, text: string) => request<DirectMessage>("POST", `${U(pid, uid)}/direct/${tid}/messages`, { text }),
  directRead: (pid: string, uid: string, tid: string) => request<unknown>("POST", `${U(pid, uid)}/direct/${tid}/read`),
  directHide: (pid: string, uid: string, tid: string) => request<unknown>("DELETE", `${U(pid, uid)}/direct/${tid}`),
  directDeleteMessage: (pid: string, uid: string, tid: string, mid: string) => request<unknown>("DELETE", `${U(pid, uid)}/direct/${tid}/messages/${mid}`),
  directSuggest: (pid: string, uid: string, tid: string, draft: string) => request<{ text: string }>("POST", `${U(pid, uid)}/direct/${tid}/suggest`, { draft }),
  directSmartReplies: (pid: string, uid: string, tid: string) => request<{ replies: string[] }>("POST", `${U(pid, uid)}/direct/${tid}/smart-replies`),
  directTimeskip: (pid: string, uid: string, tid: string, scale: string) => request<DirectMessage>("POST", `${U(pid, uid)}/direct/${tid}/timeskip`, { scale }),
  player: (pid: string, uid: string, personaId: string) => request<PublicPersona>("GET", `${U(pid, uid)}/players/${personaId}`),
  authConfig: () => request<{ inviteRequired: boolean; emailConfigured: boolean }>("GET", "/auth/config"),
  // Connexion par e-mail : code à usage unique
  requestCode: (email: string) => request<{ sent: boolean }>("POST", "/auth/request-code", { email }),
  verifyCode: (b: { email: string; code: string; inviteCode?: string }) => request<AuthResponse>("POST", "/auth/verify", b),
  legacyLogin: (b: { username: string; password: string }) => request<AuthResponse>("POST", "/auth/legacy-login", b),
  linkEmailRequest: (email: string) => request<{ sent: boolean }>("POST", "/auth/link-email/request", { email }),
  linkEmailVerify: (email: string, code: string) => request<AuthResponse>("POST", "/auth/link-email/verify", { email, code }),
  me: () => request<{ account: Account; personas: ProfileSummary[]; isAdmin?: boolean }>("GET", "/auth/me"),
  // Invitations (liens à usage unique, administrateur uniquement)
  invites: () => request<InviteInfo[]>("GET", "/invites"),
  createInvite: (label: string) => request<{ code: string; invite: InviteInfo }>("POST", "/invites", { label }),
  revokeInvite: (id: string) => request<unknown>("DELETE", `/invites/${id}`),
  checkInvite: (code: string) => request<{ valid: boolean; invitedBy: string | null }>("GET", `/invite-check?code=${encodeURIComponent(code)}`),
  logout: () => request<unknown>("POST", "/auth/logout"),

  profiles: () => request<ProfileSummary[]>("GET", "/personas"),
  createProfile: (p: { name: string; avatar: string; color: string; description?: string }) => request<ProfileSummary>("POST", "/personas", p),
  updateProfile: (id: string, p: Partial<ProfileSummary>) => request<ProfileSummary>("PATCH", `/personas/${id}`, p),
  deleteProfile: (id: string) => request<unknown>("DELETE", `/personas/${id}`),
  universes: () => request<UniverseMeta[]>("GET", "/universes"),

  // Histoires originales : bibliothèque partagée
  listStories: (universeId: string) => request<StoryTemplate[]>("GET", `/stories?universeId=${encodeURIComponent(universeId)}`),
  getStory: (id: string) => request<StoryTemplate>("GET", `/stories/${id}`),
  createStory: (b: Partial<StoryTemplate>) => request<StoryTemplate>("POST", "/stories", b),
  updateStory: (id: string, b: Partial<StoryTemplate>) => request<StoryTemplate>("PATCH", `/stories/${id}`, b),
  deleteStory: (id: string) => request<unknown>("DELETE", `/stories/${id}`),
  assistStory: (b: Partial<StoryTemplate>) => request<Record<string, string>>("POST", "/assist/story", b),
  // Parties (par persona)
  startStory: (pid: string, uid: string, templateId: string, roleId: string | null) =>
    request<StateResponse & { runId: string }>("POST", `${U(pid, uid)}/story-runs`, { templateId, roleId }),
  deleteRun: (pid: string, uid: string, rid: string) => request<StateResponse>("DELETE", `${U(pid, uid)}/story-runs/${rid}`),
  storyEntry: (pid: string, uid: string, rid: string, text: string, mode: "narration" | "dialogue") =>
    request<StateResponse>("POST", `${U(pid, uid)}/story-runs/${rid}/entries`, { text, mode }),
  storyContinue: (pid: string, uid: string, rid: string) => request<StateResponse>("POST", `${U(pid, uid)}/story-runs/${rid}/continue`),
  storyRegenerate: (pid: string, uid: string, rid: string) => request<StateResponse>("POST", `${U(pid, uid)}/story-runs/${rid}/regenerate`),
  storyRewind: (pid: string, uid: string, rid: string, entryId: string) => request<StateResponse>("POST", `${U(pid, uid)}/story-runs/${rid}/rewind`, { entryId }),
  storySuggest: (pid: string, uid: string, rid: string, mode: "narration" | "dialogue", draft: string) =>
    request<{ text: string }>("POST", `${U(pid, uid)}/story-runs/${rid}/suggest`, { mode, draft }),
  // ✨ Génère les champs vides (ou ceux listés dans targets : « base:appearance », « extra:house »…) d'une persona.
  assistPersona: (b: { universeId: string; fields: Record<string, string>; extra: Record<string, string>; targets?: string[] }) =>
    request<{ fields: Record<string, string>; extra: Record<string, string> }>("POST", "/assist/persona", b),

  state: (pid: string, uid: string) => request<StateResponse>("GET", U(pid, uid)),
  upload: (dataUrl: string) => request<{ url: string }>("POST", "/uploads", { data: dataUrl }),
  setCharacterAvatar: (pid: string, uid: string, cid: string, avatar: string) =>
    request<StateResponse>("PATCH", `${U(pid, uid)}/characters/${cid}/avatar`, { avatar }),
  suggest: (pid: string, uid: string, b: { kind: "post" | "message"; actingAs?: string | null; conversationId?: string; draft?: string }) =>
    request<{ text: string }>("POST", `${U(pid, uid)}/suggest`, b),
  settings: (pid: string, uid: string, b: { persona?: Partial<Persona>; context?: string; autoplay?: boolean }) =>
    request<StateResponse>("PATCH", `${U(pid, uid)}/settings`, b),
  reset: (pid: string, uid: string) => request<StateResponse>("POST", `${U(pid, uid)}/reset`),
  addCharacter: (pid: string, uid: string, c: Partial<Character>) => request<StateResponse>("POST", `${U(pid, uid)}/characters`, c),
  removeCharacter: (pid: string, uid: string, cid: string) => request<StateResponse>("DELETE", `${U(pid, uid)}/characters/${cid}`),

  publish: (pid: string, uid: string, text: string, actingAs: string | null, image?: string) =>
    request<StateResponse>("POST", `${U(pid, uid)}/posts`, { text, actingAs, image }),
  deletePost: (pid: string, uid: string, postId: string) => request<StateResponse>("DELETE", `${U(pid, uid)}/posts/${postId}`),
  moreReactions: (pid: string, uid: string, postId: string) => request<StateResponse>("POST", `${U(pid, uid)}/posts/${postId}/more`),
  comment: (pid: string, uid: string, postId: string, text: string, parentId?: string) =>
    request<StateResponse>("POST", `${U(pid, uid)}/posts/${postId}/comments`, { text, parentId }),
  like: (pid: string, uid: string, postId: string) => request<StateResponse>("POST", `${U(pid, uid)}/posts/${postId}/like`),
  repost: (pid: string, uid: string, postId: string) => request<StateResponse>("POST", `${U(pid, uid)}/posts/${postId}/repost`),
  likeComment: (pid: string, uid: string, postId: string, cid: string) =>
    request<StateResponse>("POST", `${U(pid, uid)}/posts/${postId}/comments/${cid}/like`),
  feed: (pid: string, uid: string, count: number, characterId?: string) =>
    request<StateResponse>("POST", `${U(pid, uid)}/feed`, { count, characterId }),

  openConversation: (pid: string, uid: string, participantIds: string[], title?: string) =>
    request<StateResponse & { conversationId: string }>("POST", `${U(pid, uid)}/conversations`, { participantIds, title }),
  updateConversation: (pid: string, uid: string, cid: string, b: { title?: string; participantIds?: string[] }) =>
    request<StateResponse>("PATCH", `${U(pid, uid)}/conversations/${cid}`, b),
  deleteConversation: (pid: string, uid: string, cid: string) => request<StateResponse>("DELETE", `${U(pid, uid)}/conversations/${cid}`),
  sendMessage: (pid: string, uid: string, cid: string, text: string) =>
    request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/messages`, { text }),
  continueChat: (pid: string, uid: string, cid: string) => request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/continue`),
  // Outils façon Character.AI
  regenerate: (pid: string, uid: string, cid: string) => request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/regenerate`),
  selectVersion: (pid: string, uid: string, cid: string, index: number) =>
    request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/version`, { index }),
  rewind: (pid: string, uid: string, cid: string, messageId: string) =>
    request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/rewind`, { messageId }),
  editMessage: (pid: string, uid: string, cid: string, mid: string, text: string) =>
    request<StateResponse>("PATCH", `${U(pid, uid)}/conversations/${cid}/messages/${mid}`, { text }),
  restartConversation: (pid: string, uid: string, cid: string) =>
    request<StateResponse & { forgotten: number }>("POST", `${U(pid, uid)}/conversations/${cid}/restart`),
  skipTime: (pid: string, uid: string, cid: string, scale: "hours" | "day" | "week" | "month" | "auto") =>
    request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/timeskip`, { scale }),
  smartReplies: (pid: string, uid: string, cid: string) => request<{ replies: string[] }>("POST", `${U(pid, uid)}/conversations/${cid}/smart-replies`),
  markRead: (pid: string, uid: string, cid: string, at: number) =>
    request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/read`, { at }),

  forget: (pid: string, uid: string, factId: string) => request<StateResponse>("DELETE", `${U(pid, uid)}/memory/${factId}`),
  clearError: (pid: string, uid: string) => request<StateResponse>("POST", `${U(pid, uid)}/clear-error`),
};
