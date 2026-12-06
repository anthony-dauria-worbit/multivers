import "dotenv/config";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { provider } from "./llm";
import { api } from "./routes";
import { startAutopilot } from "./autopilot";
import { flushDirect } from "./direct";
import { clearPendingFlags, flushAll } from "./store";
import { UPLOADS_DIR } from "./uploads";

const app = express();
// Derrière un proxy (Caddy, Nginx) : req.ip doit être l'adresse du visiteur, pas celle du proxy.
if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY === "true" ? true : process.env.TRUST_PROXY);
app.use(express.json({ limit: "12mb" })); // images en base64

// Autorise l'application Expo en développement (autre port) et le téléphone sur le réseau local.
app.use((req, res, next) => {
  // ALLOWED_ORIGINS (facultatif) : liste d'origines autorisées, ex. https://compte.github.io
  // Sans valeur : toutes (sans risque ici, l'authentification passe par un jeton, pas par des cookies).
  const allowed = (process.env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean);
  const origin = req.headers.origin;
  if (!allowed.length) res.setHeader("Access-Control-Allow-Origin", "*");
  else if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "600");
  if (req.method === "OPTIONS") return void res.sendStatus(204);
  next();
});

app.use("/api", api);
app.use("/uploads", express.static(UPLOADS_DIR, { maxAge: "30d", immutable: true }));

// Sert la version web (PWA) exportée par Expo, si elle existe.
const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../mobile/dist");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("/{*splat}", (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

clearPendingFlags();
startAutopilot();
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    flushAll();
    flushDirect();
    process.exit(0);
  });
}

const port = Number(process.env.PORT) || 3001;
// HOST=127.0.0.1 en production : seul le proxy HTTPS peut joindre le serveur.
const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  const ia = provider === "claude" ? `Claude (${process.env.CLAUDE_MODEL || "claude-opus-5-5"})` : `Ollama (${process.env.OLLAMA_MODEL || "mistral-nemo"})`;
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  console.log(`API prête — IA : ${ia}`);
  console.log(`  Sur ce Mac :      http://localhost:${port}`);
  if (lan && host === "0.0.0.0") console.log(`  Sur le téléphone : http://${lan}:${port}  (même Wi-Fi)`);
});
