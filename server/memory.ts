// Mémoire native, façon Character.AI : rien à épingler.
// Après chaque échange, une tâche de fond extrait les faits durables (promesses, secrets, préférences,
// événements, relations…) et les range avec « qui est au courant ». Les longues conversations
// sont résumées au fil de l'eau, et la mémoire est condensée quand elle grossit.
import { z } from "zod";
import type { Fact } from "../shared/types";
import { buildCtx, flattenComments, formatComments, formatPost, memoryBlock, speakerName, systemPrompt } from "./context";
import { generate } from "./llm";
import { background } from "./queue";
import { mutate, uid } from "./store";

const MAX_FACTS = 80; // au-delà : condensation
const SUMMARY_TRIGGER = 40; // messages non résumés avant de résumer
const KEEP_RECENT = 20; // messages gardés tels quels après un résumé

const FactsSchema = z.object({
  facts: z.array(z.string()).describe("0 à 5 nouveaux faits durables, phrases courtes à la troisième personne"),
});
const SummarySchema = z.object({ summary: z.string() });

const EXTRACTION_RULES = (name: string) => `Tu tiens la mémoire à long terme de la simulation.
Relève UNIQUEMENT les nouveaux faits durables qui méritent d'être retenus pour la suite : informations sur ${name} (goûts, histoire, secrets, projets), promesses, rendez-vous, conflits, alliances, cadeaux, surnoms, évolutions de relation, événements marquants.
- Ignore les banalités (salutations, politesses, blagues sans conséquence).
- Pas de doublon avec les souvenirs existants.
- Une phrase courte et autonome par fait, au passé ou au présent, en nommant les personnes (jamais « je » ni « tu »). Appelle l'utilisateur « ${name} ».
- S'il n'y a rien d'important, renvoie une liste vide.`;

function addFacts(profileId: string, universeId: string, texts: string[], knownBy: Fact["knownBy"], source: Fact["source"]) {
  const clean = texts.map((t) => t.trim()).filter((t) => t.length > 8);
  if (!clean.length) return;
  mutate(profileId, universeId, (s) => {
    const existing = new Set(s.memory.map((f) => f.text.toLowerCase()));
    for (const text of clean) {
      if (existing.has(text.toLowerCase())) continue;
      s.memory.push({ id: uid(), text, knownBy, createdAt: Date.now(), source });
    }
  });
  scheduleConsolidation(profileId, universeId);
}

// ---------- Conversations ----------

async function extractFromConversation(profileId: string, universeId: string, convId: string) {
  const ctx = buildCtx(profileId, universeId);
  const conv = ctx.state.conversations.find((c) => c.id === convId);
  if (!conv) return;
  const fresh = conv.messages.filter((m) => m.createdAt > conv.memoryCursor);
  if (!fresh.some((m) => m.from === "me")) return; // rien de neuf venant de l'utilisateur
  const lastAt = Math.max(...fresh.map((m) => m.createdAt));
  const transcript = fresh.map((m) => `${speakerName(ctx, m.from)} : ${m.text}`).join("\n");
  const where = conv.isGroup
    ? `le groupe privé « ${conv.title} » (membres : ${conv.participantIds.map((id) => speakerName(ctx, id)).join(", ")})`
    : `la conversation privée avec ${speakerName(ctx, conv.participantIds[0])}`;
  const task = `${memoryBlock(ctx, conv.participantIds)}
Nouveaux messages dans ${where} :
${transcript}

${EXTRACTION_RULES(ctx.persona.name)}`;
  const out = await generate(systemPrompt(ctx), task, FactsSchema);
  // Ce qui se dit en privé n'est connu que des membres de la conversation.
  addFacts(profileId, universeId, out.facts.slice(0, 5), [...conv.participantIds], conv.isGroup ? "group" : "dm");
  mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (c) c.memoryCursor = Math.max(c.memoryCursor, lastAt);
  });
}

async function summarizeConversation(profileId: string, universeId: string, convId: string) {
  const ctx = buildCtx(profileId, universeId);
  const conv = ctx.state.conversations.find((c) => c.id === convId);
  if (!conv || conv.messages.length - conv.summarizedCount < SUMMARY_TRIGGER) return;
  const upTo = conv.messages.length - KEEP_RECENT;
  const chunk = conv.messages.slice(conv.summarizedCount, upTo);
  const task = `Résumé actuel de la conversation :
${conv.summary || "(aucun)"}

Messages suivants :
${chunk.map((m) => `${speakerName(ctx, m.from)} : ${m.text}`).join("\n")}

Réécris un résumé unique et à jour de toute la conversation (10 à 15 lignes maximum) : sujets abordés, décisions, émotions, promesses, détails importants à ne pas oublier. Nomme les personnes.`;
  const out = await generate(systemPrompt(ctx), task, SummarySchema);
  if (!out.summary.trim()) return;
  mutate(profileId, universeId, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (c && c.summarizedCount < upTo) {
      c.summary = out.summary.trim();
      c.summarizedCount = upTo;
    }
  });
}

