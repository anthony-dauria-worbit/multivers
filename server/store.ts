// Stockage des profils et de leurs données dans des fichiers JSON (dossier data/).
// Simple et sans dépendance ; à remplacer par une vraie base quand les profils deviendront des comptes.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getUniverse } from "../shared/universes";
import type { ProfileSummary, UniverseState } from "../shared/types";
import { GenerationError } from "./errors";

export const DATA_DIR = process.env.DATA_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
const PROFILES_FILE = path.join(DATA_DIR, "profiles.json");
const profileFile = (id: string) => path.join(DATA_DIR, "profiles", `${id}.json`);

interface ProfileData {
  universes: Record<string, UniverseState>;
}

// Crée un dossier de données ; en cas de refus, explique précisément le problème de droits dans le journal.
export function ensureDataDir(dir: string) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    let ancestor = dir;
    while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
    let owner = "inconnu";
    try {
      const st = fs.statSync(ancestor);
      owner = `propriétaire uid=${st.uid} gid=${st.gid}, droits ${(st.mode & 0o777).toString(8)}`;
    } catch {
      /* ignore */
    }
    throw new Error(
      `${err.code ?? "Erreur"} : impossible d'écrire dans ${dir}. ` +
        `L'application tourne sous uid=${process.getuid?.() ?? "?"} gid=${process.getgid?.() ?? "?"} ; ` +
        `dossier existant le plus proche : ${ancestor} (${owner}). ` +
        `Vérifie que DATA_DIR appartient au même utilisateur que l'application (voir DEPLOY-PLESK.md, Dépannage).`,
    );
  }
}

ensureDataDir(path.join(DATA_DIR, "profiles"));

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

