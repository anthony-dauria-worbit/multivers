// Génération des contenus (réactions, fil, messages privés et de groupe).
// Chaque tâche lit l'état, appelle l'IA via la file d'attente, puis écrit le résultat dans l'état.
// Les commentaires et messages reçoivent des dates légèrement dans le futur : l'application
// les fait apparaître au fur et à mesure, comme s'ils arrivaient en direct.
import { z } from "zod";
import type { Author, Comment, Conversation, Message, Post, Stats } from "../shared/types";
import {
  type Ctx,
  buildCtx,
  escapeRe,
  findCharacter,
  flattenComments,
  formatComments,
  formatPost,
  memoryBlock,
  speakerName,
  systemPrompt,
} from "./context";
import { generate } from "./llm";
import { afterConversation, afterPostActivity } from "./memory";
import { enqueue } from "./queue";
import { mutate, uid } from "./store";

// ---------- Schémas de sortie structurée ----------

const Entry = z.object({
  authorId: z.string().describe('id exact d\'un personnage de la liste, ou "fan" pour un compte anonyme'),
  fanName: z.string().describe('nom affiché du compte si authorId = "fan", sinon chaîne vide'),
  fanHandle: z.string().describe('pseudo sans @ si authorId = "fan", sinon chaîne vide'),
  text: z.string(),
  likes: z.number(),
});
const CommentSchema = Entry.extend({ replies: z.array(Entry) });
const ReactionsSchema = z.object({ likes: z.number(), reposts: z.number(), views: z.number(), comments: z.array(CommentSchema) });
const ThreadSchema = z.object({ replies: z.array(Entry) });
const FeedSchema = z.object({
  posts: z.array(
    z.object({
      authorId: z.string().describe("id exact d'un personnage de la liste"),
      text: z.string(),
      likes: z.number(),
      reposts: z.number(),
      views: z.number(),
      comments: z.array(CommentSchema),
    }),
  ),
});
const ChatSchema = z.object({
  messages: z
    .array(z.object({ authorId: z.string().describe("id exact du personnage qui écrit ce message"), text: z.string() }))
    .describe("messages successifs, dans l'ordre"),
});

type EntryT = z.infer<typeof Entry>;
type CommentT = z.infer<typeof CommentSchema>;

// ---------- Utilitaires ----------

const jitter = (min: number, max: number) => min + Math.random() * (max - min);
const r = (n: number) => Math.max(0, Math.round(n));

function toAuthor(ctx: Ctx, e: { authorId: string; fanName?: string; fanHandle?: string }): Author {
  if (findCharacter(ctx, e.authorId)) return { type: "character", characterId: e.authorId };
  return {
    type: "fan",
    name: e.fanName?.trim() || "Sorcier anonyme",
    handle: (e.fanHandle?.trim() || `anonyme${Math.floor(Math.random() * 9999)}`).replace(/^@/, "").replace(/\s+/g, "_"),
  };
}

// Le modèle ne doit jamais parler à la place de l'utilisateur : on écarte ces messages.
function impersonatesUser(ctx: Ctx, e: { authorId: string; fanName?: string; fanHandle?: string }): boolean {
  const p = ctx.persona;
  const norm = (x = "") => x.trim().replace(/^@/, "").toLowerCase();
  return (
    ["me", "user", "utilisateur", norm(p.handle)].includes(norm(e.authorId)) ||
    norm(e.fanHandle) === norm(p.handle) ||
    norm(e.fanName) === norm(p.name)
  );
}

function toComments(ctx: Ctx, list: (EntryT | CommentT)[], at: number): Comment[] {
  return list.filter((e) => !impersonatesUser(ctx, e)).map((e) => toComment(ctx, e, at));
}

function toComment(ctx: Ctx, e: EntryT | CommentT, at: number): Comment {
  return {
    id: uid(),
    author: toAuthor(ctx, e),
    text: e.text,
    likes: r(e.likes),
    createdAt: at,
    replies: "replies" in e ? e.replies.filter((x) => !impersonatesUser(ctx, x)).map((rep, i) => toComment(ctx, rep, at + (i + 1) * jitter(1500, 4000))) : [],
  };
}

