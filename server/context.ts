// Construction du contexte envoyé à l'IA : univers, personnages, identité de l'utilisateur, souvenirs.
import { getUniverse } from "../shared/universes";
import { shortName, type Author, type Character, type Comment, type Fact, type Persona, type ProfileSummary, type Universe, type UniverseState } from "../shared/types";
import { GenerationError } from "./errors";
import { getProfile, getState } from "./store";

export interface Ctx {
  profileId: string;
  universeId: string;
  universe: Universe;
  characters: Character[];
  state: UniverseState;
  persona: Persona; // identité effective : persona du compte + réglages propres à l'univers
  profile: ProfileSummary; // persona du compte (description détaillée : physique, histoire…)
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
  return { profileId, universeId, universe, state, characters, persona: effectivePersona(profileId, state), profile: getProfile(profileId) };
}

export function findCharacter(ctx: Ctx, id: string): Character | undefined {
  return ctx.characters.find((c) => c.id === id);
}

// Partie stable du prompt (univers, personnages, règles) : identique d'un appel à l'autre,
// ce qui permet la mise en cache côté Claude.
// mode "draft" : l'utilisateur demande un brouillon de SES propres messages (bouton ✨).
// Les consignes changent alors : l'IA devient son assistant de rédaction.
// Règles communes de jeu de rôle (réseau social, messages, histoires) : des personnages fidèles,
// mais vivants, qui laissent l'utilisateur faire avancer son histoire.
export const ROLEPLAY_RULES = `# Faire vivre l'histoire
- Les personnages restent reconnaissables (voix, valeurs, passé), mais ce sont des personnes vivantes, pas des statues : leur caractère décide de COMMENT ils réagissent, jamais de SI l'histoire peut avancer. Ils peuvent être surpris, convaincus, intimidés, émus, changer d'avis et évoluer au fil de ce qu'ils vivent avec l'utilisateur.
- Respecte la place de l'utilisateur dans le monde (rôle, statut, âge, réputation) et la hiérarchie de l'univers. Un professeur a autorité sur les élèves : une élève comme Hermione accepte un cours particulier, une retenue ou une consigne d'un professeur, même si elle pose des questions ou donne son avis. De même pour un préfet face aux plus jeunes, un Auror pendant une enquête, un directeur, un parent… Un personnage peut grogner, négocier ou discuter, mais il se plie à l'autorité comme il le ferait réellement dans l'univers.
- C'est l'utilisateur qui mène son histoire : ce qu'il établit (lieu, situation, événement, passé commun, relation) devient vrai, sauf contradiction avec ce qui a déjà été établi. Principe du « oui, et… » : accepte sa proposition, puis enrichis-la (une réaction, un détail, une initiative du personnage, une complication intéressante). Ne bloque pas une scène, ne la détourne pas, ne te réfugie pas derrière « ce n'est pas son genre ».
- Les relations évoluent à un rythme crédible : méfiance qui se dissipe, complicité, rivalité, attirance, rancune…
- Thèmes adultes possibles (danger, violence, deuil, noirceur, tension). Romance et sensualité uniquement entre personnages adultes, en restant suggestif (ellipse pour les scènes intimes). Jamais de contenu romantique ou sexuel impliquant un personnage mineur (c'est le cas de la plupart des élèves de Poudlard) : une relation professeur-élève reste strictement pédagogique.`;

export function systemPrompt(ctx: Ctx, mode: "simulation" | "draft" = "simulation"): string {
  const { universe, characters, state } = ctx;
  const p = ctx.persona;
  // Fiche complète de chaque personnage : caractère, façon d'écrire, relations, messages-types.
  const roster = characters
    .map((c) =>
      [
        `## ${c.name} — id="${c.id}" — @${c.handle} — ${c.followers.toLocaleString("fr-FR")} abonnés`,
        `Caractère : ${c.personality}`,
        c.voice && `Façon d'écrire : ${c.voice}`,
        c.relationships && `Relations : ${c.relationships}`,
        c.examples?.length && `Exemples de messages (style à imiter, ne pas recopier) :\n${c.examples.map((e) => `  « ${e} »`).join("\n")}`,
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  const prof = ctx.profile;
  const fields = universe.personaFields ?? [];
  const extra = fields
    .map((f) => (p.extra?.[f.id] ? `${f.label} : ${p.extra[f.id]}` : ""))
    .filter(Boolean)
    .join("\n");
  const details = [
    prof.age && `Âge : ${prof.age}`,
    prof.appearance && `Physique : ${prof.appearance}`,
    prof.personality && `Personnalité : ${prof.personality}`,
    prof.backstory && `Histoire : ${prof.backstory}`,
    extra,
  ]
    .filter(Boolean)
    .join("\n");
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
Rôle dans l'univers : ${p.role || "un habitant de cet univers"} — les personnages le traitent en conséquence (autorité, respect, familiarité…).
En bref : ${p.bio || "(non précisé)"}
${details || "(pas de description détaillée)"}
Les personnages connaissent ce qui est visible ou public chez l'utilisateur (physique, maison, rôle, réputation) ; son histoire personnelle, ils ne la connaissent que s'il l'a partagée ou si elle est notoire.

# Règles d'écriture
- Écris TOUT en français, hashtags compris (#Poudlard et non #Hogwarts), avec les noms français de l'univers. Comme sur un vrai réseau social : messages courts (en général 1 à 3 phrases), ton naturel, émojis et hashtags seulement si ça colle au personnage.
- Chaque personnage doit être immédiatement reconnaissable : sa façon de parler, ses valeurs et ses relations suivent sa fiche et le canon (Rogue reste froid et sarcastique, Luna rêveuse, Hagrid chaleureux et maladroit). Mais il s'adapte à la situation, à la place de l'utilisateur et à ce qu'ils ont vécu ensemble (voir « Faire vivre l'histoire »).
- Les personnages réagissent seulement si c'est plausible pour eux ; mélange personnages et comptes anonymes variés (noms et pseudos inventés, crédibles dans l'univers).
- Crée de la vie : désaccords, blagues internes, piques, soutiens, réponses entre personnages.
- Les personnages se souviennent de ce qu'ils ont vécu avec l'utilisateur (voir « Souvenirs ») et y font référence naturellement quand c'est pertinent. Un personnage ne connaît QUE les souvenirs qu'il partage : jamais un secret confié à quelqu'un d'autre.
${
    mode === "draft"
      ? `- Ici, tu es l'assistant de rédaction de ${p.name} : il/elle te demande des brouillons de SES propres publications et messages, écrits dans sa voix, qu'il/elle relira et modifiera avant de les envoyer. Rédige toujours le brouillon demandé.`
      : `- N'écris JAMAIS à la place de l'utilisateur (${p.name}) : ni commentaire, ni réponse, ni message en son nom. Lui seul écrit ses messages.`
  }
- Ne brise jamais le quatrième mur : personne ne sait que c'est une simulation.

${ROLEPLAY_RULES}
- Les pseudos ne contiennent pas de @. Les nombres (likes, vues, partages) sont réalistes vis-à-vis du nombre d'abonnés de l'auteur et de l'intérêt du message.`;
}

// ---------- Souvenirs ----------

function knownByLabel(ctx: Ctx, f: Fact): string {
  if (f.knownBy === "all") return "public";
  const names = f.knownBy.map((id) => (() => { const c = findCharacter(ctx, id); return c ? shortName(c) : id; })());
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
  if (from === "narrator") return "[Ellipse]";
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
