// Fichier de démarrage pour l'extension Node.js de Plesk (Phusion Passenger).
// Plesk lance ce fichier ; il charge le serveur compilé (npm run build:server → dist-server/index.mjs).
// Passenger prend la main sur le port d'écoute : PORT et HOST sont ignorés ici.
import("./dist-server/index.mjs").catch((e) => {
  console.error("Impossible de démarrer Multivers :", e);
  process.exit(1);
});
