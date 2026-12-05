// Envoi des e-mails (codes de connexion) via SMTP.
// Sans configuration SMTP (développement local), le code est affiché dans le terminal du serveur.
import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { DATA_DIR } from "./store";

// Mêmes variables que OneWallet (SMTP_PASSWORD), SMTP_PASS reste accepté.
// Exemples : MailHog en local (localhost:1025, sans TLS) ; boîte OVH (ssl0.ovh.net:465, TLS).
const host = process.env.SMTP_HOST;
const port = Number(process.env.SMTP_PORT) || 587;
const secure = process.env.SMTP_SECURE !== undefined ? process.env.SMTP_SECURE === "true" : port === 465;
const pass = process.env.SMTP_PASSWORD ?? process.env.SMTP_PASS;
const transporter = host
  ? nodemailer.createTransport({ host, port, secure, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass } : undefined })
  : null;

const FROM = process.env.MAIL_FROM || "Multivers <no-reply@localhost>";

export const mailConfigured = () => !!transporter;

export async function sendLoginCode(to: string, code: string) {
  const subject = `${code} — ton code de connexion Multivers`;
  const text = `Bonjour,

Voici ton code de connexion à Multivers : ${code}

Il est valable 10 minutes et ne peut servir qu'une fois.
Si tu n'as pas demandé ce code, ignore simplement cet e-mail.`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:420px;margin:auto;padding:24px;background:#0f0d0a;color:#f1e9da;border-radius:16px">
  <p style="color:#d4a43a;font-weight:800;letter-spacing:1px">✨ MULTIVERS</p>
  <p>Voici ton code de connexion :</p>
  <p style="font-size:34px;font-weight:800;letter-spacing:8px;color:#f0c75e;margin:16px 0">${code}</p>
  <p style="color:#9c8f7a;font-size:13px">Valable 10 minutes, utilisable une seule fois.<br>Si tu n'as pas demandé ce code, ignore cet e-mail.</p>
</div>`;
  if (!transporter) {
    // Mode local sans e-mail : terminal du serveur + fichier data/codes-de-connexion.log (lisible par toi seul).
    const line = `${new Date().toLocaleString("fr-FR")} — code pour ${to} : ${code}  (valable 10 min)`;
    console.log(`\n[connexion] ⚠ SMTP non configuré — ${line}\n`);
    fs.appendFileSync(path.join(DATA_DIR, "codes-de-connexion.log"), line + "\n", { mode: 0o600 });
    return;
  }
  await transporter.sendMail({ from: FROM, to, subject, text, html });
}
