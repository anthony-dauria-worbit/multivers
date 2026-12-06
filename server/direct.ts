// Messages entre joueurs : conversations persona à persona entre comptes différents, et annuaire
// des personas d'un univers. Stockage partagé (DATA_DIR/direct.json), indépendant des données
// propres à chaque persona.
import fs from "node:fs";
import path from "node:path";
import type { DirectEntry, DirectMessage, DirectThread, DirectThreadSummary, PublicPersona } from "../shared/types";
import { effectivePersona } from "./context";
import { GenerationError } from "./errors";
import { DATA_DIR, getProfile, getState, listProfiles, uid } from "./store";

const FILE = path.join(DATA_DIR, "direct.json");
const MAX_TEXT = 2000;
const MAX_MESSAGES = 2000; // par conversation (les plus anciens sont retirés au-delà)

let threads: DirectThread[] = (() => {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) as DirectThread[];
  } catch {
    return [];
  }
})();

let timer: NodeJS.Timeout | undefined;
function save() {
  clearTimeout(timer);
  timer = setTimeout(flushDirect, 200);
}
export function flushDirect() {
  clearTimeout(timer);
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(threads), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

// Identité publique d'une persona dans un univers (jamais l'e-mail ni le compte).
export function publicPersona(personaId: string, universeId: string): PublicPersona {
  try {
    const p = getProfile(personaId);
    const persona = effectivePersona(personaId, getState(personaId, universeId));
    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      color: p.color,
      handle: persona.handle,
      description: p.description ?? "",
      role: persona.role,
      extra: persona.extra ?? {},
      age: p.age ?? "",
      appearance: p.appearance ?? "",
    };
  } catch {
    return { id: personaId, name: "Persona supprimée", avatar: "👻", color: "#555", handle: "", description: "", role: "", extra: {}, deleted: true };
  }
}

// Annuaire : les personas des AUTRES comptes (on n'écrit pas à soi-même).
export function directory(personaId: string, universeId: string): PublicPersona[] {
  const me = getProfile(personaId);
  return listProfiles()
    .filter((p) => p.accountId && p.accountId !== me.accountId)
    .sort((a, b) => a.name.localeCompare(b.name, "fr"))
    .map((p) => publicPersona(p.id, universeId));
}

// Fiche publique d'une persona de joueur (depuis l'annuaire ou une conversation).
export function playerSheet(universeId: string, personaId: string): PublicPersona {
  const p = getProfile(personaId);
  if (!p.accountId) throw new GenerationError("Persona introuvable.", 404);
  return publicPersona(personaId, universeId);
}

export function findThread(personaId: string, threadId: string): DirectThread {
  const t = threads.find((x) => x.id === threadId && x.memberIds.includes(personaId));
  if (!t) throw new GenerationError("Conversation introuvable.", 404);
  return t;
}

function summary(t: DirectThread, personaId: string): DirectThreadSummary {
  const lastRead = t.lastReadAt[personaId] ?? 0;
  const last = t.messages[t.messages.length - 1];
  return {
    id: t.id,
    universeId: t.universeId,
    members: t.memberIds.filter((id) => id !== personaId).map((id) => publicPersona(id, t.universeId)),
    last: last ?? null,
    unread: t.messages.filter((m) => m.from !== personaId && m.from !== "narrator" && m.createdAt > lastRead).length,
    updatedAt: t.updatedAt,
  };
}

export function listThreads(personaId: string, universeId: string): DirectThreadSummary[] {
  return threads
    .filter((t) => t.universeId === universeId && t.memberIds.includes(personaId) && !t.hiddenFor?.includes(personaId))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((t) => summary(t, personaId));
}

// Ouvre (ou retrouve) la conversation privée avec une autre persona.
export function openThread(personaId: string, universeId: string, otherId: unknown): DirectThreadSummary {
  if (typeof otherId !== "string" || otherId === personaId) throw new GenerationError("Destinataire invalide.", 400);
  const me = getProfile(personaId);
  const other = getProfile(otherId);
  if (!other.accountId || other.accountId === me.accountId) throw new GenerationError("Tu ne peux écrire qu'aux personas des autres joueurs.", 400);
  let t = threads.find((x) => x.universeId === universeId && x.memberIds.length === 2 && x.memberIds.includes(personaId) && x.memberIds.includes(otherId));
  if (!t) {
    const now = Date.now();
    t = { id: uid(), universeId, memberIds: [personaId, otherId], messages: [], lastReadAt: { [personaId]: now }, createdAt: now, updatedAt: now };
    threads.push(t);
  } else if (t.hiddenFor?.includes(personaId)) {
    t.hiddenFor = t.hiddenFor.filter((x) => x !== personaId);
  }
  save();
  return summary(t, personaId);
}

