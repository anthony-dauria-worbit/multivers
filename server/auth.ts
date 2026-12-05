// Authentification sans mot de passe : code à usage unique envoyé par e-mail à chaque connexion.
// Session = jeton d'accès valable 24 h + jeton de rafraîchissement (30 jours glissants), renouvelé
// à chaque utilisation. Réutiliser un ancien jeton de rafraîchissement révoque toute la session.
// Seuls les hachages SHA-256 des codes et des jetons sont conservés.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import type { Account, AuthTokens } from "../shared/types";
import { GenerationError } from "./errors";
import { consumeInvite, findValidInvite } from "./invites";
import { sendLoginCode } from "./mailer";
import { DATA_DIR, uid } from "./store";

const ACCESS_TTL = Number(process.env.AUTH_ACCESS_TTL_MS) || 24 * 3600_000; // jeton d'accès : 24 h (réglable pour les tests)
const REFRESH_TTL = 30 * 24 * 3600_000; // jeton de rafraîchissement : 30 jours sans utilisation
const CODE_TTL = 10 * 60_000; // code : 10 minutes
const CODE_ATTEMPTS = 5;

interface StoredAccount extends Account {
  // Anciens comptes (avant les e-mails) : mot de passe conservé uniquement pour rattacher un e-mail.
  passwordHash?: string;
  salt?: string;
}
interface Session {
  id: string;
  accountId: string;
  family: string; // lignée de jetons (rotation)
  accessHash: string;
  accessExpiresAt: number;
  refreshHash: string;
  refreshExpiresAt: number;
  previousRefreshHashes: string[]; // jetons déjà utilisés : leur réutilisation signale un vol
  createdAt: number;
  legacy?: boolean; // session ouverte par mot de passe : sert seulement à rattacher un e-mail
}

const ACCOUNTS_FILE = path.join(DATA_DIR, "accounts.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");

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
// Les sessions de l'ancien format (sans jeton de rafraîchissement) sont abandonnées : reconnexion requise.
let sessions: Session[] = read<Session[]>(SESSIONS_FILE, []).filter((s) => s && s.refreshHash);

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const token = () => crypto.randomBytes(32).toString("base64url");
const publicAccount = ({ id, email, username, displayName, createdAt }: StoredAccount): Account => ({ id, email, username, displayName, createdAt });
const saveAccounts = () => write(ACCOUNTS_FILE, accounts);
const saveSessions = () => {
  const now = Date.now();
  sessions = sessions.filter((s) => s.refreshExpiresAt > now);
  write(SESSIONS_FILE, sessions);
};

export function normalizeEmail(v: unknown): string {
  const e = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) || e.length > 200) throw new GenerationError("Adresse e-mail invalide.", 400);
  return e;
}

// ---------- Limitation des abus ----------

const hits = new Map<string, number[]>();
function throttle(key: string, max: number, windowMs: number, message: string) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) throw new GenerationError(message, 429);
  list.push(now);
  hits.set(key, list);
}

// ---------- Codes à usage unique ----------

interface PendingCode {
  hash: string;
  expiresAt: number;
  attempts: number;
  purpose: "login" | "link";
  accountId?: string; // pour « link » : compte qui rattache cet e-mail
}
// Codes en attente, sur disque (hachés) : ils survivent à un redémarrage et restent valables même si
// l'hébergeur (ex. Passenger sous Plesk) répartit les requêtes entre plusieurs processus.
const CODES_FILE = path.join(DATA_DIR, "login-codes.json");
const codes = {
  all(): Record<string, PendingCode> {
    const now = Date.now();
    return Object.fromEntries(Object.entries(read<Record<string, PendingCode>>(CODES_FILE, {})).filter(([, c]) => c.expiresAt > now));
  },
  get(email: string): PendingCode | undefined {
    return this.all()[email];
  },
  set(email: string, c: PendingCode) {
    write(CODES_FILE, { ...this.all(), [email]: c });
  },
  delete(email: string) {
    const all = this.all();
    delete all[email];
    write(CODES_FILE, all);
  },
};

async function issueCode(email: string, ip: string, purpose: PendingCode["purpose"], accountId?: string) {
  throttle(`code:email:${email}`, 1, 45_000, "Un code vient d'être envoyé. Patiente un peu avant d'en redemander un.");
  throttle(`code:email-h:${email}`, 6, 3600_000, "Trop de codes demandés pour cette adresse. Réessaie dans une heure.");
  throttle(`code:ip:${ip}`, 20, 3600_000, "Trop de demandes depuis cet appareil. Réessaie plus tard.");
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  codes.set(email, { hash: sha256(`${email}:${code}`), expiresAt: Date.now() + CODE_TTL, attempts: 0, purpose, accountId });
  try {
    await sendLoginCode(email, code);
  } catch (e) {
    codes.delete(email);
    console.error("[mail] échec d'envoi :", (e as Error).message);
    throw new GenerationError("Impossible d'envoyer l'e-mail pour le moment. Réessaie plus tard.", 502);
  }
}

