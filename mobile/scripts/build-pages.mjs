// Construit la version web pour GitHub Pages (https://compte.github.io/depot/).
// Variables : EXPO_BASE_URL (ex. /multivers) et EXPO_PUBLIC_API_URL (adresse HTTPS du serveur).
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const base = (process.env.EXPO_BASE_URL || "").replace(/\/$/, "");
const api = process.env.EXPO_PUBLIC_API_URL || "";
if (!api) {
  console.error("✗ EXPO_PUBLIC_API_URL manquant : l'adresse du serveur Multivers (ex. https://multivers.mondomaine.fr).");
  process.exit(1);
}
if (!/^https:\/\//.test(api) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(api)) {
  console.warn("⚠ EXPO_PUBLIC_API_URL n'est pas en HTTPS : depuis GitHub Pages (HTTPS), le navigateur bloquera les appels.");
}
console.log(`→ Construction pour ${base || "/"} — serveur : ${api}`);
// Dossier séparé : ne touche pas à dist/, servi par le serveur local.
execSync("npx expo export -p web --clear --output-dir dist-pages", { stdio: "inherit", env: { ...process.env, EXPO_BASE_URL: base } });

const dist = path.resolve("dist-pages");
// Liens absolus de la page (manifeste, icônes, service worker) → préfixés par le sous-dossier.
const indexPath = path.join(dist, "index.html");
let html = fs.readFileSync(indexPath, "utf8");
if (base) {
  html = html
    // Uniquement les liens qui ne sont pas déjà préfixés (Expo préfixe lui-même ses scripts).
    .replace(new RegExp(`(href|src)="\\/(?!\\/)(?!${base.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\/)`, "g"), `$1="${base}/`)
    .replace(/register\("\/sw\.js"\)/g, `register("${base}/sw.js", { scope: "${base}/" })`);
}
fs.writeFileSync(indexPath, html);
// GitHub Pages : les liens directs (ex. /depot/chat/123) renvoient vers l'application.
fs.copyFileSync(indexPath, path.join(dist, "404.html"));
// Sans ce fichier, GitHub Pages (Jekyll) ignore le dossier « _expo » qui contient l'application.
fs.writeFileSync(path.join(dist, ".nojekyll"), "");
console.log("✓ dist-pages/ prêt pour GitHub Pages (404.html et .nojekyll ajoutés)");