export function afterConversation(profileId: string, universeId: string, convId: string) {
  background("mémoire (conversation)", () => extractFromConversation(profileId, universeId, convId), `mem:${profileId}:${convId}`);
  background("résumé", () => summarizeConversation(profileId, universeId, convId), `sum:${profileId}:${convId}`);
}

// ---------- Publications ----------

async function extractFromPost(profileId: string, universeId: string, postId: string) {
  const ctx = buildCtx(profileId, universeId);
  const post = ctx.state.posts.find((p) => p.id === postId);
  if (!post) return;
  const cursor = post.memoryCursor ?? 0;
  const fresh = flattenComments(post.comments).filter((c) => c.createdAt > cursor);
  const involvesUser = post.author.type === "me" || fresh.some((c) => c.author.type === "me");
  if (!involvesUser || (!fresh.length && cursor > 0)) return;
  const lastAt = Math.max(post.createdAt, ...fresh.map((c) => c.createdAt));
  const task = `${memoryBlock(ctx, "public")}
Publication publique :
${formatPost(ctx, post)}
${fresh.length ? `\nNouveaux commentaires :\n${formatComments(ctx, fresh)}` : ""}

${EXTRACTION_RULES(ctx.persona.name)}
Ne retiens que ce qui concerne ${ctx.persona.name} ou ses échanges avec les autres.`;
  const out = await generate(systemPrompt(ctx), task, FactsSchema);
  addFacts(profileId, universeId, out.facts.slice(0, 5), "all", cursor ? "comment" : "post");
  mutate(profileId, universeId, (s) => {
    const p = s.posts.find((x) => x.id === postId);
    if (p) p.memoryCursor = Math.max(p.memoryCursor ?? 0, lastAt);
  });
}

export function afterPostActivity(profileId: string, universeId: string, postId: string) {
  background("mémoire (publication)", () => extractFromPost(profileId, universeId, postId), `mem:${profileId}:${postId}`);
}

// ---------- Condensation ----------

async function consolidate(profileId: string, universeId: string) {
  const ctx = buildCtx(profileId, universeId);
  if (ctx.state.memory.length <= MAX_FACTS) return;
  // On condense groupe par groupe (même « qui est au courant ») pour ne jamais mélanger les secrets.
  const groups = new Map<string, Fact[]>();
  for (const f of ctx.state.memory) {
    const k = f.knownBy === "all" ? "all" : [...f.knownBy].sort().join(",");
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  for (const [, facts] of groups) {
    if (facts.length < 12) continue;
    const target = Math.ceil(facts.length * 0.6);
    const task = `Voici des souvenirs de la simulation :
${facts.map((f) => `- ${f.text}`).join("\n")}

Condense-les en au plus ${target} faits : fusionne les doublons et les faits liés, supprime ce qui est dépassé ou contredit par un fait plus récent (les derniers de la liste sont les plus récents), garde tous les détails importants.`;
    const out = await generate(systemPrompt(ctx), task, FactsSchema.extend({ facts: z.array(z.string()) }));
    const merged = out.facts.map((t) => t.trim()).filter(Boolean);
    // Garde-fou : si le modèle a perdu trop d'informations, on ne touche à rien.
    if (merged.length < Math.min(4, facts.length * 0.3)) continue;
    const ids = new Set(facts.map((f) => f.id));
    const knownBy = facts[0].knownBy;
    const source = facts[facts.length - 1].source;
    mutate(profileId, universeId, (s) => {
      const firstAt = Math.min(...s.memory.filter((f) => ids.has(f.id)).map((f) => f.createdAt));
      s.memory = [
        ...s.memory.filter((f) => !ids.has(f.id)),
        ...merged.map((text, i) => ({ id: uid(), text, knownBy, source, createdAt: firstAt + i })),
      ].sort((a, b) => a.createdAt - b.createdAt);
    });
  }
}

function scheduleConsolidation(profileId: string, universeId: string) {
  background("condensation mémoire", () => consolidate(profileId, universeId), `consolidate:${profileId}:${universeId}`);
}
