// Aide à la création de persona : l'IA remplit (ou régénère) les champs de description,
// en restant cohérente avec ce que l'utilisateur a déjà saisi.
import { z } from "zod";
import { getUniverse } from "../shared/universes";
import { GenerationError } from "./errors";
import { generate } from "./llm";
import { enqueue } from "./queue";

const BASE_FIELDS = {
  name: "Nom complet (prénom et nom crédibles dans l'univers, jamais un personnage existant)",
  age: "Âge (court, ex. « 16 ans »)",
  description: "Résumé en une phrase",
  appearance: "Physique : 2 phrases courtes maximum (40 mots), concrètes et visuelles : silhouette, cheveux, yeux, un détail marquant",
  personality: "Personnalité : 2 phrases courtes maximum (40 mots) : qualités, défauts, une manie",
  backstory: "Histoire : 3 à 4 phrases (90 mots maximum) : origines, famille, un événement marquant, un secret ou une ambition",
} as const;
const MAX_LEN: Record<BaseKey, number> = { name: 60, age: 30, description: 200, appearance: 400, personality: 400, backstory: 900 };

// Nettoie les résidus de format parfois laissés en fin de texte par le modèle (« ](extra:{ », accolades…).
function cleanText(v: unknown, max = 900): string {
  let t = String(v ?? "").trim();
  t = t.replace(/\s*\]?\(?\s*(extra|fields)\s*:?\s*\{?\s*$/i, "").replace(/[\s\[\]{}"]+$/, "").trim();
  if (t.length > max) {
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    t = end > max * 0.5 ? cut.slice(0, end + 1) : cut.trimEnd() + "…";
  }
  return t;
}
type BaseKey = keyof typeof BASE_FIELDS;
const BASE_KEYS = Object.keys(BASE_FIELDS) as BaseKey[];

export interface PersonaDraft {
  fields: Partial<Record<BaseKey, string>>;
  extra: Record<string, string>;
}

// targets : champs à générer (« base:appearance », « extra:house »…) ; vide = tous les champs vides.
export async function assistPersona(universeId: string, draft: PersonaDraft, targets: string[] = []): Promise<PersonaDraft> {
  const universe = getUniverse(universeId);
  if (!universe) throw new GenerationError("Univers inconnu", 404);
  const fields = draft.fields ?? {};
  const extra = draft.extra ?? {};
  const defs = universe.personaFields;

  // Quels champs générer ?
  const wanted = new Set(
    targets.length
      ? targets
      : [...BASE_KEYS.filter((k) => !fields[k]?.trim()).map((k) => `base:${k}`), ...defs.filter((f) => !extra[f.id]?.trim()).map((f) => `extra:${f.id}`)],
  );
  if (!wanted.size) return { fields, extra };

  // Schéma de sortie : uniquement les champs demandés (les listes fermées deviennent des choix imposés).
  const baseShape: Record<string, z.ZodType> = {};
  for (const k of BASE_KEYS) if (wanted.has(`base:${k}`)) baseShape[k] = z.string().describe(BASE_FIELDS[k]);
  const extraShape: Record<string, z.ZodType> = {};
  for (const f of defs) {
    if (!wanted.has(`extra:${f.id}`)) continue;
    extraShape[f.id] = f.type === "select" && f.options?.length ? z.enum(f.options as [string, ...string[]]).describe(f.label) : z.string().describe(`${f.label}${f.placeholder ? ` (${f.placeholder})` : ""}`);
  }
  const schema = z.object({ fields: z.object(baseShape), extra: z.object(extraShape) });

  const known = [
    ...BASE_KEYS.filter((k) => fields[k]?.trim() && !wanted.has(`base:${k}`)).map((k) => `- ${BASE_FIELDS[k].split(" (")[0].split(" :")[0]} : ${fields[k]}`),
    ...defs.filter((f) => extra[f.id]?.trim() && !wanted.has(`extra:${f.id}`)).map((f) => `- ${f.label} : ${extra[f.id]}`),
  ];
  const regenerating = [...wanted].filter((t) => (t.startsWith("base:") ? fields[t.slice(5) as BaseKey] : extra[t.slice(6)])?.trim());

  const system = `Tu aides un joueur à créer sa persona : le personnage original qu'il incarnera dans une simulation de réseau social.
# Univers : ${universe.name}
${universe.lore}
# Situation de l'histoire
${universe.defaultContext}
# Règles
- Écris en français, avec les noms et le vocabulaire officiels de l'univers.
- La persona est un personnage ORIGINAL : jamais un personnage existant de l'œuvre, ni un membre de sa famille proche.
- Reste cohérent avec tout ce que le joueur a déjà décidé (âge, maison, statut…), et rends le personnage vivant, avec des détails concrets et une touche d'originalité.`;
  const task = `${known.length ? `Ce que le joueur a déjà décidé (à respecter) :\n${known.join("\n")}` : "Le joueur n'a encore rien rempli : propose un personnage complet et cohérent."}
${regenerating.length ? `\nPropose une NOUVELLE version, différente de l'actuelle, pour : ${regenerating.join(", ")}.` : ""}
Remplis les champs demandés.`;

  const out = await enqueue(() => generate(system, task, schema), "high");
  const genFields = out.fields as Partial<Record<BaseKey, string>>;
  const genExtra = out.extra as Record<string, string>;
  return {
    fields: { ...fields, ...Object.fromEntries(Object.entries(genFields).map(([k, v]) => [k, cleanText(v, MAX_LEN[k as BaseKey] ?? 900)])) },
    extra: { ...extra, ...Object.fromEntries(Object.entries(genExtra).map(([k, v]) => [k, cleanText(v, 200)])) },
  };
}