// Les petits modèles locaux sous-estiment souvent l'engagement des comptes très suivis :
// on ramène les chiffres dans une fourchette crédible par rapport au nombre d'abonnés.
function engagement(followers: number, raw: Stats, factor = 1): Stats {
  const spread = 0.8 + Math.random() * 0.4;
  const likes = Math.min(Math.max(r(raw.likes), (followers * 0.002 + 2) * factor * spread), (followers * 0.15 + 20) * factor);
  const reposts = Math.min(Math.max(r(raw.reposts), likes * 0.03), likes * 0.5);
  const views = Math.min(Math.max(r(raw.views), likes * 8), likes * 80 + followers * 2 * factor);
  return { likes: r(likes), reposts: r(reposts), views: r(views) };
}

function followersOf(ctx: Ctx, a: Author): number {
  if (a.type === "me") return ctx.persona.followers;
  if (a.type === "character") return findCharacter(ctx, a.characterId)?.followers ?? 1000;
  return 500;
}

function commentRange(followers: number): string {
  if (followers < 500) return "2 à 4";
  if (followers < 20_000) return "4 à 7";
  if (followers < 500_000) return "6 à 9";
  return "8 à 12";
}

function shiftTimes(c: Comment, shift: number): Comment {
  return { ...c, createdAt: c.createdAt + shift, replies: c.replies.map((x) => shiftTimes(x, shift)) };
}

// Programme l'arrivée progressive des commentaires et la croissance des compteurs.
function schedule(post: Post, comments: Comment[], gained: Stats, start = Date.now()) {
  let t = start + jitter(800, 2000);
  for (const c of comments) {
    post.comments.push(shiftTimes(c, t - c.createdAt));
    t += jitter(1200, 3500);
  }
  const from = { ...post.stats };
  post.stats = { likes: from.likes + gained.likes, reposts: from.reposts + gained.reposts, views: from.views + gained.views };
  post.wave = { from, start, end: Math.max(t, start + 8000) };
}

function findRoot(post: Post, commentId: string): Comment | undefined {
  return post.comments.find((c) => c.id === commentId || flattenComments(c.replies).some((x) => x.id === commentId));
}

// Exécute une tâche de génération et enregistre l'erreur éventuelle à l'endroit voulu.
async function run(label: string, job: () => Promise<void>, onError: (msg: string) => void) {
  try {
    await enqueue(job, "high");
  } catch (e) {
    const msg = (e as Error).message || "Erreur inconnue";
    console.warn(`[${label}]`, msg);
    onError(msg);
  }
}

function setError(profileId: string, universeId: string, message: string) {
  mutate(profileId, universeId, (s) => {
    s.lastError = { message, at: Date.now() };
  });
}

// ---------- Réactions à une publication ----------

export function generateReactions(profileId: string, universeId: string, postId: string) {
  const ok = mutate(profileId, universeId, (s) => {
    const p = s.posts.find((x) => x.id === postId);
    if (!p || p.pending) return false;
    p.pending = true;
    p.error = undefined;
    return true;
  });
  if (!ok) return;

  void run(
    "réactions",
    async () => {
      const ctx = buildCtx(profileId, universeId);
      const post = ctx.state.posts.find((x) => x.id === postId);
      if (!post) return;
      const existing = flattenComments(post.comments);
      const more = existing.length > 0;
      const followers = followersOf(ctx, post.author);
      const task = `${memoryBlock(ctx, "public")}
Un compte vient de publier sur ${ctx.universe.appName} :
${formatPost(ctx, post)}
L'auteur a ${followers.toLocaleString("fr-FR")} abonnés.
${more ? `\nCommentaires déjà présents :\n${formatComments(ctx, existing.slice(-40))}\n\nGénère une NOUVELLE vague de réactions (sans répéter les commentaires existants ; certains peuvent y répondre ou relancer le débat). Les likes/partages/vues sont des chiffres SUPPLÉMENTAIRES.` : ""}
Génère ${commentRange(followers)} commentaires (certains avec 0 à 3 réponses en fil), ainsi que le nombre de likes, partages et vues.
L'auteur du post ne commente pas son propre post${post.author.type === "me" ? " (l'utilisateur répondra lui-même)" : ""}.`;
      const out = await generate(systemPrompt(ctx), task, ReactionsSchema);
      const now = Date.now();
      mutate(profileId, universeId, (s) => {
        const p = s.posts.find((x) => x.id === postId);
        if (!p) return;
        schedule(p, toComments(ctx, out.comments, now), engagement(followers, out, more ? 0.4 : 1));
        p.pending = false;
      });
      afterPostActivity(profileId, universeId, postId);
    },
    (msg) =>
      mutate(profileId, universeId, (s) => {
        const p = s.posts.find((x) => x.id === postId);
        if (p) Object.assign(p, { pending: false, error: msg });
      }),
  );
}

