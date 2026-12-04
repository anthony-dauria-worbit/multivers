import Constants from "expo-constants";
import { Platform } from "react-native";
import type { Account, Character, Persona, ProfileSummary, StateResponse } from "../../../shared/types";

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
  ) {
    super(message);
  }
}

// Jeton de session (renseigné par le store après connexion) et réaction à une session expirée.
let authToken: string | null = null;
let onUnauthorized: (() => void) | null = null;
export function setAuthToken(t: string | null) {
  authToken = t;
}
export function setOnUnauthorized(fn: () => void) {
  onUnauthorized = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  try {
    res = await fetch(`${API_BASE}/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError("Serveur injoignable. Vérifie que le Mac est allumé et que le serveur tourne.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && authToken && !path.startsWith("/auth/login")) onUnauthorized?.();
  if (!res.ok) throw new ApiError((data as { error?: string }).error || `Erreur ${res.status}`, res.status);
  return data as T;
}

export interface AuthResponse {
  token: string;
  account: Account;
  personas: ProfileSummary[];
  claimed?: number;
}

export interface UniverseMeta {
  id: string;
  name: string;
  emoji: string;
  tagline: string;
  appName: string;
  accent: string;
}

const U = (pid: string, uid: string) => `/personas/${pid}/universes/${uid}`;

export const api = {
  authConfig: () => request<{ inviteRequired: boolean }>("GET", "/auth/config"),
  signup: (b: { username: string; password: string; displayName?: string; inviteCode?: string }) => request<AuthResponse>("POST", "/auth/signup", b),
  login: (b: { username: string; password: string }) => request<AuthResponse>("POST", "/auth/login", b),
  me: () => request<{ account: Account; personas: ProfileSummary[] }>("GET", "/auth/me"),
  logout: () => request<unknown>("POST", "/auth/logout"),
  changePassword: (current: string, next: string) => request<unknown>("POST", "/auth/password", { current, next }),

  profiles: () => request<ProfileSummary[]>("GET", "/personas"),
  createProfile: (p: { name: string; avatar: string; color: string; description?: string }) => request<ProfileSummary>("POST", "/personas", p),
  updateProfile: (id: string, p: Partial<ProfileSummary>) => request<ProfileSummary>("PATCH", `/personas/${id}`, p),
  deleteProfile: (id: string) => request<unknown>("DELETE", `/personas/${id}`),
  universes: () => request<UniverseMeta[]>("GET", "/universes"),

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
  markRead: (pid: string, uid: string, cid: string, at: number) =>
    request<StateResponse>("POST", `${U(pid, uid)}/conversations/${cid}/read`, { at }),

  forget: (pid: string, uid: string, factId: string) => request<StateResponse>("DELETE", `${U(pid, uid)}/memory/${factId}`),
  clearError: (pid: string, uid: string) => request<StateResponse>("POST", `${U(pid, uid)}/clear-error`),
};
