// Comptes utilisateurs : inscription, connexion, sessions.
// Mots de passe hachés avec scrypt (sel aléatoire) ; sessions par jeton aléatoire dont seul le
// hachage SHA-256 est conservé sur disque. Stockage JSON dans data/ comme le reste.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import type { Account } from "../shared/types";
import { GenerationError } from "./errors";
import { DATA_DIR, uid } from "./store";

interface StoredAccount extends Account {
  passwordHash: string; // hex
  salt: string; // hex
}
interface Session {
  tokenHash: string;
  accountId: string;
  createdAt: number;
  lastUsedAt: number;
}

const ACCOUNTS_FILE = path.join(DATA_DIR, "accounts.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const SESSION_TTL = 90 * 24 * 3600_000; // 90 jours sans utilisation

function read<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}
function write(file: string, data: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

let accounts: StoredAccount[] = read(ACCOUNTS_FILE, []);
let sessions: Session[] = read(SESSIONS_FILE, []);

const publicAccount = ({ id, username, displayName, createdAt }: StoredAccount): Account => ({ id, username, displayName, createdAt });
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, Buffer.from(salt, "hex"), 64, { N: 16384, r: 8, p: 1 }).toString("hex");
}

function newSession(accountId: string): string {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  sessions = [...sessions.filter((s) => now - s.lastUsedAt < SESSION_TTL), { tokenHash: sha256(token), accountId, createdAt: now, lastUsedAt: now }];
  write(SESSIONS_FILE, sessions);
  return token;
}

// Limite les tentatives de connexion (anti force brute) : 8 essais par 10 minutes et par identifiant/adresse.
const attempts = new Map<string, number[]>();
function throttle(key: string) {
  const now = Date.now();
  const list = (attempts.get(key) ?? []).filter((t) => now - t < 10 * 60_000);
  if (list.length >= 8) throw new GenerationError("Trop de tentatives. Réessaie dans quelques minutes.", 429);
  list.push(now);
  attempts.set(key, list);
}

function normalizeUsername(u: unknown): string {
  return typeof u === "string" ? u.trim().toLowerCase() : "";
}

// Code d'invitation (variable SIGNUP_CODE) : s'il est défini, il est exigé pour créer un compte.
export const inviteRequired = () => !!process.env.SIGNUP_CODE;

export function signup(body: { username?: unknown; password?: unknown; displayName?: unknown; inviteCode?: unknown }, ip: string): { token: string; account: Account; isFirst: boolean } {
  throttle(`signup:${ip}`);
  const expectedCode = process.env.SIGNUP_CODE;
  if (expectedCode) {
    const given = typeof body.inviteCode === "string" ? body.inviteCode.trim() : "";
    const a = Buffer.from(sha256(given)), b = Buffer.from(sha256(expectedCode));
    if (!crypto.timingSafeEqual(a, b)) throw new GenerationError("Code d'invitation incorrect.", 403);
  }
  const username = normalizeUsername(body.username);
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-z0-9_.-]{3,30}$/.test(username)) throw new GenerationError("Identifiant : 3 à 30 caractères (lettres, chiffres, . _ -).", 400);
  if (password.length < 8) throw new GenerationError("Mot de passe : 8 caractères minimum.", 400);
  if (accounts.some((a) => a.username === username)) throw new GenerationError("Cet identifiant est déjà pris.", 409);
  const salt = crypto.randomBytes(16).toString("hex");
  const displayName = (typeof body.displayName === "string" ? body.displayName.trim().slice(0, 40) : "") || username;
  const acc: StoredAccount = { id: uid(), username, displayName, createdAt: Date.now(), salt, passwordHash: hashPassword(password, salt) };
  const isFirst = accounts.length === 0;
  accounts = [...accounts, acc];
  write(ACCOUNTS_FILE, accounts);
  return { token: newSession(acc.id), account: publicAccount(acc), isFirst };
}

export function login(body: { username?: unknown; password?: unknown }, ip: string): { token: string; account: Account } {
  const username = normalizeUsername(body.username);
  throttle(`login:${ip}:${username}`);
  const password = typeof body.password === "string" ? body.password : "";
  const acc = accounts.find((a) => a.username === username);
  // Même coût de calcul que le compte existe ou non (évite de deviner les identifiants).
  const expected = Buffer.from(acc?.passwordHash ?? "0".repeat(128), "hex");
  const actual = Buffer.from(hashPassword(password, acc?.salt ?? "00".repeat(16)), "hex");
  if (!acc || !crypto.timingSafeEqual(expected, actual)) throw new GenerationError("Identifiant ou mot de passe incorrect.", 401);
  return { token: newSession(acc.id), account: publicAccount(acc) };
}

export function logout(token: string | undefined) {
  if (!token) return;
  const h = sha256(token);
  sessions = sessions.filter((s) => s.tokenHash !== h);
  write(SESSIONS_FILE, sessions);
}

export function changePassword(accountId: string, current: unknown, next: unknown) {
  const acc = accounts.find((a) => a.id === accountId);
  if (!acc) throw new GenerationError("Compte introuvable", 404);
  if (typeof current !== "string" || !crypto.timingSafeEqual(Buffer.from(acc.passwordHash, "hex"), Buffer.from(hashPassword(current, acc.salt), "hex"))) {
    throw new GenerationError("Mot de passe actuel incorrect.", 401);
  }
  if (typeof next !== "string" || next.length < 8) throw new GenerationError("Nouveau mot de passe : 8 caractères minimum.", 400);
  acc.salt = crypto.randomBytes(16).toString("hex");
  acc.passwordHash = hashPassword(next, acc.salt);
  write(ACCOUNTS_FILE, accounts);
}

export function getAccount(id: string): Account | undefined {
  const a = accounts.find((x) => x.id === id);
  return a && publicAccount(a);
}

function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : undefined;
}

// Middleware : exige une session valide et expose l'id du compte dans res.locals.accountId.
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = bearer(req);
  const h = token && sha256(token);
  const s = h ? sessions.find((x) => x.tokenHash === h) : undefined;
  if (!s || Date.now() - s.lastUsedAt > SESSION_TTL || !accounts.some((a) => a.id === s.accountId)) {
    res.status(401).json({ error: "Session expirée : reconnecte-toi." });
    return;
  }
  // Mise à jour paresseuse de la date d'utilisation (au plus une écriture par heure).
  if (Date.now() - s.lastUsedAt > 3600_000) {
    s.lastUsedAt = Date.now();
    write(SESSIONS_FILE, sessions);
  }
  res.locals.accountId = s.accountId;
  next();
}

export { bearer };