// ---------- Réponse dans un fil de commentaires ----------

export function addUserComment(profileId: string, universeId: string, postId: string, text: string, parentId?: string) {
  const rootId = mutate(profileId, universeId, (s) => {
    const p = s.posts.find((x) => x.id === postId);
    if (!p) return undefined;
    const mine: Comment = { id: uid(), author: { type: "me" }, text, createdAt: Date.now(), likes: 0, replies: [] };
    const root = parentId ? findRoot(p, parentId) : undefined;
    if (root) {
      root.replies.push(mine);
      return root.id;
    }
    p.comments.push(mine);
    return mine.id;
  });
  if (!rootId) return;

  void run(
    "fil",
    async () => {
      const ctx = buildCtx(profileId, universeId);
      const post = ctx.state.posts.find((x) => x.id === postId);
      const root = post?.comments.find((c) => c.id === rootId);
      if (!post || !root) return;
      const thread = [root, ...root.replies].slice(-20);
      const audience = [...new Set(thread.flatMap((c) => (c.author.type === "character" ? [c.author.characterId] : [])))];
      const task = `${memoryBlock(ctx, "public")}
Publication d'origine :
${formatPost(ctx, post)}

Fil de commentaires (du plus ancien au plus récent) :
${formatComments(ctx, thread)}

L'utilisateur vient d'écrire le dernier message du fil. Génère 1 à 3 réponses à ce message : en priorité la personne à qui il répond${audience.length ? ` (${audience.map((id) => speakerName(ctx, id)).join(", ")})` : ""}, éventuellement d'autres comptes qui s'invitent dans la conversation.`;
      const out = await generate(systemPrompt(ctx), task, ThreadSchema);
      let t = Date.now() + jitter(1500, 3000);
      mutate(profileId, universeId, (s) => {
        const rt = s.posts.find((x) => x.id === postId)?.comments.find((c) => c.id === rootId);
        if (!rt) return;
        for (const rep of out.replies.filter((x) => !impersonatesUser(ctx, x))) {
          rt.replies.push(toComment(ctx, rep, t));
          t += jitter(2000, 5000);
        }
      });
      afterPostActivity(profileId, universeId, postId);
    },
    (msg) => setError(profileId, universeId, msg),
  );
}

// ---------- Fil d'actualité ----------

export function generateFeed(profileId: string, universeId: string, count: number, characterId?: string) {
  const ok = mutate(profileId, universeId, (s) => {
    if (s.feedPending) return false;
    s.feedPending = true;
    return true;
  });
  if (!ok) return;

  void run(
    "fil d'actualité",
    async () => {
      const ctx = buildCtx(profileId, universeId);
      const n = Math.min(Math.max(count || 3, 1), 6);
      const forced = characterId ? findCharacter(ctx, characterId) : undefined;
      const recent = ctx.state.posts.slice(0, 12);
      const task = `${memoryBlock(ctx, "public", 40)}${
        recent.length
          ? `\nPublications récentes sur le réseau (pour la continuité, sans les répéter ; tu peux y faire référence) :\n${recent.map((p) => `- ${formatPost(ctx, p)}`).join("\n")}\n`
          : ""
      }
Génère ${n} nouvelle(s) publication(s) spontanée(s) sur ${ctx.universe.appName}, ${
        forced ? `toutes écrites par ${forced.name} (id="${forced.id}")` : "par des personnages variés de la liste (choisis ceux qui ont quelque chose d'intéressant à dire en ce moment)"
      }.
Sujets ancrés dans la situation actuelle de l'histoire et dans les souvenirs : vie quotidienne, actualité, humeurs, piques, annonces, ragots. Varie les formats (pensée, question, annonce, photo décrite entre crochets comme [photo : ...], sondage, réaction à l'actualité).
Pour chaque publication, donne likes/partages/vues et 2 à 5 commentaires (avec éventuellement des réponses).`;
      const out = await generate(systemPrompt(ctx), task, FeedSchema);
      let start = Date.now();
      mutate(profileId, universeId, (s) => {
        for (const g of out.posts) {
          const author = toAuthor(ctx, { authorId: forced ? forced.id : g.authorId });
          const total = engagement(followersOf(ctx, author), g);
          const initial = { likes: r(total.likes * 0.3), reposts: r(total.reposts * 0.3), views: r(total.views * 0.3) };
          const post: Post = { id: uid(), author, text: g.text, createdAt: start, stats: initial, comments: [] };
          schedule(
            post,
            toComments(ctx, g.comments, start),
            { likes: total.likes - initial.likes, reposts: total.reposts - initial.reposts, views: total.views - initial.views },
            start,
          );
          s.posts.unshift(post);
          start += 1500;
        }
        s.feedPending = false;
      });
    },
    (msg) =>
      mutate(profileId, universeId, (s) => {
        s.feedPending = false;
        s.lastError = { message: msg, at: Date.now() };
      }),
  );
}

