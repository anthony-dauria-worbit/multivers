# Multivers — simulateur de réseaux sociaux de fiction

Un réseau social où tu publies, discutes en privé ou en groupe, et où les personnages d'un univers de fiction réagissent et **se souviennent** de vos échanges. Premier univers : **Harry Potter** (le réseau s'y appelle « Hibou »).

L'IA est au choix : **Ollama** (gratuit, en local sur ton Mac) ou **Claude** (clé API Anthropic, meilleure qualité).

## Démarrage

```bash
npm install                # installe aussi l'application (dossier mobile/)
ollama pull mistral-nemo   # une seule fois (~7 Go)
cp .env.example .env       # LLM_PROVIDER=ollama par défaut
```

| Commande | Usage |
|---|---|
| `npm run dev` | Développement : serveur + application web Expo sur http://localhost:8081 |
| `npm run phone` | **Téléphone** : construit la PWA et la sert sur http://&lt;IP-du-Mac&gt;:3001 (l'adresse s'affiche au démarrage) |
| `npm run typecheck` | Vérifie les types (serveur + application) |
| `npm run build:server` | Compile le serveur pour la production (`dist-server/`, utilisé par Plesk via `app.cjs`) |
| `npm run build:pages` | Construit l'interface pour GitHub Pages (`mobile/dist-pages/`) |

**Mise en ligne** : `DEPLOY-PLESK.md` (déploiement automatique sur Plesk par webhook, comme les anciens projets OneWallet) et `DEPLOY.md` (VPS sans Plesk, et interface sur GitHub Pages).

L'application Ollama doit tourner (icône dans la barre de menus, ou `ollama serve`).

### Installer sur le téléphone (PWA)

1. Sur le Mac : `npm run phone`, puis note l'adresse « Sur le téléphone : http://192.168.x.x:3001 ».
2. Téléphone sur le **même Wi-Fi** : ouvre cette adresse.
   - **iPhone (Safari)** : bouton Partager → « Sur l'écran d'accueil ».
   - **Android (Chrome)** : menu ⋮ → « Ajouter à l'écran d'accueil ».
3. L'app s'ouvre en plein écran avec son icône. Le Mac doit rester allumé (c'est lui qui fait tourner l'IA et garde les données).

> Sur une adresse `http://` (hors localhost), les navigateurs n'activent pas le service worker : l'app s'installe et fonctionne, mais sans mode hors-ligne. Ce sera réglé avec un hébergement HTTPS ou l'application native.

## Fonctionnalités

- **Connexion sans mot de passe** : e-mail + code à usage unique (6 chiffres, 10 min) à chaque connexion ; jeton d'accès de 24 h renouvelé automatiquement (rotation du jeton de rafraîchissement, révocation en cas de réutilisation). Les anciens comptes à mot de passe rattachent un e-mail à leur première connexion.
- **Comptes et personas** (façon Character.AI) : un compte regroupe plusieurs **personas**, les identités que tu incarnes. Chaque persona a un nom, une photo ou un emoji, et une description « qui je suis » transmise aux personnages. Elle a aussi ses propres conversations et souvenirs dans chaque univers. Les profils créés avant l'arrivée des comptes sont rattachés au premier compte créé.
- **Mode auto** (bouton « Auto » en haut du fil) : tant que l'app est ouverte, l'univers vit tout seul. Les personnages publient, t'écrivent en privé et discutent dans les groupes.
- **✨ Suggérer avec l'IA** : dans l'écran de publication et dans les conversations, l'IA rédige (ou améliore ton brouillon) dans ta voix, ou dans celle du personnage au nom duquel tu publies.
- **Images** : photo d'avatar pour tes personas, tes personnages créés et même les personnages existants (appui sur leur avatar), et photos jointes aux publications.
- **Publier** en ton nom ou au nom de n'importe quel personnage ; les réactions arrivent en direct (compteurs qui montent, commentaires qui tombent un par un).
- **Répondre** dans les fils de commentaires ; « Plus de réactions » relance une vague.
- **Messages privés** avec chaque personnage.
- **Groupes** : discussions avec plusieurs personnages, qui se répondent entre eux ; bouton « Laisser discuter » pour qu'ils continuent sans toi. Appuie sur le titre du groupe pour modifier les membres.
- **Mémoire native** (sans rien épingler) :
  - après chaque échange, l'IA extrait les faits durables (confidences, promesses, événements, préférences, relations) ;
  - chaque souvenir sait **qui est au courant** : ce que tu confies à Hagrid en privé, Drago ne le saura jamais ; ce qui est publié est public ;
  - les longues conversations sont résumées au fil de l'eau ; la mémoire se condense quand elle grossit ;
  - l'écran « Mémoire » (onglet Profil) montre ce que les personnages ont retenu et permet d'oublier un souvenir.
