// Téléversement d'images (avatars, photos des publications), stockées dans data/uploads.
import fs from "node:fs";
import path from "node:path";
import { GenerationError } from "./errors";
import { DATA_DIR, uid } from "./store";

export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const MAX_BYTES = 8 * 1024 * 1024;

// Reçoit une image en « data URL » (data:image/jpeg;base64,…) et renvoie son URL publique.
export function saveImage(dataUrl: unknown): string {
  const m = typeof dataUrl === "string" ? dataUrl.match(/^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=\s]+)$/) : null;
  if (!m || !TYPES[m[1]]) throw new GenerationError("Image invalide (formats acceptés : JPEG, PNG, WebP, GIF).", 400);
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_BYTES) throw new GenerationError("Image trop lourde (8 Mo maximum).", 413);
  const name = `${uid()}.${TYPES[m[1]]}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, name), buf);
  return `/uploads/${name}`;
}