// ---------- Messages privés et groupes ----------

function chatTranscript(ctx: Ctx, conv: Conversation): string {
  const recent = conv.messages.slice(conv.summarizedCount).slice(-40);
  return `${conv.summary ? `Résumé des échanges plus anciens :\n${conv.summary}\n\n` : ""}Derniers messages :\n${
    recent.map((m) => `${speakerName(ctx, m.from)} : ${m.text}`).join("\n") || "(aucun message pour l'instant)"
  }`;
}

// mode "reply" : répondre au dernier message de l'utilisateur ; "continue" : les personnages relancent d'eux-mêmes.
// opts.version : la réponse générée est une nouvelle version de la dernière réplique (régénération).
export function generateChat(profileId: string, universeId: string, convId: string, mode: "reply" | "continue", opts: { version?: boolean } = {}) {
  const ok = mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (!c || c.pending) return false;
    c.pending = true;
    c.error = undefined;
    return true;
  });
  if (!ok) return;

  void run(
    "messages",
    async () => {
      const ctx = buildCtx(profileId, universeId);
      const conv = ctx.state.conversations.find((x) => x.id === convId);
      if (!conv) return;
      const members = conv.participantIds.map((id) => findCharacter(ctx, id)).filter((c) => c !== undefined);
      if (!members.length) throw new Error("Plus aucun participant dans cette conversation.");
      const memberList = members.map((c) => `${c.name} (id="${c.id}")`).join(", ");
      const instructions = conv.isGroup
        ? mode === "reply"
          ? `Génère la suite de la discussion de groupe : 1 à 5 messages courts de membres du groupe qui réagissent au dernier message de l'utilisateur, et éventuellement entre eux. Tous ne sont pas obligés de répondre ; ceux que le sujet intéresse le font, dans leur style.`
          : `L'utilisateur ne dit rien pour l'instant : génère 2 à 5 messages où les membres du groupe discutent entre eux (ils peuvent relancer un sujet, taquiner quelqu'un, interpeller l'utilisateur).`
        : mode === "reply"
          ? `Écris la réponse de ${members[0].name} : 1 à 3 bulles courtes, dans son style, cohérentes avec la conversation et sa relation avec l'utilisateur.`
          : `${members[0].name} relance la conversation de lui-même : 1 à 2 bulles courtes (nouvelle, question, pensée), dans son style.`;
      const task = `${memoryBlock(ctx, conv.participantIds)}
Conversation privée sur ${ctx.universe.appName} ${conv.isGroup ? `— groupe « ${conv.title} », membres : ${memberList} et l'utilisateur` : `entre l'utilisateur et ${members[0].name} (id="${members[0].id}")`}.
Personne d'autre ne lit ces messages.

${chatTranscript(ctx, conv)}

${instructions}
Écris seulement le texte des messages, sans le nom ni le pseudo devant. authorId = id du personnage qui écrit.`;
      const out = await generate(systemPrompt(ctx), task, ChatSchema);

      const valid = new Set(members.map((c) => c.id));
      let t = Date.now() + jitter(600, 1500);
      const msgs: Message[] = [];
      for (const m of out.messages.slice(0, conv.isGroup ? 6 : 3)) {
        const from = conv.isGroup ? (valid.has(m.authorId) ? m.authorId : undefined) : members[0].id;
        if (!from) continue;
        const c = findCharacter(ctx, from)!;
        // Les petits modèles préfixent parfois la bulle par « Nom : » ou « @pseudo : ».
        const prefix = new RegExp(`^\\s*(@?${escapeRe(c.handle)}|${escapeRe(c.name)}|${escapeRe(c.name.split(" ")[0])}|${escapeRe(c.shortName ?? c.name)})\\s*:\\s*`, "i");
        const text = m.text.replace(prefix, "").trim();
        if (!text) continue;
        t += Math.min(700 + text.length * 30, 4500); // temps de « frappe »
        msgs.push({ id: uid(), from, text, createdAt: t });
      }
      mutate(profileId, universeId, (s) => {
        const c = s.conversations.find((x) => x.id === convId);
        if (!c) return;
        c.messages.push(...msgs);
        c.updatedAt = t;
        c.pending = false;
        if (opts.version) {
          c.turnVersions = [...(c.turnVersions ?? []), msgs];
          c.turnIndex = c.turnVersions.length - 1;
        } else {
          c.turnVersions = undefined;
          c.turnIndex = undefined;
        }
      });
      afterConversation(profileId, universeId, convId);
    },
    (msg) =>
      mutate(profileId, universeId, (s) => {
        const c = s.conversations.find((x) => x.id === convId);
        if (c) Object.assign(c, { pending: false, error: msg });
      }),
  );
}

