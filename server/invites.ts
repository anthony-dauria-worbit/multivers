// Invitations : liens à usage unique créés depuis l'application, pour inviter quelqu'un sans
// avoir à communiquer le SIGNUP_CODE. Réservé aux administrateurs (ADMIN_EMAILS, ou à défaut le
// premier compte créé).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Account } from "../shared/types";
import { GenerationError } from "./errors";
import { DATA_DIR } from "./store";

const FILE = path.join(DATA_DIR, "invites.json");
const TTL = 7 * 24 * 3600_000; // 7 jours
const MAX_ACTIVE = 30;

export interface Invite {
  id: string;
  codeHash: string; // seul le hachage est conservé
  hint: string; // 4 derniers caractères, pour reconnaître l'invitation dans la liste
  label: string; // pour qui (facultatif)
  createdBy: string; // id du compte
  createdAt: number;
  expiresAt: number;
  usedBy?: string; // e-mail du compte créé
  usedAt?: number;
  revoked?: boolean;
}

function read(): Invite[] {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) as Invite[];
  } catch {
    return [];
  }
}
function write(list: Invite[]) {
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
// Code lisible : sans 0/O ni 1/I/L, groupé par 4 (ex. K7QM-9XDA-3RTZ).
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newCode(): string {
  const chars = Array.from(crypto.randomBytes(12), (b) => ALPHABET[b % ALPHABET.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}
export const normalizeInvite = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(.{4})(?=.)/g, "$1-") : "");

// Administrateurs : ADMIN_EMAILS (séparés par des virgules), sinon le premier compte créé.
export function isAdmin(account: Account | undefined, allAccounts: Account[]): boolean {
  if (!account) return false;
  const admins = (process.env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (admins.length) return !!account.email && admins.includes(account.email.toLowerCase());
  const first = [...allAccounts].sort((a, b) => a.createdAt - b.createdAt)[0];
  return first?.id === account.id;
}

export function createInvite(accountId: string, label: unknown): { invite: Invite; code: string } {
  const now = Date.now();
  const list = read();
  const active = list.filter((i) => i.createdBy === accountId && !i.usedAt && !i.revoked && i.expiresAt > now);
  if (active.length >= MAX_ACTIVE) throw new GenerationError(`Tu as déjà ${MAX_ACTIVE} invitations en attente. Révoque-en avant d'en créer d'autres.`, 429);
  const code = newCode();
  const invite: Invite = {
    id: crypto.randomUUID(),
    codeHash: sha256(code.replace(/-/g, "")),
    hint: code.slice(-4),
    label: typeof label === "string" ? label.trim().slice(0, 60) : "",
    createdBy: accountId,
    createdAt: now,
    expiresAt: now + TTL,
  };
  write([...list, invite]);
  return { invite, code };
}

export function listInvites(accountId: string): Invite[] {
  return read()
    .filter((i) => i.createdBy === accountId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 100);
}

export function revokeInvite(accountId: string, id: string) {
  const list = read();
  const inv = list.find((i) => i.id === id && i.createdBy === accountId);
  if (!inv) throw new GenerationError("Invitation introuvable.", 404);
  inv.revoked = true;
  write(list);
}

// Invitation valable (non utilisée, non révoquée, non expirée) ?
export function findValidInvite(code: unknown): Invite | undefined {
  const c = normalizeInvite(code).replace(/-/g, "");
  if (c.length !== 12) return undefined;
  const h = sha256(c);
  const now = Date.now();
  return read().find((i) => i.codeHash === h && !i.usedAt && !i.revoked && i.expiresAt > now);
}

// Marque l'invitation comme utilisée (à la création du compte).
export function consumeInvite(code: unknown, email: string): boolean {
  const c = normalizeInvite(code).replace(/-/g, "");
  const h = sha256(c);
  const list = read();
  const inv = list.find((i) => i.codeHash === h && !i.usedAt && !i.revoked && i.expiresAt > Date.now());
  if (!inv) return false;
  inv.usedAt = Date.now();
  inv.usedBy = email;
  write(list);
  return true;
}