// Écriture atomique (fichier temporaire puis renommage) pour ne jamais corrompre les données.
function writeJson(file: string, data: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

// ---------- Profils ----------

function cleanAvatar(a: unknown): string {
  const v = typeof a === "string" ? a.trim().slice(0, 200) : "";
  if (/^\/uploads\/[a-z0-9]+\.(jpg|png|webp|gif)$/.test(v)) return v;
  return v && v.length <= 12 && !v.startsWith("/") ? v : "🙂";
}

let profiles: ProfileSummary[] = readJson(PROFILES_FILE, []);

// Sans argument : toutes les personas (usage interne, ex. mode auto). Avec un compte : les siennes.
export function listProfiles(accountId?: string): ProfileSummary[] {
  return accountId ? profiles.filter((p) => p.accountId === accountId) : profiles;
}

// Vérifie qu'une persona appartient bien au compte connecté.
export function assertOwner(profileId: string, accountId: string): ProfileSummary {
  const p = profiles.find((x) => x.id === profileId);
  if (!p || p.accountId !== accountId) throw new GenerationError("Persona introuvable.", 404);
  return p;
}

// Migration : les profils créés avant les comptes reviennent au premier compte créé.
export function claimOrphans(accountId: string): number {
  let n = 0;
  profiles = profiles.map((p) => {
    if (p.accountId) return p;
    n++;
    // L'ancien profil désignait la personne ; l'identité jouée était réglée dans l'univers.
    // La persona reprend cette identité (nom, avatar, bio) si elle avait été personnalisée.
    const universes = Object.values(readJson<ProfileData>(profileFile(p.id), { universes: {} }).universes);
    const played = universes.map((u) => u.persona).find((x) => x && x.name && x.name !== "Nouvel élève");
    return played
      ? { ...p, accountId, name: played.name.slice(0, 40), avatar: cleanAvatar(played.avatar), description: played.bio?.slice(0, 600) ?? "" }
      : { ...p, accountId };
  });
  if (n) writeJson(PROFILES_FILE, profiles);
  return n;
}

const DETAIL_KEYS = ["age", "appearance", "personality", "backstory"] as const;
const DETAIL_MAX: Record<(typeof DETAIL_KEYS)[number], number> = { age: 40, appearance: 800, personality: 800, backstory: 2000 };
function cleanDetails(input: Record<string, unknown>, fallback: Partial<ProfileSummary> = {}): Partial<ProfileSummary> {
  const out: Partial<ProfileSummary> = {};
  for (const k of DETAIL_KEYS) {
    const v = input[k];
    out[k] = typeof v === "string" ? v.trim().slice(0, DETAIL_MAX[k]) : fallback[k];
  }
  return out;
}

export function createProfile(accountId: string, input: { name: string; avatar: string; color: string; description?: string } & Record<string, unknown>): ProfileSummary {
  const name = input.name?.trim().slice(0, 40);
  if (!name) throw new GenerationError("La persona doit avoir un nom.", 400);
  const p: ProfileSummary = {
    id: uid(),
    accountId,
    name,
    avatar: cleanAvatar(input.avatar),
    color: input.color || "#3d3a8c",
    description: typeof input.description === "string" ? input.description.trim().slice(0, 600) : "",
    ...cleanDetails(input),
    createdAt: Date.now(),
  };
  profiles = [...profiles, p];
  writeJson(PROFILES_FILE, profiles);
  return p;
}

export function updateProfile(id: string, patch: Partial<Pick<ProfileSummary, "name" | "avatar" | "color" | "description" | "age" | "appearance" | "personality" | "backstory">>): ProfileSummary {
  const p = getProfile(id);
  const next: ProfileSummary = {
    ...p,
    name: patch.name?.trim().slice(0, 40) || p.name,
    avatar: patch.avatar !== undefined ? cleanAvatar(patch.avatar) : p.avatar,
    color: typeof patch.color === "string" && /^#[0-9a-f]{6}$/i.test(patch.color) ? patch.color : p.color,
    description: typeof patch.description === "string" ? patch.description.trim().slice(0, 600) : p.description,
    ...cleanDetails(patch as Record<string, unknown>, p),
  };
  profiles = profiles.map((x) => (x.id === id ? next : x));
  writeJson(PROFILES_FILE, profiles);
  return next;
}

export function deleteProfile(id: string) {
  getProfile(id);
  profiles = profiles.filter((x) => x.id !== id);
  writeJson(PROFILES_FILE, profiles);
  cache.delete(id);
  fs.rmSync(profileFile(id), { force: true });
}

export function getProfile(id: string): ProfileSummary {
  const p = profiles.find((x) => x.id === id);
  if (!p) throw new GenerationError("Persona introuvable.", 404);
  return p;
}

// ---------- Données d'un profil ----------

const cache = new Map<string, ProfileData>();
const timers = new Map<string, NodeJS.Timeout>();

function load(profileId: string): ProfileData {
  getProfile(profileId);
  let d = cache.get(profileId);
  if (!d) {
    d = readJson<ProfileData>(profileFile(profileId), { universes: {} });
    cache.set(profileId, d);
  }
  return d;
}

function scheduleSave(profileId: string) {
  clearTimeout(timers.get(profileId));
  timers.set(
    profileId,
    setTimeout(() => {
      const d = cache.get(profileId);
      if (d && profiles.some((p) => p.id === profileId)) writeJson(profileFile(profileId), d);
    }, 250),
  );
}

export function defaultState(universeId: string): UniverseState {
  const u = getUniverse(universeId);
  if (!u) throw new GenerationError(`Univers inconnu : ${universeId}`, 404);
  return {
    persona: { ...u.defaultPersona },
    context: u.defaultContext,
    customCharacters: [],
    posts: [],
    conversations: [],
    memory: [],
  };
}

export function getState(profileId: string, universeId: string): UniverseState {
  const d = load(profileId);
  if (!d.universes[universeId]) {
    d.universes[universeId] = defaultState(universeId);
    scheduleSave(profileId);
  }
  return d.universes[universeId];
}

// Toute modification passe par ici : on modifie l'état en place puis on sauvegarde.
export function mutate<T>(profileId: string, universeId: string, fn: (s: UniverseState) => T): T {
  const s = getState(profileId, universeId);
  const result = fn(s);
  scheduleSave(profileId);
  return result;
}

export function resetUniverse(profileId: string, universeId: string) {
  load(profileId).universes[universeId] = defaultState(universeId);
  scheduleSave(profileId);
}

// Au redémarrage, aucune génération n'est en cours : on nettoie les indicateurs restés actifs.
export function clearPendingFlags() {
  for (const p of profiles) {
    const d = load(p.id);
    for (const s of Object.values(d.universes)) {
      s.feedPending = false;
      for (const post of s.posts) post.pending = false;
      for (const c of s.conversations) c.pending = false;
      for (const r of s.stories ?? []) r.pending = false;
    }
  }
}

export function flushAll() {
  for (const [id, t] of timers) {
    clearTimeout(t);
    const d = cache.get(id);
    if (d && profiles.some((p) => p.id === id)) writeJson(profileFile(id), d);
  }
}
