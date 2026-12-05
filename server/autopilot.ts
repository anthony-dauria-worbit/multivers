// Génération à la demande (bouton ✨ « Suggérer ») et mode auto (l'univers vit tout seul).
import { z } from "zod";
import { buildCtx, findCharacter, formatPost, memoryBlock, speakerName, systemPrompt } from "./context";
import { generate } from "./llm";
import { provider } from "./llm";
import { enqueue, isIdle } from "./queue";
import { generateChat, generateFeed } from "./simulation";
import { listProfiles, mutate, uid } from "./store";
import { universes } from "../shared/universes";
import type { Conversation } from "../shared/types";

const SuggestSchema = z.object({ text: z.string() });

// Rédige un brouillon à la place de l'utilisateur (publication ou message), à modifier avant envoi.
export async function suggest(
  profileId: string,
  universeId: string,
  opts: { kind: "post" | "message"; actingAs?: string; conversationId?: string; draft?: string },
): Promise<string> {
  return enqueue(async () => {
    const ctx = buildCtx(profileId, universeId);
    const p = ctx.persona;
    const as = opts.actingAs ? findCharacter(ctx, opts.actingAs) : undefined;
    const who = as ? `${as.name} (personnage, à écrire dans SA voix : ${as.personality})` : `${p.name}, l'utilisateur (${p.role || "habitant de l'univers"})`;
    const draft = opts.draft?.trim() ? `\nL'utilisateur a commencé à écrire : « ${opts.draft.trim()} ». Améliore-le ou termine-le en gardant son idée.` : "";
    let task: string;
    if (opts.kind === "message" && opts.conversationId) {
      const conv = ctx.state.conversations.find((c) => c.id === opts.conversationId);
      if (!conv) throw new Error("Conversation introuvable");
      const recent = conv.messages.slice(-20).map((m) => `${speakerName(ctx, m.from)} : ${m.text}`).join("\n");
      task = `${memoryBlock(ctx, conv.participantIds)}
Conversation ${conv.isGroup ? `de groupe « ${conv.title} »` : `privée avec ${speakerName(ctx, conv.participantIds[0])}`} :
${conv.summary ? `(Résumé : ${conv.summary})\n` : ""}${recent || "(aucun message)"}

Propose le prochain message que pourrait envoyer ${p.name} (l'utilisateur) : court, naturel, qui fait avancer la conversation ou rebondit sur le dernier message.${draft}`;
    } else {
      const recent = ctx.state.posts.slice(0, 8).map((x) => `- ${formatPost(ctx, x)}`).join("\n");
      task = `${memoryBlock(ctx, "public", 30)}
Publications récentes :
${recent || "(aucune)"}

Propose une nouvelle publication pour ${ctx.universe.appName}, écrite par ${who}. Courte (1 à 3 phrases), dans l'air du temps de l'histoire, qui donnera envie aux autres de réagir.${draft}`;
    }
    const out = await generate(systemPrompt(ctx, "draft"), `${task}\nRéponds avec le texte seul, sans guillemets ni nom devant.`, SuggestSchema);
    return out.text.trim().replace(/^[«"“]\s*|\s*[»"”]$/g, "");
  }, "high");
}

// ---------- Réponses rapides (façon Teams) ----------

const SmartSchema = z.object({
  replies: z.array(z.string()).describe("exactement 3 réponses courtes (2 à 12 mots), de tons différents"),
});

// Trois réponses courtes que l'utilisateur pourrait envoyer au dernier message, dans sa voix.
export async function smartReplies(profileId: string, universeId: string, conversationId: string): Promise<string[]> {
  return enqueue(async () => {
    const ctx = buildCtx(profileId, universeId);
    const conv = ctx.state.conversations.find((c) => c.id === conversationId);
    if (!conv) throw new Error("Conversation introuvable");
    const recent = conv.messages.filter((m) => m.createdAt <= Date.now() + 60_000).slice(-12);
    if (!recent.length) return [];
    const task = `${memoryBlock(ctx, conv.participantIds, 30)}
Conversation ${conv.isGroup ? `de groupe « ${conv.title} »` : `privée avec ${speakerName(ctx, conv.participantIds[0])}`} (derniers messages) :
${recent.map((m) => `${speakerName(ctx, m.from)} : ${m.text}`).join("\n")}

Propose 3 réponses COURTES (2 à 12 mots) que ${ctx.persona.name} pourrait envoyer tout de suite, comme les réponses suggérées d'une messagerie : une chaleureuse ou positive, une curieuse (question), une drôle ou espiègle. Naturelles, dans la voix de ${ctx.persona.name}, adaptées au dernier message. Pas de guillemets.`;
    const out = await generate(systemPrompt(ctx, "draft"), task, SmartSchema);
    return out.replies
      .map((r) => r.trim().replace(/^[«"“]\s*|\s*[»"”]$/g, ""))
      .filter((r) => r && r.length <= 120)
      .slice(0, 3);
  }, "high");
}

// ---------- Mode auto ----------

const ACTIVE_WINDOW = 10 * 60_000; // ne tourne que si quelqu'un a ouvert l'app récemment
const INTERVAL = Number(process.env.AUTOPLAY_INTERVAL_MS) || (provider === "ollama" ? 100_000 : 45_000); // un modèle local est plus lent : on espace

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function autoStep() {
  if (!isIdle()) return; // jamais en concurrence avec une demande de l'utilisateur
  const now = Date.now();
  for (const profile of listProfiles()) {
    for (const u of universes) {
      let ran = false;
      mutate(profile.id, u.id, (s) => {
        if (!s.autoplay || now - (s.lastSeenAt ?? 0) > ACTIVE_WINDOW || now - (s.lastAutoAt ?? 0) < INTERVAL) return;
        s.lastAutoAt = now;
        ran = true;
      });
      if (!ran) continue;
      const ctx = buildCtx(profile.id, u.id);
      const groups = ctx.state.conversations.filter((c) => c.isGroup && !c.pending);
      const r = Math.random();
      if (r < 0.5) {
        generateFeed(profile.id, u.id, 1);
      } else if (r < 0.8 || !groups.length) {
        // Un personnage écrit spontanément en privé à l'utilisateur.
        const c = pick(ctx.characters);
        let conv = ctx.state.conversations.find((x) => !x.isGroup && x.participantIds[0] === c.id);
        if (!conv) {
          const fresh: Conversation = {
            id: uid(),
            participantIds: [c.id],
            isGroup: false,
            title: "",
            messages: [],
            summary: "",
            summarizedCount: 0,
            memoryCursor: 0,
            lastReadAt: now,
            updatedAt: now,
          };
          mutate(profile.id, u.id, (s) => s.conversations.unshift(fresh));
          conv = fresh;
        }
        generateChat(profile.id, u.id, conv.id, "continue");
      } else {
        generateChat(profile.id, u.id, pick(groups).id, "continue");
      }
      return; // une seule action à la fois
    }
  }
}

export function startAutopilot() {
  setInterval(autoStep, 15_000);
}