function consumeCode(email: string, code: unknown, purpose: PendingCode["purpose"]): PendingCode {
  const p = codes.get(email);
  const given = typeof code === "string" ? code.replace(/\s/g, "") : "";
  if (!p || p.purpose !== purpose || p.expiresAt < Date.now()) {
    codes.delete(email);
    throw new GenerationError("Code expiré ou inexistant : demande un nouveau code.", 401);
  }
  p.attempts++;
  codes.set(email, p);
  const ok = /^\d{6}$/.test(given) && crypto.timingSafeEqual(Buffer.from(p.hash), Buffer.from(sha256(`${email}:${given}`)));
  if (!ok) {
    if (p.attempts >= CODE_ATTEMPTS) {
      codes.delete(email);
      throw new GenerationError("Trop d'essais : demande un nouveau code.", 429);
    }
    throw new GenerationError(`Code incorrect (${CODE_ATTEMPTS - p.attempts} essai${CODE_ATTEMPTS - p.attempts > 1 ? "s" : ""} restant${CODE_ATTEMPTS - p.attempts > 1 ? "s" : ""}).`, 401);
  }
  codes.delete(email); // usage unique
  return p;
}

// ---------- Sessions ----------

function newSession(accountId: string, legacy = false, family = uid()): AuthTokens {
  const access = token();
  const refresh = token();
  const now = Date.now();
  const s: Session = {
    id: uid(),
    accountId,
    family,
    accessHash: sha256(access),
    accessExpiresAt: now + ACCESS_TTL,
    refreshHash: sha256(refresh),
    refreshExpiresAt: now + REFRESH_TTL,
    previousRefreshHashes: [],
    createdAt: now,
    legacy,
  };
  sessions = [...sessions, s];
  saveSessions();
  return { accessToken: access, accessExpiresAt: s.accessExpiresAt, refreshToken: refresh, refreshExpiresAt: s.refreshExpiresAt };
}

// Échange un jeton de rafraîchissement contre une nouvelle paire (rotation).
export function refresh(refreshToken: unknown): AuthTokens & { account: Account } {
  const h = typeof refreshToken === "string" ? sha256(refreshToken) : "";
  const now = Date.now();
  const s = sessions.find((x) => x.refreshHash === h);
  if (!s) {
    // Jeton déjà utilisé : quelqu'un d'autre l'a peut-être volé → on révoque toute la lignée.
    const stolen = sessions.find((x) => x.previousRefreshHashes.includes(h));
    if (stolen) {
      sessions = sessions.filter((x) => x.family !== stolen.family);
      saveSessions();
      console.warn(`[auth] réutilisation d'un jeton de rafraîchissement : session révoquée (compte ${stolen.accountId})`);
    }
    throw new GenerationError("Session expirée : reconnecte-toi.", 401);
  }
  const acc = accounts.find((a) => a.id === s.accountId);
  if (s.refreshExpiresAt < now || !acc) {
    sessions = sessions.filter((x) => x.id !== s.id);
    saveSessions();
    throw new GenerationError("Session expirée : reconnecte-toi.", 401);
  }
  const access = token();
  const next = token();
  s.previousRefreshHashes = [...s.previousRefreshHashes, s.refreshHash].slice(-20);
  s.accessHash = sha256(access);
  s.accessExpiresAt = now + ACCESS_TTL;
  s.refreshHash = sha256(next);
  s.refreshExpiresAt = now + REFRESH_TTL;
  saveSessions();
  return { accessToken: access, accessExpiresAt: s.accessExpiresAt, refreshToken: next, refreshExpiresAt: s.refreshExpiresAt, account: publicAccount(acc) };
}

// ---------- Connexion par e-mail ----------

export const inviteRequired = () => !!process.env.SIGNUP_CODE;

export async function requestLoginCode(emailRaw: unknown, ip: string) {
  const email = normalizeEmail(emailRaw);
  await issueCode(email, ip, "login");
  // Même réponse que l'adresse ait un compte ou non (on ne révèle pas qui est inscrit).
  return { sent: true };
}

export function verifyLoginCode(
  body: { email?: unknown; code?: unknown; inviteCode?: unknown; displayName?: unknown },
  ip: string,
): AuthTokens & { account: Account; isNew: boolean; isFirst: boolean } {
  const email = normalizeEmail(body.email);
  throttle(`verify:ip:${ip}`, 30, 600_000, "Trop de tentatives. Réessaie dans quelques minutes.");
  let acc = accounts.find((a) => a.email === email);
  // Nouveau compte : invitation vérifiée AVANT de consommer le code de connexion.
  // Accepté : le SIGNUP_CODE général, ou un lien d'invitation personnel (à usage unique).
  const given = typeof body.inviteCode === "string" ? body.inviteCode.trim() : "";
  const personalInvite = !acc && given ? findValidInvite(given) : undefined;
  if (!acc && process.env.SIGNUP_CODE && !personalInvite) {
    if (!crypto.timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(process.env.SIGNUP_CODE)))) {
      throw new GenerationError("Nouveau compte : code d'invitation requis ou incorrect (ou lien d'invitation expiré).", 403);
    }
  }
  consumeCode(email, body.code, "login");
  const isFirst = accounts.length === 0;
  const isNew = !acc;
  if (!acc) {
    const base = email.split("@")[0].replace(/[^a-z0-9_.-]/g, "").slice(0, 24) || "joueur";
    let username = base;
    for (let i = 2; accounts.some((a) => a.username === username); i++) username = `${base}${i}`;
    const displayName = (typeof body.displayName === "string" ? body.displayName.trim().slice(0, 40) : "") || base;
    acc = { id: uid(), email, username, displayName, createdAt: Date.now() };
    accounts = [...accounts, acc];
    saveAccounts();
    if (personalInvite) consumeInvite(given, email);
  }
  return { ...newSession(acc.id), account: publicAccount(acc), isNew, isFirst };
}

