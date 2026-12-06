// L'IA dans les conversations entre joueurs : elle aide TA persona (brouillon, réponses rapides)
// et peut faire passer le temps, mais ne parle jamais à la place de l'autre joueur.
import { z } from "zod";
import type { DirectThread } from "../shared/types";
import { buildCtx, systemPrompt, type Ctx } from "./context";
import { addNarration, findThread, publicPersona } from "./direct";
import { generate } from "./llm";
import { enqueue } from "./queue";
import { SCALE_LABEL, type TimeScale } from "./simulation";

const clean = (s: string) => s.trim().replace(/^[«"“]\s*|\s*[»"”]$/g, "");

// Contexte commun : qui est l'autre joueur, et les derniers échanges.
function brief(ctx: Ctx, t: DirectThread, count = 25): string {
  const others = t.memberIds.filter((id) => id !== ctx.profileId).map((id) => publicPersona(id, t.universeId));
  const fields = ctx.universe.personaFields ?? [];
  const sheet = others
    .map((o) =>
      [
        `${o.name} (@${o.handle}) — ${o.role || "habitant de l'univers"}`,
        o.description && `En bref : ${o.description}`,
        o.age && `Âge : ${o.age}`,
        o.appearance && `Physique : ${o.appearance}`,
        ...fields.map((f) => (o.extra[f.id] ? `${f.label} : ${o.extra[f.id]}` : "")),
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  const name = (id: string) => (id === ctx.profileId ? ctx.persona.name : id === "narrator" ? "[Ellipse]" : (others.find((o) => o.id === id)?.name ?? "?"));
  const recent = t.messages.slice(-count).map((m) => `${name(m.from)} : ${m.text}`).join("\n");
  return `# Conversation privée entre joueurs
${ctx.persona.name} (l'utilisateur) discute avec la persona d'un AUTRE JOUEUR, une vraie personne. Ne fais jamais parler, agir ou décider cette persona à sa place.

## Interlocuteur
${sheet || "(inconnu)"}

## Derniers messages
${recent || "(aucun message)"}`;
}

const SuggestSchema = z.object({ text: z.string() });
export async function directSuggest(personaId: string, universeId: string, threadId: string, draft?: string): Promise<string> {
  return enqueue(async () => {
    const ctx = buildCtx(personaId, universeId);
    const t = findThread(personaId, threadId);
    const d = draft?.trim() ? `\nL'utilisateur a commencé à écrire : « ${draft.trim()} ». Améliore-le ou termine-le en gardant son idée.` : "";
    const out = await generate(
      systemPrompt(ctx, "draft"),
      `${brief(ctx, t)}\n\nPropose le prochain message que pourrait envoyer ${ctx.persona.name} : naturel, dans sa voix, qui rebondit sur le dernier message ou fait avancer leur histoire.${d}\nRéponds avec le texte seul, sans guillemets ni nom devant.`,
      SuggestSchema,
    );
    return clean(out.text);
  }, "high");
}

const SmartSchema = z.object({ replies: z.array(z.string()).describe("exactement 3 réponses courtes (2 à 12 mots), de tons différents") });
export async function directSmartReplies(personaId: string, universeId: string, threadId: string): Promise<string[]> {
  return enqueue(async () => {
    const ctx = buildCtx(personaId, universeId);
    const t = findThread(personaId, threadId);
    if (!t.messages.length) return [];
    const out = await generate(
      systemPrompt(ctx, "draft"),
      `${brief(ctx, t, 12)}\n\nPropose 3 réponses COURTES (2 à 12 mots) que ${ctx.persona.name} pourrait envoyer tout de suite : une chaleureuse ou positive, une curieuse (question), une drôle ou espiègle. Dans sa voix, adaptées au dernier message. Pas de guillemets.`,
      SmartSchema,
    );
    return out.replies.map(clean).filter((r) => r && r.length <= 120).slice(0, 3);
  }, "high");
}

const SkipSchema = z.object({
  label: z.string().describe("Indication courte de l'ellipse, ex. « Le lendemain soir », « Trois jours plus tard »"),
  narration: z.string().describe("1 à 2 phrases de narration neutre : ce qui s'est passé entre-temps"),
});
export async function directTimeskip(personaId: string, universeId: string, threadId: string, scale: TimeScale) {
  return enqueue(async () => {
    const ctx = buildCtx(personaId, universeId);
    const t = findThread(personaId, threadId);
    const out = await generate(
      systemPrompt(ctx),
      `${brief(ctx, t)}\n\nL'un des joueurs demande de faire passer le temps : ${SCALE_LABEL[scale] ?? SCALE_LABEL.auto}.\nIndique l'ellipse (label) et raconte en 1 à 2 phrases ce qui s'est passé entre-temps, de façon neutre et cohérente avec la conversation et l'univers. Ne décide d'aucune action, parole ou émotion importante à la place des deux joueurs : décris le cadre et le temps qui passe, pour qu'ils reprennent la main.`,
      SkipSchema,
    );
    return addNarration(personaId, threadId, `${out.label.trim()} — ${out.narration.trim()}`);
  }, "high");
}
