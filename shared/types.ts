// Types partagés entre le serveur et l'application.

// ---------- Univers ----------

export interface Character {
  id: string;
  name: string;
  shortName?: string; // nom d'usage court (« Rogue », « Dumbledore »), sinon le prénom
  handle: string;
  avatar: string; // emoji, ou URL d'image (/uploads/…)
  color: string; // couleur de fond de l'avatar
  bio: string; // bio publique affichée sur le profil
  personality: string; // caractère, valeurs, ce qui le fait réagir
  voice?: string; // façon d'écrire : ton, tics de langage, ponctuation, émojis
  relationships?: string; // liens avec les autres personnages et attitude envers l'utilisateur
  examples?: string[]; // quelques messages typiques (modèles de style, rédigés pour l'app)
  followers: number;
  verified?: boolean;
  custom?: boolean; // personnage créé par l'utilisateur
}

export interface Universe {
  id: string;
  name: string;
  tagline: string;
  emoji: string;
  accent: string;
  appName: string; // nom du réseau social dans l'univers
  lore: string; // description du monde pour le modèle
  defaultContext: string; // période / situation par défaut
  defaultPersona: Persona; // identité de départ de l'utilisateur dans cet univers
  personaFields: PersonaField[]; // détails propres à l'univers demandés pour une persona (ex. maison)
  fanStyle: string; // à quoi ressemblent les comptes anonymes de l'univers
  characters: Character[];
}

// Champ de description d'une persona propre à un univers (ex. « Maison » dans Harry Potter).
export interface PersonaField {
  id: string;
  label: string;
  type: "select" | "text";
  options?: string[];
  placeholder?: string;
  required?: boolean;
}

// ---------- Comptes et personas (façon Character.AI) ----------

export interface Account {
  id: string;
  email?: string; // identifiant de connexion (code à usage unique envoyé par e-mail)
  username: string;
  displayName: string;
  createdAt: number;
}

// Une persona : une identité que l'utilisateur incarne. Un compte en a plusieurs ;
// chacune a ses propres conversations et souvenirs dans chaque univers.
export interface ProfileSummary {
  id: string;
  accountId?: string;
  name: string;
  avatar: string;
  color: string;
  description?: string; // résumé « qui je suis » (une phrase)
  age?: string;
  appearance?: string; // physique
  personality?: string; // caractère
  backstory?: string; // histoire
  createdAt: number;
}
export type PersonaProfile = ProfileSummary;

// Session : jeton d'accès (24 h) + jeton de rafraîchissement (renouvelé à chaque utilisation).
export interface AuthTokens {
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
}

// Identité de l'utilisateur à l'intérieur d'un univers.
export interface Persona {
  name: string;
  handle: string;
  avatar: string;
  bio: string;
  role: string;
  followers: number;
  extra?: Record<string, string>; // champs propres à l'univers (maison, baguette…)
}

// ---------- Contenus ----------

export type Author =
  | { type: "me" }
  | { type: "character"; characterId: string }
  | { type: "fan"; name: string; handle: string };

export interface Stats {
  likes: number;
  reposts: number;
  views: number;
}

export interface Comment {
  id: string;
  author: Author;
  text: string;
  createdAt: number; // peut être dans le futur : le commentaire « arrive » à cette date
  likes: number;
  liked?: boolean;
  replies: Comment[];
}

export interface Post {
  id: string;
  author: Author;
  text: string;
  image?: string; // URL d'une photo jointe (/uploads/…)
  createdAt: number;
  stats: Stats;
  // Animation de croissance des compteurs : de `from` à `stats` entre start et end.
  wave?: { from: Stats; start: number; end: number };
  liked?: boolean;
  reposted?: boolean;
  comments: Comment[];
  pending?: boolean;
  error?: string;
  memoryCursor?: number; // date du dernier commentaire analysé par la mémoire
}

export interface Message {
  id: string;
  from: "me" | "narrator" | string; // "me", "narrator" (ellipse temporelle) ou id de personnage
  text: string;
  createdAt: number; // peut être dans le futur (message en cours d'écriture)
  kind?: "timeskip"; // ellipse : « Trois jours plus tard… »
}

export interface Conversation {
  id: string;
  participantIds: string[]; // personnages (l'utilisateur est implicite)
  title: string; // vide pour une conversation privée à deux
  isGroup: boolean;
  messages: Message[];
  summary: string; // résumé des anciens messages (mémoire de la conversation)
  summarizedCount: number; // nombre de messages inclus dans le résumé
  memoryCursor: number; // date du dernier message analysé par la mémoire
  lastReadAt: number;
  updatedAt: number;
  // Versions alternatives de la dernière réponse des personnages (régénération façon Character.AI).
  turnVersions?: Message[][];
  turnIndex?: number;
  pending?: boolean;
  error?: string;
}

