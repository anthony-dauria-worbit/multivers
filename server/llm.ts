import { z } from "zod";
import { generateClaude } from "./claude";
import { generateOllama } from "./ollama";

export { GenerationError } from "./errors";

// LLM_PROVIDER = "ollama" | "claude". Par défaut : Claude si une clé API est présente, sinon Ollama.
export const provider: "ollama" | "claude" =
  process.env.LLM_PROVIDER === "claude" || process.env.LLM_PROVIDER === "ollama"
    ? process.env.LLM_PROVIDER
    : process.env.ANTHROPIC_API_KEY
      ? "claude"
      : "ollama";

export function generate<T>(system: string, task: string, schema: z.ZodType<T>): Promise<T> {
  return provider === "claude" ? generateClaude(system, task, schema) : generateOllama(system, task, schema);
}
