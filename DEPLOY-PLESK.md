# Déployer Multivers sur Plesk (déploiement automatique)

> **Valeurs de ce projet** — serveur : `https://multivers.worbit.app` · interface : `https://anthony-dauria-worbit.github.io/multivers/` · dépôt : `anthony-dauria-worbit/multivers`

Même principe que les anciens projets OneWallet (`OW-API-old`) : GitHub Actions appelle un **webhook de l'extension Git de Plesk**. Plesk récupère le code et exécute les « Additional deploy actions », puis l'**extension Node.js** (Passenger) fait tourner le serveur.

Un seul environnement : la **production**, déployée à **chaque modification de `main`**.

```
GitHub (push sur main) ──▶ webhook Plesk ─▶ git pull + actions ─▶ multivers.worbit.app        (serveur)
                       ──▶ GitHub Pages  ─────────────────────▶ anthony-dauria-worbit.github.io/multivers (interface)
```

| Partie | Déclencheur | Workflow | Configuration GitHub |
|---|---|---|---|
| Serveur (Plesk) | envoi sur `main` (ou manuel) | `deploy-production.yml` | secret `PLESK_PROD_WEBHOOK_URL` |
| Interface (Pages) | envoi sur `main` (ou manuel) | `deploy-pages.yml` | variable `API_URL` |

## 1. Configuration GitHub

- **Settings → Secrets and variables → Actions → Secrets** : `PLESK_PROD_WEBHOOK_URL` = URL du webhook du dépôt dans Plesk (étape 2).
- La vérification TLS est **désactivée par défaut** (le certificat du panneau Plesk ne correspond souvent pas au nom du VPS, ex. `vps-xxxx.vps.ovh.net`). Une fois le certificat corrigé, ajoute la variable `PLESK_PROD_WEBHOOK_STRICT_TLS=true`.
- **Interface sur GitHub Pages** : variable `API_URL=https://multivers.worbit.app`, et **Settings → Pages → Source : GitHub Actions** (voir `DEPLOY.md`, section GitHub Pages).

## 2. Cible Plesk