- **Histoires originales « Et si… »** (onglet Histoires), façon Character.AI :
  - crée une réalité alternative : prémisse, ce qui change par rapport au canon, époque, scène d'ouverture, casting de personnages, rôles proposés (personas prêtes à jouer) ; ✨ l'IA peut tout compléter ;
  - deux modes : **tu narres tout** (l'IA ne fait que parler à travers les personnages) ou **narration partagée** ;
  - **partage** : une histoire publique apparaît dans la bibliothèque de tous les comptes, qui la jouent avec un rôle proposé ou leur propre persona ;
  - chaque partie est une réalité à part, avec sa propre mémoire (résumé) ; ✨ suggérer la suite, régénérer, revenir en arrière.
- **Conversations** : réponses rapides (3 propositions, façon Teams), menu ✨ (suggérer, passer le temps, régénérer, recommencer la conversation et ses souvenirs), appui long sur un message (copier, modifier, régénérer avec versions ‹ 1/3 ›, supprimer à partir d'ici).
- **Personas détaillées** : physique, personnalité, histoire, champs propres à l'univers (maison, baguette, patronus…), avec génération ✨ champ par champ.
- **Réglages** : identité dans l'univers (rôle, abonnés sans limite), situation de l'histoire, création de personnages.
- Mise en forme : `[photo : description]`, `[sondage : ...]`, `#hashtags`, `@mentions` cliquables.

## Architecture

```
shared/
  types.ts               types partagés serveur/application
  universes/             un fichier par univers (personnages, lore, identité de départ)
server/                  API Express (Node)
  index.ts               démarrage, sert aussi la PWA (mobile/dist)
  routes.ts              API REST : comptes, personas, publications, conversations, mémoire
  auth.ts                comptes : inscription, connexion, sessions (scrypt + jetons)
  autopilot.ts           mode auto et suggestions ✨
  uploads.ts             images téléversées (data/uploads)
  store.ts               stockage JSON dans data/ (un fichier par persona)
  simulation.ts          génération : réactions, fil, messages privés et de groupe
  memory.ts              mémoire : extraction des faits, résumés, condensation
  stories.ts             histoires originales : bibliothèque partagée, parties, narration
  assist.ts              ✨ génération des champs de persona
  context.ts             construction des prompts (univers, personnages, souvenirs)
  queue.ts               file d'attente des appels IA (priorité à l'utilisateur, mémoire en fond)
  llm.ts / ollama.ts / claude.ts   fournisseurs d'IA
mobile/                  application Expo (SDK 58, Expo Router) — web/PWA aujourd'hui, native demain
  src/app/               écrans (une route par fichier)
  src/components/        composants partagés
  src/lib/               API, store (zustand), horloge, mise en forme
  public/                manifeste PWA, icônes, service worker
data/                    comptes, personas, images (créé automatiquement, non versionné)
```

Les données vivent sur le serveur : le téléphone et l'ordinateur voient les mêmes publications et conversations. Les générations tournent en tâche de fond : l'application interroge le serveur régulièrement et affiche les contenus au fur et à mesure.

### Ajouter un univers

1. Copier `shared/universes/harry-potter.ts` (ex. `star-wars.ts`) et adapter `lore`, `appName`, `fanStyle`, `defaultContext`, `defaultPersona` et `characters`.
2. L'ajouter à la liste dans `shared/universes/index.ts`.

## Configuration (`.env`)

| Variable | Défaut | Rôle |
|---|---|---|
| `LLM_PROVIDER` | `ollama` | `ollama` ou `claude` |
| `OLLAMA_MODEL` | `mistral-nemo` | Modèle local |
| `OLLAMA_HOST` | `http://localhost:11434` | Adresse d'Ollama |
| `OLLAMA_NUM_CTX` | `16384` | Taille de contexte |
| `ANTHROPIC_API_KEY` | — | Clé API Anthropic |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Modèle Claude |
| `CLAUDE_EFFORT` | `low` | `low` = rapide ; `medium`/`high` = plus fin mais plus lent |
| `OLLAMA_TIMEOUT_MS` | `480000` | Durée maximale d'une génération locale |
| `AUTOPLAY_INTERVAL_MS` | `100000` (Ollama) / `45000` (Claude) | Délai entre deux actions du mode auto |
| `PORT` | `3001` | Port du serveur |
| `DATA_DIR` | `./data` | Dossier des données des profils |

Pour l'application native plus tard, `EXPO_PUBLIC_API_URL` (dans `mobile/.env`) indique l'adresse du serveur.

## Sécurité

- Connexion par code à usage unique envoyé par e-mail (haché, 10 min, 5 essais, envois limités) ; aucune information sur l'existence d'un compte.
- Jeton d'accès de 24 h + jeton de rafraîchissement renouvelé à chaque utilisation (30 jours glissants) ; réutiliser un ancien jeton révoque la session. Seuls des hachages sont stockés.
- Chaque persona n'est accessible que par son compte ; tentatives de connexion limitées.
- Le serveur écoute sur le réseau local en HTTP : à n'exposer sur Internet que derrière HTTPS.