// ---------- Migration : anciens comptes à mot de passe ----------

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, Buffer.from(salt, "hex"), 64, { N: 16384, r: 8, p: 1 }).toString("hex");
}

// Connexion par mot de passe, réservée aux comptes qui n'ont pas encore d'e-mail : la session
// obtenue ne sert qu'à rattacher et vérifier une adresse.
export function legacyLogin(body: { username?: unknown; password?: unknown }, ip: string): AuthTokens & { account: Account } {
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  throttle(`legacy:${ip}:${username}`, 8, 600_000, "Trop de tentatives. Réessaie dans quelques minutes.");
  const password = typeof body.password === "string" ? body.password : "";
  const acc = accounts.find((a) => a.username === username && a.passwordHash && !a.email);
  const expected = Buffer.from(acc?.passwordHash ?? "0".repeat(128), "hex");
  const actual = Buffer.from(hashPassword(password, acc?.salt ?? "00".repeat(16)), "hex");
  if (!acc || !crypto.timingSafeEqual(expected, actual)) throw new GenerationError("Identifiant ou mot de passe incorrect (ou compte déjà passé à l'e-mail).", 401);
  return { ...newSession(acc.id, true), account: publicAccount(acc) };
}

export async function requestLinkCode(accountId: string, emailRaw: unknown, ip: string) {
  const email = normalizeEmail(emailRaw);
  if (accounts.some((a) => a.email === email && a.id !== accountId)) throw new GenerationError("Cette adresse est déjà utilisée par un autre compte.", 409);
  await issueCode(email, ip, "link", accountId);
  return { sent: true };
}

export function verifyLinkCode(accountId: string, emailRaw: unknown, code: unknown): AuthTokens & { account: Account } {
  const email = normalizeEmail(emailRaw);
  const p = consumeCode(email, code, "link");
  const acc = accounts.find((a) => a.id === accountId);
  if (!acc || p.accountId !== accountId) throw new GenerationError("Code non valable pour ce compte.", 401);
  if (accounts.some((a) => a.email === email && a.id !== accountId)) throw new GenerationError("Cette adresse est déjà utilisée par un autre compte.", 409);
  acc.email = email;
  // L'e-mail est vérifié : le mot de passe est désactivé, et les anciennes sessions fermées.
  delete acc.passwordHash;
  delete acc.salt;
  saveAccounts();
  sessions = sessions.filter((s) => s.accountId !== accountId);
  return { ...newSession(accountId), account: publicAccount(acc) };
}

// ---------- Divers ----------

export function logout(accessToken: string | undefined) {
  if (!accessToken) return;
  const h = sha256(accessToken);
  sessions = sessions.filter((s) => s.accessHash !== h);
  saveSessions();
}

export function listAccounts(): Account[] {
  return accounts.map(publicAccount);
}

export function getAccount(id: string): Account | undefined {
  const a = accounts.find((x) => x.id === id);
  return a && publicAccount(a);
}

export function updateDisplayName(id: string, name: unknown): Account {
  const a = accounts.find((x) => x.id === id);
  if (!a) throw new GenerationError("Compte introuvable", 404);
  const n = typeof name === "string" ? name.trim().slice(0, 40) : "";
  if (n) a.displayName = n;
  saveAccounts();
  return publicAccount(a);
}

export function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : undefined;
}

// Middleware : exige un jeton d'accès valide (non expiré). res.locals.accountId = compte connecté.
// Une session « ancienne » (mot de passe) ne donne accès qu'au rattachement d'un e-mail.
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const t = bearer(req);
  const h = t && sha256(t);
  const s = h ? sessions.find((x) => x.accessHash === h) : undefined;
  if (!s || !accounts.some((a) => a.id === s.accountId)) {
    res.status(401).json({ error: "Session expirée : reconnecte-toi.", code: "unauthenticated" });
    return;
  }
  if (s.accessExpiresAt < Date.now()) {
    res.status(401).json({ error: "Jeton expiré.", code: "token_expired" });
    return;
  }
  if (s.legacy && !/\/api\/auth\/(me|logout|link-email)/.test(req.originalUrl.split("?")[0])) {
    res.status(403).json({ error: "Ajoute d'abord une adresse e-mail à ton compte.", code: "email_required" });
    return;
  }
  res.locals.accountId = s.accountId;
  next();
}