// ---------- Outils de conversation façon Character.AI ----------

// Dernière réplique des personnages : messages consécutifs en fin de conversation (hors utilisateur et ellipses).
function lastTurnStart(conv: Conversation): number {
  let i = conv.messages.length;
  while (i > 0 && conv.messages[i - 1].from !== "me" && conv.messages[i - 1].from !== "narrator") i--;
  return i;
}

// Après une coupe dans l'historique, garde le résumé et le curseur de mémoire cohérents.
function afterTruncate(c: Conversation) {
  if (c.summarizedCount > c.messages.length) {
    c.summary = "";
    c.summarizedCount = 0;
  }
  const last = c.messages[c.messages.length - 1];
  c.memoryCursor = Math.min(c.memoryCursor, last ? last.createdAt : 0);
  c.turnVersions = undefined;
  c.turnIndex = undefined;
  c.updatedAt = Date.now();
}

// Régénère la dernière réplique ; les versions précédentes restent consultables (‹ 1/3 ›).
export function regenerateLastTurn(profileId: string, universeId: string, convId: string): boolean {
  const mode = mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (!c || c.pending) return null;
    const start = lastTurnStart(c);
    if (start >= c.messages.length) return null;
    const tail = c.messages.slice(start);
    if (!c.turnVersions?.length) {
      c.turnVersions = [tail];
      c.turnIndex = 0;
    }
    c.messages = c.messages.slice(0, start);
    const prev = c.messages[c.messages.length - 1];
    return prev?.from === "me" ? "reply" : "continue";
  });
  if (!mode) return false;
  generateChat(profileId, universeId, convId, mode, { version: true });
  return true;
}

// Affiche une autre version de la dernière réplique.
export function selectTurnVersion(profileId: string, universeId: string, convId: string, index: number) {
  mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (!c || c.pending || !c.turnVersions?.[index]) return;
    c.messages = [...c.messages.slice(0, lastTurnStart(c)), ...c.turnVersions[index]];
    c.turnIndex = index;
  });
}

// Revient en arrière : supprime ce message et tout ce qui suit.
export function rewindFrom(profileId: string, universeId: string, convId: string, messageId: string) {
  mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    const i = c?.messages.findIndex((m) => m.id === messageId) ?? -1;
    if (!c || i < 0) return;
    c.messages = c.messages.slice(0, i);
    c.pending = false;
    afterTruncate(c);
  });
}

// Modifie un de ses propres messages : la conversation repart de là.
export function editUserMessage(profileId: string, universeId: string, convId: string, messageId: string, text: string) {
  const ok = mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    const i = c?.messages.findIndex((m) => m.id === messageId) ?? -1;
    if (!c || i < 0 || c.messages[i].from !== "me" || c.pending) return false;
    c.messages = [...c.messages.slice(0, i), { ...c.messages[i], text, createdAt: Date.now() }];
    afterTruncate(c);
    return true;
  });
  if (ok) generateChat(profileId, universeId, convId, "reply");
}

