import type { Universe } from "../types";
import { harryPotter } from "./harry-potter";

// Pour ajouter un univers : créer un fichier sur le modèle de harry-potter.ts
// puis l'ajouter à cette liste.
export const universes: Universe[] = [harryPotter];

export function getUniverse(id: string): Universe | undefined {
  return universes.find((u) => u.id === id);
}
