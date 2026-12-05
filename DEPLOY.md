# Installer Multivers sur un VPS

Procédure pas à pas pour un VPS **Ubuntu 24.04**. À la fin : l'application est disponible en HTTPS sur ton domaine, installable sur téléphone, et redémarre toute seule.

```
Téléphone / navigateur ──HTTPS──▶ Caddy (certificat automatique) ──▶ Multivers (127.0.0.1:3001) ──▶ API Claude
                                                                         │
                                                              /var/lib/multivers (données)
```

## 0. Ce qu'il te faut

| Élément | Recommandation |
|---|---|
| VPS | Ubuntu 24.04, **2 Go de RAM minimum** (4 Go conseillés : la construction de l'app web est gourmande), 20 Go de disque. Ex. : Hetzner CX22, OVH VPS-1, Scaleway DEV1-S. |
| Nom de domaine | Un domaine ou sous-domaine (ex. `multivers.mondomaine.fr`). |
| Clé API Anthropic | Sur https://console.anthropic.com → API Keys. Ajoute du crédit et **fixe une limite de dépense** (Settings → Limits). |
| Sur ton Mac | Un terminal avec `ssh` et `rsync` (déjà présents sur macOS). |

> **Pourquoi Claude et pas Ollama ?** Un VPS classique n'a pas de carte graphique : un modèle local y prendrait plusieurs minutes par génération. Avec Claude, les générations prennent quelques secondes et se font en parallèle pour tous les utilisateurs. Coût indicatif par génération (réactions à une publication, message…) : environ 0,1 centime avec `claude-haiku-5-5`, environ 5 centimes avec `claude-opus-5-5`. Le mode auto génère du contenu en continu : c'est lui qui pèse le plus sur la facture.

Dans la suite, remplace :
- `IP_DU_VPS` par l'adresse IP de ton serveur ;
- `multivers.mondomaine.fr` par ton domaine ;
- `toi` par ton nom d'utilisateur sur le VPS.

---

## 1. Pointer le domaine vers le VPS

Chez ton registrar (OVH, Gandi, Cloudflare…), crée un enregistrement DNS :

| Type | Nom | Valeur |
|---|---|---|
| A | `multivers` (ou `@` pour le domaine nu) | `IP_DU_VPS` |

Vérifie depuis ton Mac (la propagation peut prendre quelques minutes) :

```bash
dig +short multivers.mondomaine.fr     # doit afficher IP_DU_VPS
```

## 2. Sécuriser le serveur

Connecte-toi (l'hébergeur t'a donné un accès root ou un utilisateur) :

```bash
ssh root@IP_DU_VPS
```

Mets le système à jour et crée ton utilisateur d'administration :

```bash
apt update && apt upgrade -y
adduser toi                      # choisis un mot de passe solide
usermod -aG sudo toi
```

Depuis **ton Mac**, installe ta clé SSH sur le serveur (crée-la d'abord avec `ssh-keygen -t ed25519` si tu n'en as pas) :

```bash
ssh-copy-id toi@IP_DU_VPS
ssh toi@IP_DU_VPS                # doit se connecter sans mot de passe
```

Sur le VPS, interdis la connexion root et par mot de passe, puis active le pare-feu :

```bash
sudo sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/; s/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl restart ssh

sudo ufw allow OpenSSH
sudo ufw allow 80
sudo ufw allow 443
sudo ufw enable                  # répondre y

sudo apt install -y unattended-upgrades fail2ban
sudo dpkg-reconfigure -plow unattended-upgrades   # mises à jour de sécurité automatiques
```

> ⚠️ Garde ta session SSH ouverte et teste une **nouvelle** connexion (`ssh toi@IP_DU_VPS`) dans un autre terminal avant de fermer la première.

## 3. Installer Node.js 22, Caddy et rsync

```bash
# Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs rsync
node -v                          # v22.x

# Caddy (serveur web avec HTTPS automatique)
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

## 4. Créer l'utilisateur et les dossiers de l'application

L'application tourne sous un utilisateur dédié, sans droits d'administration :

```bash
sudo useradd --system --create-home --home-dir /var/lib/multivers --shell /usr/sbin/nologin multivers
sudo mkdir -p /opt/multivers
sudo chown toi:toi /opt/multivers        # pour pouvoir y envoyer le code
sudo chmod 750 /var/lib/multivers
```

- `/opt/multivers` : le code.
- `/var/lib/multivers` : les données (comptes, personas, conversations, images).

## 5. Envoyer le code depuis ton Mac

Depuis **ton Mac**, dans le dossier du projet :

```bash
cd ~/Documents/projects/perso/rs
rsync -az --delete \
  --exclude node_modules --exclude mobile/node_modules \
  --exclude data --exclude dist --exclude mobile/dist \
  --exclude .env --exclude mobile/.expo --exclude .DS_Store \
  ./ toi@IP_DU_VPS:/opt/multivers/
```

> Tes données locales (`data/`) et ta configuration (`.env`) ne sont **pas** envoyées. Pour reprendre tes comptes et conversations actuels, voir l'étape 12.

## 6. Configurer l'application

Sur le VPS :

```bash
cd /opt/multivers
cp deploy/env.production.example .env
nano .env                        # colle ta clé ANTHROPIC_API_KEY, choisis le modèle
```

Contenu attendu (voir `deploy/env.production.example`) :

```ini
NODE_ENV=production
HOST=127.0.0.1          # seul Caddy peut joindre l'application
PORT=3001
TRUST_PROXY=loopback    # vraie IP des visiteurs (limitation des tentatives de connexion)
DATA_DIR=/var/lib/multivers
LLM_PROVIDER=claude
ANTHROPIC_API_KEY=sk-ant-...
CLAUDE_MODEL=claude-opus-5-5     # ou claude-haiku-5-5 / claude-sonnet-5-5 pour réduire les coûts
CLAUDE_EFFORT=low
AUTOPLAY_INTERVAL_MS=120000
SIGNUP_CODE=un-code-secret      # exigé pour créer un compte : génère-le avec `openssl rand -base64 12`
# Envoi des codes de connexion (obligatoire en ligne) : une boîte mail de ton domaine (Plesk / OVH)
SMTP_HOST=mail.mondomaine.fr
SMTP_PORT=465
SMTP_USER=no-reply@mondomaine.fr
SMTP_PASSWORD=mot-de-passe-de-la-boite
MAIL_FROM=Multivers <no-reply@mondomaine.fr>
```

> Sans `SIGNUP_CODE`, n'importe qui trouvant l'adresse peut créer un compte et consommer ta clé API. Donne le code uniquement aux personnes que tu invites.

Protège le fichier (il contient ta clé) :

```bash
sudo chown multivers:multivers .env
sudo chmod 600 .env
```

## 7. Installer les dépendances et construire l'application web

```bash
sudo chown -R multivers:multivers /opt/multivers
cd /opt/multivers
sudo -u multivers npm ci --no-audit --no-fund
sudo -u multivers bash -c "cd mobile && npm ci --no-audit --no-fund"
sudo -u multivers npm run build:web      # crée mobile/dist (1 à 3 minutes)
```

> Si la construction échoue avec « JavaScript heap out of memory », ton VPS manque de RAM. Ajoute un fichier d'échange :
> `sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab`

## 8. Démarrer le service

```bash
sudo cp /opt/multivers/deploy/multivers.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now multivers
sudo systemctl status multivers          # doit afficher « active (running) »
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3001/   # 200
```

Journaux en direct : `sudo journalctl -u multivers -f`

## 9. Activer HTTPS avec Caddy

```bash
sudo cp /opt/multivers/deploy/Caddyfile /etc/caddy/Caddyfile
sudo sed -i 's/multivers.example.com/multivers.mondomaine.fr/' /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo journalctl -u caddy -n 20           # « certificate obtained successfully »
```

Ouvre **https://multivers.mondomaine.fr** : l'écran de connexion de Multivers doit apparaître, avec le cadenas HTTPS.

## 10. Premier lancement

1. Clique sur **Créer un compte**. Le premier compte créé récupère les éventuelles données importées à l'étape 12.
2. Crée ta persona, puis publie quelque chose : les réactions doivent arriver en quelques secondes.

En cas d'erreur, regarde `sudo journalctl -u multivers -n 50`. Les plus courantes :
- « Clé API Anthropic invalide » : clé erronée dans `.env`, puis `sudo systemctl restart multivers` ;
- « crédit insuffisant » : ajoute du crédit dans la console Anthropic.

## 11. Installer l'application sur le téléphone

### PWA (immédiat, gratuit)

- **iPhone** : Safari → `https://multivers.mondomaine.fr` → bouton Partager → **Sur l'écran d'accueil**.
- **Android** : Chrome → `https://multivers.mondomaine.fr` → menu ⋮ → **Installer l'application**.

Grâce au HTTPS, l'app s'ouvre en plein écran, avec son icône et un mode hors-ligne.

### Application native (facultatif)

Depuis **ton Mac**, dans `mobile/` :

```bash
echo "EXPO_PUBLIC_API_URL=https://multivers.mondomaine.fr" > .env
npx eas-cli@latest login                 # compte gratuit sur expo.dev
npx eas-cli@latest build:configure
```

Puis selon le téléphone :

- **Android** : `npx eas-cli@latest build -p android --profile preview`. Tu obtiens un lien vers un fichier `.apk` : ouvre-le sur le téléphone, autorise l'installation, et c'est installé.
- **iPhone** : il faut un compte Apple Developer (99 €/an). Enregistre ton iPhone avec `npx eas-cli@latest device:create`, puis lance `npx eas-cli@latest build -p ios --profile preview`. Tu installes via le lien obtenu, ou via TestFlight avec `npx eas-cli@latest submit -p ios`.

> Publier sur l'App Store ou le Play Store avec les personnages de Harry Potter serait refusé (droits de Warner Bros / J.K. Rowling). Pour un usage personnel ou entre proches, la PWA ou l'APK conviennent.

## 12. (Facultatif) Reprendre les données de ton Mac

Sur **ton Mac**, arrête le serveur local, puis envoie le dossier `data/` :

```bash
cd ~/Documents/projects/perso/rs
rsync -az data/ toi@IP_DU_VPS:/tmp/multivers-data/
```

Sur le VPS, **avant** de créer un compte en ligne (sinon les personas orphelines ne seront pas rattachées) :

```bash
sudo systemctl stop multivers
sudo rsync -a /tmp/multivers-data/ /var/lib/multivers/
sudo chown -R multivers:multivers /var/lib/multivers
sudo rm -rf /tmp/multivers-data
sudo systemctl start multivers
```

- Si tu avais déjà un compte en local, il est importé tel quel : connecte-toi avec le même identifiant et le même mot de passe.
- Sinon, le premier compte créé en ligne récupère tes anciens profils.

## 13. Sauvegardes automatiques

```bash
sudo cp /opt/multivers/deploy/backup.sh /usr/local/bin/multivers-backup
sudo chmod 700 /usr/local/bin/multivers-backup
echo "30 3 * * * root /usr/local/bin/multivers-backup" | sudo tee /etc/cron.d/multivers-backup
sudo /usr/local/bin/multivers-backup && ls -lh /var/backups/multivers/
```

Les 14 dernières sauvegardes sont gardées dans `/var/backups/multivers/`. Pour en récupérer une sur ton Mac :

```bash
scp toi@IP_DU_VPS:/var/backups/multivers/multivers-AAAA-MM-JJ.tar.gz .
```

Restauration (sur le VPS) : `sudo systemctl stop multivers && sudo tar -xzf multivers-AAAA-MM-JJ.tar.gz -C /var/lib && sudo chown -R multivers:multivers /var/lib/multivers && sudo systemctl start multivers`.

## 14. Mettre à jour l'application

À chaque nouvelle version, depuis **ton Mac** :

```bash
cd ~/Documents/projects/perso/rs
rsync -az --delete \
  --exclude node_modules --exclude mobile/node_modules \
  --exclude data --exclude dist --exclude mobile/dist \
  --exclude .env --exclude mobile/.expo --exclude .DS_Store \
  ./ toi@IP_DU_VPS:/opt/multivers/
ssh -t toi@IP_DU_VPS "sudo bash /opt/multivers/deploy/update.sh"
```

Le script réinstalle les dépendances, reconstruit l'app web et redémarre le service. Les données ne sont jamais touchées.

## Commandes utiles

| Action | Commande |
|---|---|
| État du service | `sudo systemctl status multivers` |
| Journaux en direct | `sudo journalctl -u multivers -f` |
| Redémarrer | `sudo systemctl restart multivers` |
| Changer de modèle / de clé | `sudo nano /opt/multivers/.env` puis redémarrer |
| Journaux HTTPS | `sudo journalctl -u caddy -f` |
| Espace disque | `df -h && sudo du -sh /var/lib/multivers` |

## Limites actuelles à connaître

- **Stockage en fichiers JSON** : parfait pour un usage personnel ou quelques dizaines d'utilisateurs. Au-delà, il faudra passer à une base de données (PostgreSQL).
- **Une seule instance** : ne lance pas deux copies du service sur les mêmes données.
- **Inscriptions** : protégées par `SIGNUP_CODE` s'il est défini. Fixe quand même une limite de dépense chez Anthropic.

## Variante : interface sur GitHub Pages, serveur sur le VPS

GitHub Pages n'héberge que des fichiers statiques : il sert **l'interface**. Le **serveur** (comptes, IA, données, e-mails) reste sur ton VPS, installé comme ci-dessus et joignable en HTTPS (ex. `https://api.mondomaine.fr`).

```
Téléphone ──▶ https://compte.github.io/multivers/   (interface, GitHub Pages)
     └──────▶ https://api.mondomaine.fr             (serveur Multivers sur le VPS)
```

1. **Serveur** : suis les étapes 1 à 10 ci-dessus. Dans `.env`, autorise l'interface GitHub Pages :
   ```ini
   ALLOWED_ORIGINS=https://compte.github.io
   ```
   puis `sudo systemctl restart multivers`.
2. **Dépôt GitHub** : pousse le projet sur GitHub. Pour Pages, le dépôt doit être public avec un compte gratuit ; un dépôt privé demande un abonnement payant.
3. **Réglages du dépôt** :
   - **Settings → Pages → Source** : « GitHub Actions » ;
   - **Settings → Secrets and variables → Actions → Variables** : crée `API_URL` = `https://api.mondomaine.fr`.
4. **Publication** : chaque modification de `main` déclenche `.github/workflows/deploy-pages.yml`, qui construit et publie l'app. Tu peux aussi la lancer à la main via **Actions → Déployer sur GitHub Pages → Run workflow**.
5. Ouvre `https://compte.github.io/multivers/` et installe l'app sur le téléphone (Partager → « Sur l'écran d'accueil »).

Tester la version Pages en local : `EXPO_BASE_URL=/multivers EXPO_PUBLIC_API_URL=https://api.mondomaine.fr npm run build:pages` (résultat dans `mobile/dist-pages/`).