// Recommence la conversation : efface les messages et les souvenirs nés dans ce chat.
export function restartConversation(profileId: string, universeId: string, convId: string): number {
  return mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (!c) return 0;
    const members = [...c.participantIds].sort().join(",");
    const before = s.memory.length;
    // Souvenirs connus exactement des membres de ce chat = souvenirs formés dans ce chat.
    s.memory = s.memory.filter((f) => f.knownBy === "all" || [...f.knownBy].sort().join(",") !== members);
    Object.assign(c, { messages: [], summary: "", summarizedCount: 0, memoryCursor: 0, pending: false, error: undefined, turnVersions: undefined, turnIndex: undefined, updatedAt: Date.now() });
    return before - s.memory.length;
  });
}

// ---------- Passer le temps ----------

export type TimeScale = "hours" | "day" | "week" | "month" | "auto";
export const SCALE_LABEL: Record<TimeScale, string> = {
  hours: "quelques heures (le soir même, ou plus tard dans la journée)",
  day: "environ une journée (le lendemain)",
  week: "environ une semaine",
  month: "environ un mois",
  auto: "la durée qui a le plus de sens d'après la conversation (ex. jusqu'au rendez-vous prévu, après l'événement évoqué, au prochain match…)",
};

const TimeSkipSchema = z.object({
  label: z.string().describe("Indication courte de l'ellipse, ex. « Le lendemain soir », « Trois jours plus tard », « Une semaine plus tard »"),
  narration: z.string().describe("1 à 2 phrases de narration neutre : ce qui s'est passé entre-temps, cohérent avec la conversation et l'univers"),
  messages: z.array(z.object({ authorId: z.string().describe("id du personnage qui écrit"), text: z.string() })).describe("1 à 3 messages des personnages au moment présent"),
});

export function skipTime(profileId: string, universeId: string, convId: string, scale: TimeScale) {
  const ok = mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (!c || c.pending) return false;
    c.pending = true;
    c.error = undefined;
    return true;
  });
  if (!ok) return;

  void run(
    "passer le temps",
    async () => {
      const ctx = buildCtx(profileId, universeId);
      const conv = ctx.state.conversations.find((x) => x.id === convId);
      if (!conv) return;
      const members = conv.participantIds.map((id) => findCharacter(ctx, id)).filter((c) => c !== undefined);
      const task = `${memoryBlock(ctx, conv.participantIds)}
Conversation privée ${conv.isGroup ? `de groupe « ${conv.title} » (membres : ${members.map((c) => `${c.name} id="${c.id}"`).join(", ")})` : `avec ${members[0]?.name} (id="${members[0]?.id}")`}.

${chatTranscript(ctx, conv)}

L'utilisateur demande de faire passer le temps : ${SCALE_LABEL[scale]}.
1. Indique l'ellipse (label) et raconte en 1 à 2 phrases ce qui s'est passé entre-temps (narration), en restant cohérent avec la conversation, les souvenirs et la situation de l'histoire. N'invente pas d'action décisive de l'utilisateur à sa place.
2. Puis écris 1 à 3 messages ${conv.isGroup ? "de membres du groupe" : `de ${members[0]?.name}`} envoyés à ce nouveau moment, qui tiennent compte du temps écoulé (ce qu'ils ont vécu, ce qui a changé, la suite de ce qui était prévu).`;
      const out = await generate(systemPrompt(ctx), task, TimeSkipSchema);
      const valid = new Set(members.map((c) => c.id));
      let t = Date.now() + 400;
      const msgs: Message[] = [{ id: uid(), from: "narrator", kind: "timeskip", text: `${out.label.trim()} — ${out.narration.trim()}`, createdAt: t }];
      for (const m of out.messages.slice(0, 3)) {
        const from = conv.isGroup ? (valid.has(m.authorId) ? m.authorId : undefined) : members[0]?.id;
        if (!from || !m.text.trim()) continue;
        t += Math.min(900 + m.text.length * 30, 4500);
        msgs.push({ id: uid(), from, text: m.text.trim(), createdAt: t });
      }
      mutate(profileId, universeId, (s) => {
        const c = s.conversations.find((x) => x.id === convId);
        if (!c) return;
        c.messages.push(...msgs);
        Object.assign(c, { updatedAt: t, pending: false, turnVersions: undefined, turnIndex: undefined });
      });
      afterConversation(profileId, universeId, convId);
    },
    (msg) =>
      mutate(profileId, universeId, (s) => {
        const c = s.conversations.find((x) => x.id === convId);
        if (c) Object.assign(c, { pending: false, error: msg });
      }),
  );
}