// Contenu d'une conversation : messages postérieurs à `since` (tous si 0), membres, lectures.
export function getThread(personaId: string, threadId: string, since = 0): DirectEntry {
  const t = findThread(personaId, threadId);
  const others = t.memberIds.filter((id) => id !== personaId);
  return {
    ...summary(t, personaId),
    messages: since ? t.messages.filter((m) => m.createdAt > since) : t.messages.slice(-300),
    // Lu par l'autre jusqu'à… (affichage « Vu »)
    seenAt: Math.min(...others.map((id) => t.lastReadAt[id] ?? 0)),
  };
}

// Limite d'envoi : 30 messages par minute et par persona.
const sends = new Map<string, number[]>();
export function sendMessage(personaId: string, threadId: string, text: unknown): DirectMessage {
  const t = findThread(personaId, threadId);
  const body = typeof text === "string" ? text.trim().slice(0, MAX_TEXT) : "";
  if (!body) throw new GenerationError("Message vide.", 400);
  if (t.memberIds.some((id) => publicPersona(id, t.universeId).deleted)) throw new GenerationError("Cette persona n'existe plus.", 410);
  const now = Date.now();
  const recent = (sends.get(personaId) ?? []).filter((x) => now - x < 60_000);
  if (recent.length >= 30) throw new GenerationError("Doucement ! Attends quelques secondes avant d'envoyer d'autres messages.", 429);
  sends.set(personaId, [...recent, now]);
  // Horodatage strictement croissant (sert de curseur « since »).
  const createdAt = Math.max(now, (t.messages[t.messages.length - 1]?.createdAt ?? 0) + 1);
  const m: DirectMessage = { id: uid(), from: personaId, text: body, createdAt };
  t.messages.push(m);
  if (t.messages.length > MAX_MESSAGES) t.messages.splice(0, t.messages.length - MAX_MESSAGES);
  t.updatedAt = createdAt;
  t.lastReadAt[personaId] = createdAt;
  t.hiddenFor = []; // un nouveau message fait réapparaître la conversation chez tout le monde
  save();
  return m;
}

// Ellipse temporelle partagée (écrite par l'IA, visible des deux joueurs).
export function addNarration(personaId: string, threadId: string, text: string): DirectMessage {
  const t = findThread(personaId, threadId);
  const createdAt = Math.max(Date.now(), (t.messages[t.messages.length - 1]?.createdAt ?? 0) + 1);
  const m: DirectMessage = { id: uid(), from: "narrator", kind: "timeskip", text: text.slice(0, 600), createdAt };
  t.messages.push(m);
  t.updatedAt = createdAt;
  t.lastReadAt[personaId] = createdAt;
  t.hiddenFor = [];
  save();
  return m;
}

// Supprime un de SES messages (pour tout le monde).
export function deleteMessage(personaId: string, threadId: string, messageId: string) {
  const t = findThread(personaId, threadId);
  const i = t.messages.findIndex((m) => m.id === messageId && m.from === personaId);
  if (i < 0) throw new GenerationError("Message introuvable.", 404);
  t.messages.splice(i, 1);
  save();
}

export function markRead(personaId: string, threadId: string) {
  const t = findThread(personaId, threadId);
  const last = t.messages[t.messages.length - 1]?.createdAt ?? 0;
  if ((t.lastReadAt[personaId] ?? 0) < last) {
    t.lastReadAt[personaId] = last;
    save();
  }
}

// « Supprimer » : masque la conversation chez soi seulement (l'autre la garde).
export function hideThread(personaId: string, threadId: string) {
  const t = findThread(personaId, threadId);
  t.hiddenFor = [...new Set([...(t.hiddenFor ?? []), personaId])];
  t.lastReadAt[personaId] = t.updatedAt;
  save();
}
