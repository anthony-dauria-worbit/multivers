// Types partagés entre le serveur et l'application.

// ---------- Univers ----------

export interface Character {
  id: string;
  name: string;
  handle: string;
  avatar: string; // emoji, ou URL d'image (/uploads/…)
  color: string; // couleur de fond de l'avatar
  bio: string; // bio publique affichée sur le profil
  personality: string; // consignes de jeu de rôle (style d'écriture, tics, relations)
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
  fanStyle: string; // à quoi ressemblent les comptes anonymes de l'univers
  characters: Character[];
}

// ---------- Comptes et personas (façon Character.AI) ----------

export interface Account {
  id: string;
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
  description?: string; // « qui je suis » : transmis aux personnages
  createdAt: number;
}
export type PersonaProfile = ProfileSummary;

// Identité de l'utilisateur à l'intérieur d'un univers.
export interface Persona {
  name: string;
  handle: string;
  avatar: string;
  bio: string;
  role: string;
  followers: number;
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
  from: "me" | string; // "me" ou id de personnage
  text: string;
  createdAt: number; // peut être dans le futur (message en cours d'écriture)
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

export interface UniverseState {
  persona: Persona;
  context: string;
  customCharacters: Character[];
  posts: Post[];
  conversations: Conversation[];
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