// Un souvenir : fait durable extrait automatiquement des échanges.
export interface Fact {
  id: string;
  text: string;
  knownBy: "all" | string[]; // tout le monde, ou seulement ces personnages
  createdAt: number;
  source: "dm" | "group" | "post" | "comment";
}

// ---------- Histoires originales (« Et si… ») ----------

// Rôle jouable proposé par le créateur d'une histoire (persona prête à l'emploi pour les autres joueurs).
export interface StoryRole {
  id: string;
  name: string;
  avatar: string;
  color: string;
  description: string; // qui c'est, physique, personnalité, place dans l'histoire
}

// Modèle d'histoire, partageable dans la bibliothèque.
export interface StoryTemplate {
  id: string;
  universeId: string;
  authorAccountId: string;
  authorName: string;
  title: string;
  premise: string; // « Et si… »
  divergence: string; // ce qui change par rapport au canon
  setting: string; // époque, lieu, situation de départ
  opening: string; // scène d'ouverture
  castIds: string[]; // personnages de l'univers impliqués
  roles: StoryRole[]; // personas proposées (le joueur peut aussi garder la sienne)
  narration: "user" | "shared"; // le joueur narre tout, ou l'IA narre aussi
  visibility: "private" | "public";
  plays: number;
  createdAt: number;
  updatedAt: number;
}

export interface StoryEntry {
  id: string;
  from: "me" | "narrator" | string; // le joueur, la narration de l'IA, ou un personnage
  mode?: "narration" | "dialogue"; // pour les entrées du joueur
  action?: string; // didascalie d'un personnage (« plisse les yeux »)
  text: string;
  createdAt: number;
}

// Partie jouée par une persona : une réalité à part, avec sa propre mémoire (résumé).
export interface StoryRun {
  id: string;
  templateId: string;
  title: string;
  premise: string;
  roleId: string | null; // null = la persona du joueur
  entries: StoryEntry[];
  summary: string;
  summarizedCount: number;
  pending?: boolean;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UniverseState {
  persona: Persona;
  context: string;
  customCharacters: Character[];
  posts: Post[];
  conversations: Conversation[];
  stories?: StoryRun[]; // parties d'histoires originales en cours
  memory: Fact[];
  avatarOverrides?: Record<string, string>; // photo choisie pour un personnage existant
  autoplay?: boolean; // mode auto : l'univers vit tout seul
  lastSeenAt?: number; // dernière visite (le mode auto ne tourne que si quelqu'un regarde)
  lastAutoAt?: number;
  feedPending?: boolean;
  lastError?: { message: string; at: number };
}

// Réponse de GET /api/profiles/:id/universes/:uid
export interface StateResponse {
  universe: Universe;
  characters: Character[]; // univers + personnages créés
  state: UniverseState;
  now: number; // heure serveur (pour l'apparition progressive)
}

// Un avatar est soit un emoji, soit une image.
export function isImageAvatar(avatar: string | undefined): boolean {
  return !!avatar && (avatar.startsWith("/uploads/") || avatar.startsWith("http") || avatar.startsWith("data:image"));
}

// Nom court d'un personnage : nom d'usage s'il est défini, sinon le premier mot du nom.
export function shortName(c: { name: string; shortName?: string }): string {
  return c.shortName || c.name.split(" ")[0];
}

// ---------- Messages entre joueurs (persona à persona, comptes différents) ----------

// Identité publique d'une persona dans un univers (annuaire, conversations) : jamais l'e-mail.
export interface PublicPersona {
  id: string;
  name: string;
  avatar: string;
  color: string;
  handle: string;
  description: string;
  role: string;
  extra: Record<string, string>; // maison, statut…
  age?: string;
  appearance?: string; // le physique se voit : il est public
  deleted?: boolean;
}

export interface DirectMessage {
  id: string;
  from: string; // id de la persona qui écrit, ou "narrator" (ellipse temporelle)
  text: string;
  createdAt: number;
  kind?: "timeskip";
}

export interface DirectThread {
  id: string;
  universeId: string;
  memberIds: string[]; // personas (2 pour une conversation privée)
  messages: DirectMessage[];
  lastReadAt: Record<string, number>; // par persona
  hiddenFor?: string[]; // personas qui ont « supprimé » la conversation chez elles
  createdAt: number;
  updatedAt: number;
}

export interface DirectThreadSummary {
  id: string;
  universeId: string;
  members: PublicPersona[]; // les autres membres
  last: DirectMessage | null;
  unread: number;
  updatedAt: number;
}

export interface DirectEntry extends DirectThreadSummary {
  messages: DirectMessage[];
  seenAt: number; // l'autre a lu jusqu'à cette date
}
