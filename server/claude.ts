import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { GenerationError } from "./errors";

// Lit ANTHROPIC_API_KEY (ou un profil `ant auth login`) depuis l'environnement.
let client: Anthropic | undefined;

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
type Effort = "low" | "medium" | "high" | "xhigh" | "max";
// "low" = réponses rapides, suffisant pour du jeu de rôle court. Monter à "medium"/"high" pour plus de finesse.
const EFFORT = (process.env.CLAUDE_EFFORT as Effort) || "low";

// Relance automatique sur un modèle de secours en cas de refus : seuls certains modèles la proposent
// (pas Claude Haiku 5.5, pour qui l'option ferait échouer la requête).
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]);
const fallbackParams = FALLBACK_MODELS.has(MODEL) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {};

// Suivi de consommation : tokens cumulés depuis le démarrage du serveur (affichés dans le terminal).
const totals = { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

export async function generateClaude<T>(system: string, task: string, schema: z.ZodType<T>): Promise<T> {
  let response;
  try {
    client ??= new Anthropic();
    response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // Si le modèle décline (classifieurs de sécurité), l'API relance automatiquement sur un modèle de repli.
      ...fallbackParams,
      output_config: { effort: EFFORT, format: betaZodOutputFormat(schema) },
      // Le prompt système (univers + personnages) est stable : on le met en cache.
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: task }],
    },
    // Sans limite, un appel bloqué pouvait attendre 10 min (× 3 tentatives) en occupant la file.
    { timeout: Number(process.env.CLAUDE_TIMEOUT_MS) || 90_000, maxRetries: 1 });
  } catch (error) {
    if (error instanceof Anthropic.APIConnectionTimeoutError) {
      throw new GenerationError("L'IA met trop de temps à répondre. Réessaie dans un instant.", 504);
    } else if (error instanceof Anthropic.CredentialsError) {
      throw new GenerationError("Aucune clé API Anthropic : ajoute ANTHROPIC_API_KEY dans le fichier .env puis relance le serveur.", 401);
    } else if (error instanceof Anthropic.AuthenticationError) {
      throw new GenerationError("Clé API Anthropic invalide ou absente (ANTHROPIC_API_KEY).", 401);
    } else if (error instanceof Anthropic.RateLimitError) {
      throw new GenerationError("Trop de requêtes, réessaie dans quelques secondes.", 429);
    } else if (error instanceof Anthropic.BadRequestError) {
      throw new GenerationError(`Requête refusée par l'API : ${error.message}`, 400);
    } else if (error instanceof Anthropic.APIError) {
      throw new GenerationError(`Erreur API (${error.status}) : ${error.message}`, 502);
    }
    throw error;
  }

  const u = response.usage;
  totals.calls++;
  totals.input += u.input_tokens ?? 0;
  totals.cacheRead += u.cache_read_input_tokens ?? 0;
  totals.cacheWrite += u.cache_creation_input_tokens ?? 0;
  totals.output += u.output_tokens ?? 0;
  console.log(
    `[claude] ${response.model} — entrée ${u.input_tokens} (+${u.cache_read_input_tokens ?? 0} en cache), sortie ${u.output_tokens}` +
      ` | cumul ${totals.calls} appels : ${totals.input + totals.cacheRead + totals.cacheWrite} entrée, ${totals.output} sortie`,
  );

  if (response.stop_reason === "refusal") {
    throw new GenerationError("Le modèle a refusé de générer ce contenu. Essaie de reformuler.", 422);
  }
  if (response.stop_reason === "max_tokens") {
    throw new GenerationError("Réponse tronquée (trop longue). Réessaie avec moins d'éléments.", 502);
  }
  if (!response.parsed_output) {
    throw new GenerationError("Réponse du modèle illisible, réessaie.", 502);
  }
  return response.parsed_output as T;
}
