import { z } from "zod";
import { GenerationError } from "./errors";

// Modèle local via Ollama (https://ollama.com) : gratuit, illimité, tout reste sur la machine.
const HOST = (process.env.OLLAMA_HOST || "http://localhost:11434").replace(/\/$/, "");
const MODEL = process.env.OLLAMA_MODEL || "mistral-nemo";
// Le prompt système (lore + 25 personnages) fait ~5 000 tokens : il faut une fenêtre assez large.
const NUM_CTX = Number(process.env.OLLAMA_NUM_CTX) || 16384;

interface OllamaChatResponse {
  message?: { content?: string };
  done_reason?: string;
  error?: string;
}

// Durée maximale d'une génération (un modèle local chargé peut être lent, surtout s'il est sollicité ailleurs).
const TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS) || 8 * 60_000;

// Réponse lue en flux (NDJSON) : les en-têtes arrivent tout de suite, ce qui évite le délai
// maximal de 5 minutes imposé par Node aux réponses non diffusées.
async function callOllama(system: string, task: string, jsonSchema: unknown): Promise<string> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(`${HOST}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          model: MODEL,
          stream: true,
          // Ollama contraint la sortie à ce schéma JSON.
          format: jsonSchema,
          keep_alive: "30m",
          options: { temperature: 0.85, num_ctx: NUM_CTX, num_predict: 4096 },
          messages: [
            { role: "system", content: system },
            { role: "user", content: `${task}\n\nRéponds uniquement avec le JSON demandé.` },
          ],
        }),
      });
    } catch (e) {
      if (abort.signal.aborted) throw tooSlow();
      throw new GenerationError(`Ollama est injoignable sur ${HOST} (${(e as Error).message}). Lance l'application Ollama (ou \`ollama serve\`).`, 503);
    }
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => ({}))) as OllamaChatResponse;
      if (res.status === 404) throw new GenerationError(`Le modèle « ${MODEL} » n'est pas installé. Lance : ollama pull ${MODEL}`, 503);
      throw new GenerationError(`Erreur Ollama (${res.status}) : ${data.error ?? "inconnue"}`, 502);
    }
    let content = "";
    let buffer = "";
    const decoder = new TextDecoder();
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const chunk = JSON.parse(line) as OllamaChatResponse;
          if (chunk.error) throw new GenerationError(`Erreur Ollama : ${chunk.error}`, 502);
          content += chunk.message?.content ?? "";
        }
      }
    } catch (e) {
      if (abort.signal.aborted) throw tooSlow();
      throw e;
    }
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function tooSlow() {
  return new GenerationError("Le modèle local met trop de temps à répondre (il est peut-être déjà occupé). Réessaie dans un instant.", 504);
}

export async function generateOllama<T>(system: string, task: string, schema: z.ZodType<T>): Promise<T> {
  const jsonSchema = z.toJSONSchema(schema);
  // Les petits modèles se trompent parfois de format : on retente une fois.
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callOllama(system, task, jsonSchema);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      lastError = "JSON invalide";
      continue;
    }
    const result = schema.safeParse(parsed);
    if (result.success) return result.data;
    lastError = result.error.message;
  }
  console.warn("[ollama] sortie invalide :", lastError);
  throw new GenerationError("Le modèle local a renvoyé une réponse illisible, réessaie.", 502);
}