1. **Domaine** : crée le sous-domaine (ex. `multivers.worbit.app`) et active **SSL/TLS (Let's Encrypt)**.
2. **Git** (Websites & Domains → le domaine → **Git**) :
   - URL du dépôt : `git@github.com:anthony-dauria-worbit/multivers.git`. Ajoute la **clé SSH affichée par Plesk** dans GitHub : dépôt → Settings → **Deploy keys** (lecture seule) ;
   - branche suivie : `main` ;
   - chemin de déploiement : `/multivers.worbit.app` ;
   - mode de déploiement : **automatique** ; copie l'**URL du webhook** affichée dans les réglages du dépôt → secret GitHub correspondant.
3. **Node.js** (Websites & Domains → le domaine → **Node.js**) :
   - version de Node.js : **22** ;
   - racine de l'application (Application root) : `/multivers.worbit.app` ;
   - racine du document (Document root) : **`/multivers.worbit.app/dist-server`** (jamais la racine de l'application : le code et les données y seraient exposés) ;
   - fichier de démarrage (Application startup file) : **`app.cjs`** ;
   - mode : **production**.
4. **Un seul processus, toujours actif** (Apache & nginx Settings → **Additional nginx directives**) :
   ```nginx
   passenger_min_instances 1;
   ```
   Multivers garde en mémoire la file d'attente de l'IA et le mode auto, et ses données dans des fichiers : il doit tourner en **un seul processus**, sans être mis en veille. Ne lance pas plusieurs instances de l'application.

## 3. Mise en place unique : le fichier `.env`

Crée le fichier `.env` **à la main sur le serveur**, à la racine de l'application (via SSH ou le Gestionnaire de fichiers de Plesk), **avant le premier déploiement**. Il n'est pas versionné et reste sur le serveur d'un déploiement à l'autre.

```ini
NODE_ENV=production
TRUST_PROXY=loopback
# Données : ne PAS définir DATA_DIR. Par défaut, elles vont dans « data » à côté du code de
# l'application : bon propriétaire garanti, hors de la racine du document (dist-server),
# ignoré par Git.
# Interface sur GitHub Pages
ALLOWED_ORIGINS=https://anthony-dauria-worbit.github.io
SIGNUP_CODE=un-code-secret

LLM_PROVIDER=claude
ANTHROPIC_API_KEY=sk-ant-...
CLAUDE_MODEL=claude-haiku-5-5
CLAUDE_EFFORT=low

SMTP_HOST=ssl0.ovh.net
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=no-reply@onewallet.fr
SMTP_PASSWORD='mot-de-passe'          # entre guillemets simples s'il contient # ou des espaces
MAIL_FROM=Multivers <no-reply@onewallet.fr>
```

Puis : `chmod 600 .env`. Le dossier `data` est créé automatiquement au premier démarrage.

> ⚠️ N'indique pas de chemin absolu dans `DATA_DIR` : le chemin vu par l'application (abonnement Plesk, isolation CageFS) peut différer de celui affiché dans le Gestionnaire de fichiers, ce qui provoque `EACCES: permission denied`.

## 4. Additional deploy actions

Colle ces commandes dans **Git → réglages du dépôt → Additional deploy actions** :

```bash
[ -f .env ] || { echo "Fichier .env manquant : crée-le sur le serveur avant le premier déploiement."; exit 1; }
SKIP_MOBILE=1 npm ci --include=dev
npm run build:server
mkdir -p tmp && touch tmp/restart.txt
```

- `SKIP_MOBILE=1` : n'installe pas l'application mobile (l'interface est publiée sur GitHub Pages). Pour que le serveur serve aussi l'interface, retire `SKIP_MOBILE=1` et ajoute `npm run build:web` avant la dernière ligne.
- `--include=dev` : les outils de compilation sont nécessaires, même si Plesk définit `NODE_ENV=production`.
- `touch tmp/restart.txt` : demande à Passenger de redémarrer l'application avec le nouveau code. Si elle ne redémarre pas, utilise **Restart App** dans l'onglet Node.js.

## 5. Publier

Chaque `git push` sur `main` met en ligne le serveur (Plesk) et l'interface (GitHub Pages). Pour relancer sans modification : onglet **Actions** → « Déployer en production (Plesk) » → **Run workflow**.

Suis l'exécution dans l'onglet **Actions** du dépôt, puis vérifie `https://multivers.worbit.app/api/auth/config` : la réponse doit contenir `"emailConfigured":true`.

## Dépannage

- **`nodenv: command not found`** avant les commandes : les actions de déploiement tournent dans un shell restreint. Dans Websites & Domains → le domaine → Hosting & DNS → **Hosting**, choisis l'accès SSH **`/bin/bash`** au lieu d'un shell chrooté. Avec CloudLinux CageFS, le souci peut venir de l'environnement Node.js Toolkit de Plesk et nécessiter une correction côté serveur.
- **`EACCES … impossible d'écrire dans …`** : retire la ligne `DATA_DIR` du `.env` (les données iront dans `data` à côté du code), supprime un éventuel dossier `data` créé à la main, puis **Restart App**. Le message indique l'utilisateur du processus et le propriétaire du dossier.
- **Erreur 502 / application qui ne démarre pas** : consulte les journaux (onglet Node.js → logs, ou `/var/www/vhosts/worbit.app/logs/`). Vérifie que `dist-server/index.mjs` existe (l'action `npm run build:server` a réussi) et que `.env` est présent.
- **Codes de connexion non reçus** : vérifie les variables `SMTP_*` (mot de passe entre guillemets s'il commence par `#`) et regarde les journaux à la recherche de `[mail]`.
- **Appels bloqués depuis GitHub Pages** : `ALLOWED_ORIGINS` doit contenir exactement l'origine de la page (`https://anthony-dauria-worbit.github.io`, sans chemin).
