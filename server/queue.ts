// File d'attente des appels à l'IA.
// Un modèle local (Ollama) ne traite qu'une requête à la fois : on sérialise, et les tâches
// visibles par l'utilisateur passent avant les tâches de fond (mémoire, résumés).
import { GenerationError } from "./errors";
import { provider } from "./llm";

type Priority = "high" | "low";
interface Job {
  run: () => Promise<unknown>;
  priority: Priority;
  key?: string;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}

const CONCURRENCY = provider === "ollama" ? 1 : 4;
// Durée maximale d'une tâche : au-delà, elle est abandonnée et sa place libérée, pour qu'une
// génération bloquée n'immobilise jamais toute la file (et donc toute l'application).
const JOB_TIMEOUT = Number(process.env.QUEUE_JOB_TIMEOUT_MS) || (provider === "ollama" ? 10 * 60_000 : 150_000);

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GenerationError("La génération a pris trop de temps et a été annulée. Réessaie.", 504)), JOB_TIMEOUT);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}
const queue: Job[] = [];
const queuedKeys = new Map<string, Promise<unknown>>();
let running = 0;

function pump() {
  while (running < CONCURRENCY && queue.length) {
    const i = queue.findIndex((j) => j.priority === "high");
    const job = queue.splice(i >= 0 ? i : 0, 1)[0];
    if (job.key) queuedKeys.delete(job.key);
    running++;
    withTimeout(job.run())
      .then(job.resolve, job.reject)
      .finally(() => {
        running--;
        pump();
      });
  }
}

// `key` : si une tâche avec la même clé attend déjà, on ne la duplique pas
// (elle lira l'état le plus récent au moment de s'exécuter).
export function enqueue<T>(run: () => Promise<T>, priority: Priority = "high", key?: string): Promise<T> {
  if (key && queuedKeys.has(key)) return queuedKeys.get(key) as Promise<T>;
  const p = new Promise<T>((resolve, reject) => {
    queue.push({ run, priority, key, resolve: resolve as (v: unknown) => void, reject });
  });
  if (key) queuedKeys.set(key, p);
  pump();
  return p;
}

// Tâche de fond « tire et oublie » : les erreurs sont seulement journalisées.
export function background(name: string, run: () => Promise<unknown>, key?: string) {
  enqueue(run, "low", key).catch((e) => console.warn(`[fond] ${name} :`, (e as Error).message));
}

// Rien en cours ni en attente (le mode auto n'agit que dans ce cas).
export function isIdle(): boolean {
  return running === 0 && queue.length === 0;
}
