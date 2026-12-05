import { Alert, Platform } from "react-native";
import type { Comment, Conversation, Post, Stats } from "../../../shared/types";

export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return (n / 1000).toFixed(1).replace(".", ",").replace(",0", "") + " k";
  if (n < 1_000_000) return Math.round(n / 1000) + " k";
  return (n / 1_000_000).toFixed(1).replace(".", ",").replace(",0", "") + " M";
}

export function timeAgo(t: number, now: number): string {
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 10) return "à l'instant";
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

// Compteurs affichés : ils « montent » progressivement pendant la vague de réactions.
export function displayedStats(p: Post, now: number): Stats {
  const w = p.wave;
  if (!w || now >= w.end) return p.stats;
  const k = Math.max(0, Math.min(1, (now - w.start) / (w.end - w.start)));
  const e = 1 - Math.pow(1 - k, 2);
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * e);
  return { likes: lerp(w.from.likes, p.stats.likes), reposts: lerp(w.from.reposts, p.stats.reposts), views: lerp(w.from.views, p.stats.views) };
}

// Seuls les commentaires « arrivés » sont visibles.
export function visibleComments(list: Comment[], now: number): Comment[] {
  return list.filter((c) => c.createdAt <= now).map((c) => ({ ...c, replies: visibleComments(c.replies, now) }));
}

export function countComments(list: Comment[]): number {
  return list.reduce((n, c) => n + 1 + countComments(c.replies), 0);
}

export function unreadCount(c: Conversation, now: number): number {
  return c.messages.filter((m) => m.from !== "me" && m.createdAt > c.lastReadAt && m.createdAt <= now).length;
}

export function confirm(message: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(message));
  return new Promise((resolve) =>
    Alert.alert("Confirmation", message, [
      { text: "Annuler", style: "cancel", onPress: () => resolve(false) },
      { text: "OK", style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}

// Nom court d'un personnage : nom d'usage s'il est défini (« Rogue »), sinon le prénom.
export function shortName(c: { name: string; shortName?: string }): string {
  return c.shortName || c.name.split(" ")[0];
}
