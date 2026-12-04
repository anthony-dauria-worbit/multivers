// Construction du contexte envoyé à l'IA : univers, personnages, identité de l'utilisateur, souvenirs.
import { getUniverse } from "../shared/universes";
import type { Author, Character, Comment, Fact, Persona, Universe, UniverseState } from "../shared/types";
import { GenerationError } from "./errors";
import { getProfile, getState } from "./store";

export interface Ctx {
  profileId: string;
  universeId: string;
  universe: Universe;
  characters: Character[];
  state: UniverseState;
  persona: Persona; // identité effective : persona du compte + réglages propres à l'univers
}

// Nom, avatar et description viennent de la persona du compte (comme sur Character.AI) ;
// pseudo, rôle et abonnés restent propres à chaque univers.
export function effectivePersona(profileId: string, state: UniverseState): Persona {
  const p = getProfile(profileId);
  return { ...state.persona, name: p.name, avatar: p.avatar, bio: p.description?.trim() || state.persona.bio };
}

export function buildCtx(profileId: string, universeId: string): Ctx {
  const universe = getUniverse(universeId);
  if (!universe) throw new GenerationError(`Univers inconnu : ${universeId}`, 404);
  const state = getState(profileId, universeId);
  const overrides = state.avatarOverrides ?? {};
  const characters = [...universe.characters, ...state.customCharacters].map((c) => (overrides[c.id] ? { ...c, avatar: overrides[c.id] } : c));
  return { profileId, universeId, universe, state, characters, persona: effectivePersona(profileId, state) };
}

export function findCharacter(ctx: Ctx, id: string): Character | undefined {
  return ctx.characters.find((c) => c.id === id);
}

// Partie stable du prompt (univers, personnages, règles) : identique d'un appel à l'autre,
// ce qui permet la mise en cache côté Claude.
export function systemPrompt(ctx: Ctx): string {
  const { universe, characters, state } = ctx;
  const roster = characters
    .map((c) => `- id="${c.id}" | ${c.name} (@${c.handle}) — ${c.followers.toLocaleString("fr-FR")} abonnés\n  Personnalité : ${c.personality}`)
    .join("\n");
  const p = ctx.persona;
  return `Tu es le moteur d'une application de simulation de réseau social. L'utilisateur joue dans un univers de fiction et tu fais vivre tous les autres comptes.

# Univers : ${universe.name}
${universe.lore}

# Situation actuelle de l'histoire
${state.context || universe.defaultContext}

# Réseau social
Le réseau s'appelle « ${universe.appName} ». Il a des publications publiques et des messages privés (à deux ou en groupe). Comptes anonymes possibles : ${universe.fanStyle}

# Personnages
${roster}

# L'utilisateur
${p.name} (@${p.handle}) — ${p.followers.toLocaleString("fr-FR")} abonnés
Rôle dans l'univers : ${p.role || "un habitant de cet univers"}
Qui il/elle est (description de sa persona) : ${p.bio || "(non précisé)"}

# Règles d'écriture
- Écris TOUT en français, hashtags compris (#Poudlard et non #Hogwarts), avec les noms français de l'univers. Comme sur un vrai réseau social : messages courts (en général 1 à 3 phrases), ton naturel, émojis et hashtags seulement si ça colle au personnage.
- Chaque personnage garde sa voix, ses tics, ses opinions et ses relations avec les autres. Rends-les reconnaissables.
- Les personnages réagissent seulement si c'est plausible pour eux ; mélange personnages et comptes anonymes variés (noms et pseudos inventés, crédibles dans l'univers).
- Crée de la vie : désaccords, blagues internes, piques, soutiens, réponses entre personnages.
- Les personnages se souviennent de ce qu'ils ont vécu avec l'utilisateur (voir « Souvenirs ») et y font référence naturellement quand c'est pertinent. Un personnage ne connaît QUE les souvenirs qu'il partage : jamais un secret confié à quelqu'un d'autre.
- N'écris JAMAIS à la place de l'utilisateur (${p.name}) : ni commentaire, ni réponse, ni message en son nom. Lui seul écrit ses messages.
- Ne brise jamais le quatrième mur : personne ne sait que c'est une simulation.
- Les pseudos ne contiennent pas de @. Les nombres (likes, vues, partages) sont réalistes vis-à-vis du nombre d'abonnés de l'auteur et de l'intérêt du message.`;
}

// ---------- Souvenirs ----------

function knownByLabel(ctx: Ctx, f: Fact): string {
  if (f.knownBy === "all") return "public";
  const names = f.knownBy.map((id) => findCharacter(ctx, id)?.name.split(" ")[0] ?? id);
  return `connu seulement de ${names.join(", ")}`;
}

// audience = personnages qui « entendent » la conversation ; "public" pour une publication.
// Règle stricte (les petits modèles ne respectent pas toujours une consigne « ne le dis pas ») :
// un souvenir n'est transmis au modèle que si TOUTES les personnes présentes le connaissent.
// Un secret confié à Hagrid n'apparaît donc jamais dans un contexte public ni devant Drago.
export function memoryBlock(ctx: Ctx, audience: string[] | "public", limit = 60): string {
  const facts = ctx.state.memory.filter((f) => {
    if (f.knownBy === "all") return true;
    if (audience === "public" || !audience.length) return false;
    const knownBy = f.knownBy;
    return audience.every((id) => knownBy.includes(id));
  });
  if (!facts.length) return "";
  const lines = facts.slice(-limit).map((f) => `- [${knownByLabel(ctx, f)}] ${f.text}`);
  return `# Souvenirs (ce qui s'est passé avant avec ${ctx.persona.name})\n${lines.join("\n")}\n`;
}

// ---------- Mise en forme ----------

export function authorLabel(ctx: Ctx, a: Author): string {
  if (a.type === "me") return `${ctx.persona.name} (@${ctx.persona.handle}, l'utilisateur)`;
  if (a.type === "fan") return `${a.name} (@${a.handle}, compte anonyme)`;
  const c = findCharacter(ctx, a.characterId);
  return c ? `${c.name} (@${c.handle})` : "Compte inconnu";
}

export function speakerName(ctx: Ctx, from: string): string {
  if (from === "me") return `${ctx.persona.name} (l'utilisateur)`;
  return findCharacter(ctx, from)?.name ?? "Inconnu";
}

export function formatPost(ctx: Ctx, p: { author: Author; text: string; image?: string }): string {
  // Le modèle ne voit pas l'image : on lui signale seulement qu'il y en a une.
  return `${authorLabel(ctx, p.author)} : « ${p.text} »${p.image ? " [avec une photo jointe]" : ""}`;
}

export function flattenComments(list: Comment[]): Comment[] {
  return list.flatMap((c) => [c, ...flattenComments(c.replies)]);
}

export function formatComments(ctx: Ctx, list: { author: Author; text: string }[]): string {
  return list.map((c) => `- ${authorLabel(ctx, c.author)} : « ${c.text} »`).join("\n");
}

export function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
