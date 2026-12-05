// Configuration dynamique : reprend app.json et ajoute le chemin de base pour un hébergement
// dans un sous-dossier (GitHub Pages : https://compte.github.io/depot/ → EXPO_BASE_URL=/depot).
module.exports = ({ config }) => ({
  ...config,
  experiments: {
    ...config.experiments,
    baseUrl: process.env.EXPO_BASE_URL || "",
  },
});
