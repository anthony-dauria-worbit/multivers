// Histoires originales (« Et si… ») façon Character.AI : modèles partageables + parties jouées.
// Chaque partie est une réalité à part : elle a sa propre mémoire (résumé) et n'utilise pas
// les souvenirs du réseau social.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { getUniverse } from "../shared/universes";
import type { StoryEntry, StoryRole, StoryRun, StoryTemplate } from "../shared/types";
import { buildCtx, findCharacter, type Ctx, ROLEPLAY_RULES } from "./context";
import { GenerationError } from "./errors";
import { generate } from "./llm";
import { background, enqueue } from "./queue";
import { DATA_DIR, mutate, uid } from "./store";

// ---------- Bibliothèque de modèles (partagée entre les comptes) ----------

const FILE = path.join(DATA_DIR, "stories.json");
let templates: StoryTemplate[] = (() => {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) as StoryTemplate[];
  } catch {
    return [];
  }
})();
function save() {
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(templates));
  fs.renameSync(tmp, FILE);
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function listTemplates(accountId: string, universeId?: string): StoryTemplate[] {
  return templates
    .filter((t) => (!universeId || t.universeId === universeId) && (t.visibility === "public" || t.authorAccountId === accountId))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getTemplate(id: string, accountId: string): StoryTemplate {
  const t = templates.find((x) => x.id === id);
  if (!t || (t.visibility !== "public" && t.authorAccountId !== accountId)) throw new GenerationError("Histoire introuvable.", 404);
  return t;
}

function cleanTemplate(input: Record<string, unknown>, universeId: string, prev?: StoryTemplate): Omit<StoryTemplate, "id" | "authorAccountId" | "authorName" | "plays" | "createdAt" | "updatedAt"> {
  const universe = getUniverse(universeId);
  if (!universe) throw new GenerationError("Univers inconnu", 404);
  const valid = new Set(universe.characters.map((c) => c.id));
  const roles = Array.isArray(input.roles)
    ? (input.roles as Record<string, unknown>[]).slice(0, 6).map(
        (r): StoryRole => ({
          id: str(r.id, 40) || uid(),
          name: str(r.name, 60),
          avatar: str(r.avatar, 12) || "🙂",
          color: /^#[0-9a-f]{6}$/i.test(String(r.color)) ? String(r.color) : "#3d3a8c",
          description: str(r.description, 1200),
        }),
      ).filter((r) => r.name)
    : (prev?.roles ?? []);
  const t = {
    universeId,
    title: str(input.title ?? prev?.title, 100),
    premise: str(input.premise ?? prev?.premise, 600),
    divergence: str(input.divergence ?? prev?.divergence, 1500),
    setting: str(input.setting ?? prev?.setting, 1500),
    opening: str(input.opening ?? prev?.opening, 4000),
    castIds: Array.isArray(input.castIds) ? [...new Set((input.castIds as unknown[]).map(String).filter((id) => valid.has(id)))].slice(0, 12) : (prev?.castIds ?? []),
    roles,
    narration: input.narration === "shared" ? "shared" : input.narration === "user" ? "user" : (prev?.narration ?? "user"),
    visibility: input.visibility === "public" ? "public" : input.visibility === "private" ? "private" : (prev?.visibility ?? "private"),
  } as const;
  if (!t.title || !t.premise) throw new GenerationError("Il faut au moins un titre et une prémisse (« Et si… »).", 400);
  if (!t.castIds.length) throw new GenerationError("Choisis au moins un personnage de l'univers.", 400);
  return t;
}

export function createTemplate(accountId: string, authorName: string, input: Record<string, unknown>): StoryTemplate {
  const now = Date.now();
  const t: StoryTemplate = { id: uid(), authorAccountId: accountId, authorName, plays: 0, createdAt: now, updatedAt: now, ...cleanTemplate(input, str(input.universeId, 80)) };
  templates = [...templates, t];
  save();
  return t;
}

export function updateTemplate(id: string, accountId: string, input: Record<string, unknown>): StoryTemplate {
  const prev = templates.find((x) => x.id === id);
  if (!prev || prev.authorAccountId !== accountId) throw new GenerationError("Seul l'auteur peut modifier cette histoire.", 403);
  const next: StoryTemplate = { ...prev, ...cleanTemplate(input, prev.universeId, prev), updatedAt: Date.now() };
  templates = templates.map((x) => (x.id === id ? next : x));
  save();
  return next;
}

export function deleteTemplate(id: string, accountId: string) {
  const t = templates.find((x) => x.id === id);
  if (!t || t.authorAccountId !== accountId) throw new GenerationError("Seul l'auteur peut supprimer cette histoire.", 403);
  templates = templates.filter((x) => x.id !== id);
  save();
}

// ---------- ✨ Aide à la création d'une histoire ----------

const AssistSchema = z.object({
  title: z.string().describe("Titre court et évocateur"),
  premise: z.string().describe("Prémisse en une phrase commençant par « Et si… »"),
  divergence: z.string().describe("2 à 3 phrases : ce qui change par rapport au canon et ses conséquences immédiates"),
  setting: z.string().describe("1 à 2 phrases : époque, lieu, situation au début de l'histoire"),
  opening: z
    .string()
    .describe(
      "Scène d'ouverture : 4 à 6 phrases de narration au présent, à la troisième personne, qui plantent le décor et la tension. Ne désigne pas le personnage du joueur (il peut incarner n'importe quel rôle) et ne le tutoie pas ; termine sur une situation ouverte où il peut entrer en scène.",
    ),
});

export async function assistStory(universeId: string, draft: Record<string, unknown>): Promise<Record<string, string>> {
  const universe = getUniverse(universeId);
  if (!universe) throw new GenerationError("Univers inconnu", 404);
  const cast = (Array.isArray(draft.castIds) ? (draft.castIds as string[]) : []).map((id) => universe.characters.find((c) => c.id === id)?.name).filter(Boolean);
  const keys = ["title", "premise", "divergence", "setting", "opening"] as const;
  const known = keys.filter((k) => str(draft[k], 4000)).map((k) => `- ${k} : ${str(draft[k], 4000)}`);
  const system = `Tu aides un auteur à créer une histoire originale « Et si… » dans l'univers ${universe.name} (version française des livres).
${universe.lore}
L'histoire est une réalité alternative : elle part du canon puis s'en écarte. Écris en français, de façon évocatrice, sans recopier les livres.`;
  const task = `${known.length ? `Ce que l'auteur a déjà écrit (à respecter et prolonger) :\n${known.join("\n")}` : "L'auteur n'a encore rien écrit : propose une idée originale et surprenante."}
${cast.length ? `Personnages choisis : ${cast.join(", ")}.` : ""}
Complète tous les champs de façon cohérente (garde tels quels ceux qui sont déjà remplis).`;
  const out = await enqueue(() => generate(system, task, AssistSchema), "high");
  const result: Record<string, string> = {};
  for (const k of keys) result[k] = str(draft[k], 4000) || String(out[k] ?? "").trim();
  return result;
}

// ---------- Parties ----------

const PLAYER = "me";

function findRun(ctx: Ctx, runId: string): StoryRun | undefined {
  return ctx.state.stories?.find((r) => r.id === runId);
}

export function startRun(profileId: string, universeId: string, accountId: string, templateId: string, roleId: string | null): string {
  const t = getTemplate(templateId, accountId);
  if (t.universeId !== universeId) throw new GenerationError("Cette histoire appartient à un autre univers.", 400);
  if (roleId && !t.roles.some((r) => r.id === roleId)) throw new GenerationError("Rôle inconnu.", 400);
  const now = Date.now();
  const run: StoryRun = {
    id: uid(),
    templateId: t.id,
    title: t.title,
    premise: t.premise,
    roleId,
    entries: t.opening ? [{ id: uid(), from: "narrator", text: t.opening, createdAt: now }] : [],
    summary: "",
    summarizedCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  mutate(profileId, universeId, (s) => {
    s.stories = [run, ...(s.stories ?? [])];
  });
  t.plays++;
  save();
  return run.id;
}

export function deleteRun(profileId: string, universeId: string, runId: string) {
  mutate(profileId, universeId, (s) => {
    s.stories = (s.stories ?? []).filter((r) => r.id !== runId);
  });
}

// Le personnage incarné par le joueur : un rôle proposé par l'auteur, ou sa propre persona.
function playerSheet(ctx: Ctx, run: StoryRun, t: StoryTemplate | undefined): { name: string; sheet: string } {
  const role = run.roleId ? t?.roles.find((r) => r.id === run.roleId) : undefined;
  if (role) return { name: role.name, sheet: `${role.name}\n${role.description}` };
  const p = ctx.persona;
  const prof = ctx.profile;
  const extra = (ctx.universe.personaFields ?? []).map((f) => (p.extra?.[f.id] ? `${f.label} : ${p.extra[f.id]}` : "")).filter(Boolean);
  return {
    name: p.name,
    sheet: [p.name, prof.age && `Âge : ${prof.age}`, prof.appearance && `Physique : ${prof.appearance}`, prof.personality && `Personnalité : ${prof.personality}`, prof.backstory && `Histoire : ${prof.backstory}`, ...extra]
      .filter(Boolean)
      .join("\n"),
  };
}

function storySystem(ctx: Ctx, run: StoryRun, t: StoryTemplate | undefined): string {
  const cast = (t?.castIds ?? []).map((id) => findCharacter(ctx, id)).filter((c) => c !== undefined);
  const sheets = cast
    .map((c) => [`## ${c.name} — id="${c.id}"`, `Caractère : ${c.personality}`, c.voice && `Façon de parler : ${c.voice}`, c.relationships && `Relations (dans le canon) : ${c.relationships}`].filter(Boolean).join("\n"))
    .join("\n\n");
  const player = playerSheet(ctx, run, t);
  const shared = t?.narration === "shared";
  return `Tu es le moteur d'une fiction interactive collaborative dans l'univers ${ctx.universe.name}. Il ne s'agit PAS du réseau social : c'est un récit, écrit comme un roman.

# Univers (point de départ canonique)
${ctx.universe.lore.split("\n").filter((l) => !/réseau social|Hibou/i.test(l)).join("\n")}

# Cette histoire : « ${run.title} »
Prémisse : ${run.premise}
${t?.divergence ? `Ce qui change par rapport au canon : ${t.divergence}` : ""}
${t?.setting ? `Époque et situation de départ : ${t.setting}` : ""}
Le canon sert de point de départ, mais cette réalité DIVERGE : ignore les événements des livres qui ne peuvent plus avoir lieu, et fais vivre les conséquences de la divergence. Les personnages restent fidèles à leur caractère profond, mais leur situation, leurs alliances et leurs choix s'adaptent à cette nouvelle réalité.

# Personnages principaux
${sheets}
D'autres personnages de l'univers peuvent apparaître brièvement si le récit l'exige.

# Le joueur incarne
${player.sheet}

# Rôle de chacun
${
  shared
    ? `- Narration partagée : le joueur écrit ce que fait et dit son personnage (et parfois de la narration). Toi, tu fais réagir les personnages ET tu narres : conséquences, ambiance, rebondissements, en faisant avancer l'intrigue de façon surprenante mais cohérente.`
    : `- Le JOUEUR est le narrateur : c'est lui qui décide des événements, des lieux, des ellipses et de l'intrigue. Toi, tu ne narres pas : tu donnes uniquement la parole aux personnages (répliques), avec au besoin une courte didascalie sur ce qu'ils font ou expriment eux-mêmes. N'introduis pas d'événement majeur de ta propre initiative.`
}
- Ne fais JAMAIS parler, agir ou ressentir le personnage du joueur (${player.name}) : lui seul le contrôle.
- Seuls les personnages présents dans la scène réagissent ; tous ne parlent pas à chaque fois.
- Français soigné, ton romanesque, répliques vivantes et fidèles à la voix de chaque personnage. Pas de méta-commentaire.

${ROLEPLAY_RULES}`;
}

function transcript(ctx: Ctx, run: StoryRun, playerName: string): string {
  const lines = run.entries.slice(run.summarizedCount).slice(-40).map((e) => {
    if (e.from === "narrator") return `[Narration] ${e.text}`;
    if (e.from === PLAYER) return e.mode === "narration" ? `[Narration du joueur] ${e.text}` : `${playerName} : « ${e.text} »`;
    const c = findCharacter(ctx, e.from);
    return `${c?.name ?? "?"}${e.action ? ` (${e.action})` : ""} : « ${e.text} »`;
  });
  return `${run.summary ? `Résumé de ce qui s'est passé jusqu'ici :\n${run.summary}\n\n` : ""}Récit récent :\n${lines.join("\n") || "(le récit commence)"}`;
}

const TurnSchema = z.object({
  segments: z
    .array(
      z.object({
        type: z.enum(["dialogue", "narration"]),
        characterId: z.string().describe('id du personnage qui parle (pour une réplique), "" pour une narration'),
        action: z.string().describe("courte didascalie : ce que fait ou exprime le personnage (peut être vide)"),
        text: z.string().describe("la réplique (sans guillemets) ou le texte de narration"),
      }),
    )
    .describe("1 à 6 segments dans l'ordre"),
});

async function withRun(label: string, profileId: string, universeId: string, runId: string, job: () => Promise<void>) {
  const ok = mutate(profileId, universeId, (s) => {
    const r = s.stories?.find((x) => x.id === runId);
    if (!r || r.pending) return false;
    r.pending = true;
    r.error = undefined;
    return true;
  });
  if (!ok) return;
  try {
    await enqueue(job, "high");
  } catch (e) {
    console.warn(`[${label}]`, (e as Error).message);
    mutate(profileId, universeId, (s) => {
      const r = s.stories?.find((x) => x.id === runId);
      if (r) Object.assign(r, { pending: false, error: (e as Error).message });
    });
  }
}

// Fait réagir les personnages (et narre, en mode partagé) à la dernière entrée du joueur.
export function storyTurn(profileId: string, universeId: string, accountId: string, runId: string, mode: "reply" | "continue") {
  void withRun("histoire", profileId, universeId, runId, async () => {
    const ctx = buildCtx(profileId, universeId);
    const run = findRun(ctx, runId);
    if (!run) return;
    const t = templates.find((x) => x.id === run.templateId);
    const player = playerSheet(ctx, run, t);
    const shared = t?.narration === "shared";
    const castIds = new Set(t?.castIds ?? []);
    const task = `${transcript(ctx, run, player.name)}

${
  mode === "reply"
    ? `Le joueur vient d'écrire la dernière entrée. Fais réagir les personnages présents${shared ? ", puis narre la suite immédiate (conséquences, ambiance, éventuel rebondissement)" : ""}.`
    : `Le joueur te laisse la main : ${shared ? "fais avancer le récit (narration et répliques), jusqu'à un moment où le personnage du joueur doit réagir." : "les personnages présents poursuivent la scène entre eux (répliques et didascalies), jusqu'à interpeller le personnage du joueur."}`
}
${shared ? "" : "Rappel : uniquement des répliques de personnages (type \"dialogue\"), pas de narration."}`;
    const out = await generate(storySystem(ctx, run, t), task, TurnSchema);
    let at = Date.now() + 500;
    const entries: StoryEntry[] = [];
    for (const seg of out.segments.slice(0, 6)) {
      const text = seg.text.trim().replace(/^[«"“]\s*|\s*[»"”]$/g, "");
      if (!text) continue;
      if (seg.type === "narration") {
        if (!shared) continue; // en mode « le joueur narre », l'IA ne narre pas
        entries.push({ id: uid(), from: "narrator", text, createdAt: at });
      } else {
        const c = findCharacter(ctx, seg.characterId);
        if (!c) continue;
        if (!castIds.has(c.id) && castIds.size && !ctx.characters.some((x) => x.id === c.id)) continue;
        entries.push({ id: uid(), from: c.id, action: seg.action.trim() || undefined, text, createdAt: at });
      }
      at += Math.min(800 + text.length * 25, 4000);
    }
    mutate(profileId, universeId, (s) => {
      const r = s.stories?.find((x) => x.id === runId);
      if (!r) return;
      r.entries.push(...entries);
      r.updatedAt = at;
      r.pending = false;
    });
    background("résumé d'histoire", () => summarize(profileId, universeId, runId), `story-sum:${profileId}:${runId}`);
  });
  void accountId;
}

export function addPlayerEntry(profileId: string, universeId: string, accountId: string, runId: string, text: string, mode: "narration" | "dialogue") {
  const ok = mutate(profileId, universeId, (s) => {
    const r = s.stories?.find((x) => x.id === runId);
    if (!r || r.pending) return false;
    r.entries.push({ id: uid(), from: PLAYER, mode, text, createdAt: Date.now() });
    r.updatedAt = Date.now();
    return true;
  });
  if (!ok) throw new GenerationError("Attends que les personnages aient fini de répondre.", 409);
  storyTurn(profileId, universeId, accountId, runId, "reply");
}

// Régénère la dernière réaction (tout ce qui suit la dernière entrée du joueur).
export function regenerateStory(profileId: string, universeId: string, accountId: string, runId: string) {
  const mode = mutate(profileId, universeId, (s) => {
    const r = s.stories?.find((x) => x.id === runId);
    if (!r || r.pending) return null;
    let i = r.entries.length;
    while (i > 0 && r.entries[i - 1].from !== PLAYER) i--;
    if (i === r.entries.length) return null;
    if (i === 0 && r.entries[0]?.from === "narrator") i = 1; // garde la scène d'ouverture
    r.entries = r.entries.slice(0, i);
    return r.entries[r.entries.length - 1]?.from === PLAYER ? "reply" : "continue";
  });
  if (mode) storyTurn(profileId, universeId, accountId, runId, mode);
}

export function rewindStory(profileId: string, universeId: string, runId: string, entryId: string) {
  mutate(profileId, universeId, (s) => {
    const r = s.stories?.find((x) => x.id === runId);
    const i = r?.entries.findIndex((e) => e.id === entryId) ?? -1;
    if (!r || i < 0) return;
    r.entries = r.entries.slice(0, i);
    r.pending = false;
    if (r.summarizedCount > r.entries.length) {
      r.summary = "";
      r.summarizedCount = 0;
    }
  });
}

const SuggestSchema = z.object({ text: z.string() });

// ✨ Propose la prochaine entrée du joueur (narration ou réplique de son personnage).
export async function suggestStory(profileId: string, universeId: string, runId: string, mode: "narration" | "dialogue", draft: string): Promise<string> {
  return enqueue(async () => {
    const ctx = buildCtx(profileId, universeId);
    const run = findRun(ctx, runId);
    if (!run) throw new GenerationError("Histoire introuvable", 404);
    const t = templates.find((x) => x.id === run.templateId);
    const player = playerSheet(ctx, run, t);
    const system = `${storySystem(ctx, run, t)}

IMPORTANT : pour cette demande, tu aides le JOUEUR à écrire SA prochaine entrée (il la relira et la modifiera). Les règles interdisant d'écrire à sa place ne s'appliquent pas ici.`;
    const task = `${transcript(ctx, run, player.name)}

Propose la prochaine entrée du joueur : ${
      mode === "narration"
        ? "un paragraphe de NARRATION (2 à 4 phrases, au présent) qui fait avancer l'histoire de façon intéressante : action, lieu, ellipse ou rebondissement."
        : `une RÉPLIQUE de ${player.name} (1 à 2 phrases), fidèle à son caractère, qui relance la scène.`
    }${draft.trim() ? `\nLe joueur a commencé : « ${draft.trim()} ». Améliore ou termine son idée.` : ""}
Réponds avec le texte seul.`;
    const out = await generate(system, task, SuggestSchema);
    return out.text.trim().replace(/^[«"“]\s*|\s*[»"”]$/g, "");
  }, "high");
}

// Résumé au fil de l'eau : la mémoire propre à cette partie.
async function summarize(profileId: string, universeId: string, runId: string) {
  const ctx = buildCtx(profileId, universeId);
  const run = findRun(ctx, runId);
  if (!run || run.entries.length - run.summarizedCount < 40) return;
  const t = templates.find((x) => x.id === run.templateId);
  const player = playerSheet(ctx, run, t);
  const upTo = run.entries.length - 16;
  const chunk = { ...run, entries: run.entries.slice(0, upTo), summarizedCount: run.summarizedCount };
  const out = await generate(
    storySystem(ctx, run, t),
    `${transcript(ctx, chunk, player.name)}\n\nRéécris un résumé unique et à jour de toute l'histoire jusqu'ici (12 à 18 lignes) : événements, révélations, relations entre les personnages, objets et lieux importants, fils narratifs en suspens.`,
    z.object({ summary: z.string() }),
  );
  mutate(profileId, universeId, (s) => {
    const r = s.stories?.find((x) => x.id === runId);
    if (r && r.summarizedCount < upTo && out.summary.trim()) {
      r.summary = out.summary.trim();
      r.summarizedCount = upTo;
    }
  });
}
