import { Router, type Request, type Response } from "express";
import { shortName } from "../shared/types";
import { getUniverse, universes } from "../shared/universes";
import type { Character, Comment, Conversation, Persona, Post, StateResponse } from "../shared/types";
import { buildCtx, flattenComments } from "./context";
import { GenerationError } from "./errors";
import { assistPersona } from "./assist";
import {
  addPlayerEntry,
  assistStory,
  createTemplate,
  deleteRun,
  deleteTemplate,
  getTemplate,
  listTemplates,
  regenerateStory,
  rewindStory,
  startRun,
  storyTurn,
  suggestStory,
  updateTemplate,
} from "./stories";
import { smartReplies, suggest } from "./autopilot";
import {
  addUserComment,
  editUserMessage,
  generateChat,
  generateFeed,
  generateReactions,
  regenerateLastTurn,
  restartConversation,
  rewindFrom,
  selectTurnVersion,
  skipTime,
} from "./simulation";
import { saveImage } from "./uploads";
import {
  bearer,
  getAccount,
  inviteRequired,
  listAccounts,
  legacyLogin,
  logout,
  refresh,
  requestLinkCode,
  requestLoginCode,
  requireAuth,
  updateDisplayName,
  verifyLinkCode,
  verifyLoginCode,
} from "./auth";
import { createInvite, findValidInvite, isAdmin, listInvites, revokeInvite, type Invite } from "./invites";
import { deleteMessage, directory, getThread, hideThread, listThreads, markRead, openThread, playerSheet, sendMessage } from "./direct";
import { directSmartReplies, directSuggest, directTimeskip } from "./direct-ai";
import { mailConfigured } from "./mailer";
import { assertOwner, claimOrphans, createProfile, deleteProfile, listProfiles, mutate, resetUniverse, uid, updateProfile } from "./store";

export const api = Router();

type Handler = (req: Request) => unknown;
const h = (fn: Handler) => (req: Request, res: Response) => {
  try {
    res.json(fn(req) ?? { ok: true });
  } catch (error) {
    if (error instanceof GenerationError) res.status(error.status).json({ error: error.message });
    else {
      console.error(error);
      res.status(500).json({ error: "Erreur interne du serveur" });
    }
  }
};

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
// Un avatar est un emoji (quelques caractères) ou une image téléversée sur ce serveur.
const avatarValue = (v: unknown, fallback: string) => {
  const a = str(v, 200);
  if (a.startsWith("/uploads/") && /^\/uploads\/[a-z0-9]+\.(jpg|png|webp|gif)$/.test(a)) return a;
  return a && a.length <= 12 && !a.startsWith("/") ? a : fallback;
};

// ---------- Comptes ----------

const ip = (req: Request) => req.ip ?? "?";

api.get("/auth/config", h(() => ({ inviteRequired: inviteRequired(), emailConfigured: mailConfigured() })));

// Vérifie un lien d'invitation (écran de connexion) : valable ou non, et qui invite.
const inviteChecks = new Map<string, number[]>();
api.get("/invite-check", (req, res) => {
  const key = ip(req);
  const now = Date.now();
  const hits = (inviteChecks.get(key) ?? []).filter((t) => now - t < 600_000);
  if (hits.length >= 30) return void res.status(429).json({ error: "Trop de vérifications." });
  inviteChecks.set(key, [...hits, now]);
  const inv = findValidInvite(req.query.code);
  const by = inv ? getAccount(inv.createdBy) : undefined;
  res.json({ valid: !!inv, invitedBy: by?.displayName ?? null });
});

// Envoi d'un code de connexion par e-mail.
api.post("/auth/request-code", async (req, res) => {
  try {
    res.json(await requestLoginCode(req.body?.email, ip(req)));
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message });
  }
});

// Vérification du code : connexion (le compte est créé à la première connexion).
api.post(
  "/auth/verify",
  h((req) => {
    const r = verifyLoginCode(req.body ?? {}, ip(req));
    // Premier compte : il récupère les personas créées avant l'arrivée des comptes.
    const claimed = r.isFirst ? claimOrphans(r.account.id) : 0;
    const { isFirst: _first, ...rest } = r;
    return { ...rest, personas: listProfiles(r.account.id), claimed };
  }),
);

// Renouvellement de la session (jeton d'accès de 24 h) avec rotation du jeton de rafraîchissement.
api.post(
  "/auth/refresh",
  h((req) => {
    const r = refresh(req.body?.refreshToken);
    return { ...r, personas: listProfiles(r.account.id) };
  }),
);

// Anciens comptes à mot de passe : connexion limitée au rattachement d'un e-mail.
api.post(
  "/auth/legacy-login",
  h((req) => {
    const r = legacyLogin(req.body ?? {}, ip(req));
    return { ...r, personas: listProfiles(r.account.id), emailRequired: true };
  }),
);
api.post("/auth/signup", (_req, res) => void res.status(410).json({ error: "La connexion se fait désormais par e-mail, avec un code à usage unique." }));
api.post("/auth/login", (_req, res) => void res.status(410).json({ error: "La connexion se fait désormais par e-mail, avec un code à usage unique." }));

// Tout le reste exige une session valide.
api.use(["/auth/me", "/auth/logout", "/auth/link-email", "/auth/profile", "/personas", "/uploads", "/assist", "/stories", "/invites"], requireAuth);

const accountOf = (res: Response) => String(res.locals.accountId);

api.get("/auth/me", (_req, res) => {
  const accountId = accountOf(res);
  const account = getAccount(accountId);
  res.json({ account, personas: listProfiles(accountId), isAdmin: isAdmin(account, listAccounts()) });
});

// ---------- Invitations (liens à usage unique, réservés aux administrateurs) ----------

const requireAdmin = (res: Response) => {
  if (!isAdmin(getAccount(accountOf(res)), listAccounts())) throw new GenerationError("Seul l'administrateur peut créer des invitations.", 403);
};
const publicInvite = ({ codeHash: _h, ...i }: Invite) => i;

api.get("/invites", (_req, res) => {
  try {
    requireAdmin(res);
    res.json(listInvites(accountOf(res)).map(publicInvite));
  } catch (e) {
    fail(res, e);
  }
});
api.post("/invites", (req, res) => {
  try {
    requireAdmin(res);
    const r = createInvite(accountOf(res), req.body?.label);
    res.json({ code: r.code, invite: publicInvite(r.invite) });
  } catch (e) {
    fail(res, e);
  }
});
api.delete("/invites/:id", (req, res) => {
  try {
    requireAdmin(res);
    revokeInvite(accountOf(res), String(req.params.id));
    res.json({ ok: true });
  } catch (e) {
    fail(res, e);
  }
});
api.post("/auth/logout", (req, res) => {
  logout(bearer(req));
  res.json({ ok: true });
});
api.patch("/auth/profile", (req, res) => {
  try {
    res.json(updateDisplayName(accountOf(res), req.body?.displayName));
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message });
  }
});
// Rattacher (et vérifier) un e-mail : migration des anciens comptes, ou changement d'adresse.
api.post("/auth/link-email/request", async (req, res) => {
  try {
    res.json(await requestLinkCode(accountOf(res), req.body?.email, ip(req)));
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message });
  }
});
api.post("/auth/link-email/verify", (req, res) => {
  try {
    const r = verifyLinkCode(accountOf(res), req.body?.email, req.body?.code);
    res.json({ ...r, personas: listProfiles(r.account.id) });
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message });
  }
});

// Chaque route /personas/:pid/… vérifie que la persona appartient au compte connecté.
api.param("pid", (req, res, next, pid) => {
  try {
    assertOwner(String(pid), accountOf(res));
    next();
  } catch (e) {
    res.status(404).json({ error: (e as Error).message });
  }
});

// ---------- Aide à la création de persona (✨) ----------

api.post("/assist/persona", async (req, res) => {
  try {
    const b = req.body ?? {};
    const clean = (o: unknown): Record<string, string> =>
      Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, str(v, 2000)]));
    const result = await assistPersona(
      str(b.universeId, 80),
      { fields: clean(b.fields), extra: clean(b.extra) },
      Array.isArray(b.targets) ? b.targets.filter((t: unknown) => typeof t === "string").slice(0, 20) : [],
    );
    res.json(result);
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message || "Erreur" });
  }
});

// ---------- Histoires originales : bibliothèque partagée ----------

const fail = (res: Response, e: unknown) => res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message || "Erreur" });

api.get("/stories", (req, res) => void res.json(listTemplates(accountOf(res), typeof req.query.universeId === "string" ? req.query.universeId : undefined)));
api.post("/stories", (req, res) => {
  try {
    const acc = getAccount(accountOf(res));
    res.json(createTemplate(accountOf(res), acc?.displayName || acc?.username || "Anonyme", req.body ?? {}));
  } catch (e) {
    fail(res, e);
  }
});
api.get("/stories/:sid", (req, res) => {
  try {
    res.json(getTemplate(String(req.params.sid), accountOf(res)));
  } catch (e) {
    fail(res, e);
  }
});
api.patch("/stories/:sid", (req, res) => {
  try {
    res.json(updateTemplate(String(req.params.sid), accountOf(res), req.body ?? {}));
  } catch (e) {
    fail(res, e);
  }
});
api.delete("/stories/:sid", (req, res) => {
  try {
    deleteTemplate(String(req.params.sid), accountOf(res));
    res.json({ ok: true });
  } catch (e) {
    fail(res, e);
  }
});
api.post("/assist/story", async (req, res) => {
  try {
    res.json(await assistStory(str(req.body?.universeId, 80), req.body ?? {}));
  } catch (e) {
    fail(res, e);
  }
});

// ---------- Images ----------

api.post("/uploads", h((req) => ({ url: saveImage(req.body?.data) })));

// ---------- Personas du compte ----------

api.get("/personas", (_req, res) => void res.json(listProfiles(accountOf(res))));
api.post("/personas", (req, res) => {
  try {
    res.json(createProfile(accountOf(res), req.body ?? {}));
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message });
  }
});
api.patch("/personas/:pid", h((req) => updateProfile(String(req.params.pid), req.body ?? {})));
api.delete("/personas/:pid", h((req) => deleteProfile(String(req.params.pid))));

api.get(
  "/universes",
  h(() => universes.map(({ id, name, emoji, tagline, appName, accent, personaFields }) => ({ id, name, emoji, tagline, appName, accent, personaFields }))),
);

// ---------- État d'un univers pour un profil ----------

const U = "/personas/:pid/universes/:uid";
const ids = (req: Request) => ({ pid: String(req.params.pid), uid: String(req.params.uid) });

// ---------- Messages entre joueurs ----------

const knownUniverse = (req: Request) => {
  const { pid, uid: universeId } = ids(req);
  if (!getUniverse(universeId)) throw new GenerationError("Univers inconnu", 404);
  return { pid, universeId };
};
api.get(`${U}/directory`, h((req) => { const { pid, universeId } = knownUniverse(req); return directory(pid, universeId); }));
api.get(`${U}/direct`, h((req) => { const { pid, universeId } = knownUniverse(req); return listThreads(pid, universeId); }));
api.post(`${U}/direct`, h((req) => { const { pid, universeId } = knownUniverse(req); return openThread(pid, universeId, req.body?.personaId); }));
api.get(`${U}/direct/:tid`, h((req) => getThread(ids(req).pid, String(req.params.tid), Number(req.query.since) || 0)));
api.post(`${U}/direct/:tid/messages`, h((req) => sendMessage(ids(req).pid, String(req.params.tid), req.body?.text)));
api.post(`${U}/direct/:tid/read`, h((req) => { markRead(ids(req).pid, String(req.params.tid)); return { ok: true }; }));
api.delete(`${U}/direct/:tid`, h((req) => { hideThread(ids(req).pid, String(req.params.tid)); return { ok: true }; }));
api.delete(`${U}/direct/:tid/messages/:mid`, h((req) => { deleteMessage(ids(req).pid, String(req.params.tid), String(req.params.mid)); return { ok: true }; }));
api.get(`${U}/players/:personaId`, h((req) => playerSheet(knownUniverse(req).universeId, String(req.params.personaId))));
// IA : brouillon, réponses rapides, ellipse
const aiRoute = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    fail(res, e);
  }
};
api.post(`${U}/direct/:tid/suggest`, aiRoute(async (req) => ({ text: await directSuggest(ids(req).pid, knownUniverse(req).universeId, String(req.params.tid), str(req.body?.draft, 2000)) })));
api.post(`${U}/direct/:tid/smart-replies`, aiRoute(async (req) => ({ replies: await directSmartReplies(ids(req).pid, knownUniverse(req).universeId, String(req.params.tid)) })));
api.post(`${U}/direct/:tid/timeskip`, aiRoute(async (req) => {
  const scale = ["hours", "day", "week", "month", "auto"].includes(req.body?.scale) ? req.body.scale : "auto";
  return directTimeskip(ids(req).pid, knownUniverse(req).universeId, String(req.params.tid), scale);
}));

function snapshot(pid: string, universeId: string): StateResponse {
  const ctx = buildCtx(pid, universeId);
  // L'application reçoit l'identité effective (persona du compte + réglages de l'univers).
  return { universe: ctx.universe, characters: ctx.characters, state: { ...ctx.state, persona: ctx.persona }, now: Date.now() };
}

// Les routes qui modifient renvoient l'état complet : l'application se met à jour immédiatement.
const act = (fn: (req: Request, pid: string, universeId: string) => void) =>
  h((req) => {
    const { pid, uid: universeId } = ids(req);
    if (!getUniverse(universeId)) throw new GenerationError("Univers inconnu", 404);
    fn(req, pid, universeId);
    return snapshot(pid, universeId);
  });

api.get(
  U,
  act((_req, pid, u) =>
    mutate(pid, u, (s) => {
      s.lastSeenAt = Date.now();
    }),
  ),
);

api.patch(
  `${U}/settings`,
  act((req, pid, u) =>
    mutate(pid, u, (s) => {
      const persona = req.body.persona as Partial<Persona> | undefined;
      if (persona) {
        // Nom, avatar et description appartiennent à la persona du compte (partagés entre univers).
        if (persona.name !== undefined || persona.avatar !== undefined || persona.bio !== undefined) {
          updateProfile(pid, {
            name: persona.name,
            avatar: persona.avatar !== undefined ? avatarValue(persona.avatar, "🙂") : undefined,
            description: persona.bio,
          });
        }
        // Pseudo, rôle et abonnés sont propres à cet univers.
        s.persona = {
          ...s.persona,
          role: persona.role !== undefined ? str(persona.role, 400) : s.persona.role,
          followers: Math.max(0, Math.round(Number(persona.followers ?? s.persona.followers) || 0)),
          handle: str(persona.handle ?? s.persona.handle, 40).replace(/^@/, "").replace(/\s+/g, "_") || s.persona.handle,
          extra: persona.extra && typeof persona.extra === "object" ? cleanExtra(u, persona.extra, s.persona.extra) : s.persona.extra,
        };
      }
      if (typeof req.body.context === "string") s.context = str(req.body.context, 3000);
      if (typeof req.body.autoplay === "boolean") {
        s.autoplay = req.body.autoplay;
        s.lastAutoAt = Date.now() - 60_000; // première action rapidement après l'activation
      }
    }),
  ),
);

api.post(`${U}/reset`, act((_req, pid, u) => resetUniverse(pid, u)));

// Champs propres à l'univers (maison, baguette…) : seuls les champs déclarés sont acceptés.
function cleanExtra(universeId: string, input: Record<string, unknown>, previous: Record<string, string> = {}): Record<string, string> {
  const out = { ...previous };
  for (const f of getUniverse(universeId)?.personaFields ?? []) {
    const v = input[f.id];
    if (typeof v !== "string") continue;
    const value = v.trim().slice(0, 200);
    if (f.type === "select" && value && !f.options?.includes(value)) continue;
    if (value) out[f.id] = value;
    else delete out[f.id];
  }
  return out;
}

// ---------- Personnages créés ----------

api.post(
  `${U}/characters`,
  act((req, pid, u) => {
    const b = req.body as Partial<Character>;
    const name = str(b.name, 60);
    if (!name || !str(b.personality)) throw new GenerationError("Il faut au moins un nom et une personnalité.", 400);
    const handle =
      str(b.handle || name, 40)
        .toLowerCase()
        .replace(/^@/, "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9_.]+/g, "_") || "perso";
    mutate(pid, u, (s) =>
      s.customCharacters.push({
        id: `custom-${uid()}`,
        name,
        handle,
        avatar: avatarValue(b.avatar, "🙂"),
        color: str(b.color, 20) || "#5b2c83",
        bio: str(b.bio, 300),
        personality: str(b.personality),
        followers: Math.max(0, Math.round(Number(b.followers) || 0)),
        custom: true,
      }),
    );
  }),
);

// Change l'avatar de n'importe quel personnage (photo ou emoji). Vide = avatar d'origine.
api.patch(
  `${U}/characters/:cid/avatar`,
  act((req, pid, u) =>
    mutate(pid, u, (s) => {
      const cid = String(req.params.cid);
      const custom = s.customCharacters.find((c) => c.id === cid);
      const value = req.body.avatar ? avatarValue(req.body.avatar, "") : "";
      if (custom) {
        if (value) custom.avatar = value;
        return;
      }
      s.avatarOverrides ??= {};
      if (value) s.avatarOverrides[cid] = value;
      else delete s.avatarOverrides[cid];
    }),
  ),
);

api.delete(
  `${U}/characters/:cid`,
  act((req, pid, u) =>
    mutate(pid, u, (s) => {
      s.customCharacters = s.customCharacters.filter((c) => c.id !== req.params.cid);
    }),
  ),
);

// ---------- Publications ----------

function findPost(pid: string, u: string, postId: string, fn: (p: Post) => void) {
  mutate(pid, u, (s) => {
    const p = s.posts.find((x) => x.id === postId);
    if (!p) throw new GenerationError("Publication introuvable", 404);
    fn(p);
  });
}

api.post(
  `${U}/posts`,
  act((req, pid, u) => {
    const text = str(req.body.text, 1000);
    const image = avatarValue(req.body.image, "").startsWith("/uploads/") ? str(req.body.image, 200) : undefined;
    if (!text && !image) throw new GenerationError("Publication vide", 400);
    const actingAs = str(req.body.actingAs, 80);
    const post: Post = {
      id: uid(),
      author: actingAs ? { type: "character", characterId: actingAs } : { type: "me" },
      text,
      image,
      createdAt: Date.now(),
      stats: { likes: 0, reposts: 0, views: 0 },
      comments: [],
    };
    mutate(pid, u, (s) => s.posts.unshift(post));
    generateReactions(pid, u, post.id);
  }),
);

api.delete(
  `${U}/posts/:postId`,
  act((req, pid, u) =>
    mutate(pid, u, (s) => {
      s.posts = s.posts.filter((p) => p.id !== req.params.postId);
    }),
  ),
);

api.post(`${U}/posts/:postId/more`, act((req, pid, u) => generateReactions(pid, u, String(req.params.postId))));

api.post(
  `${U}/posts/:postId/comments`,
  act((req, pid, u) => {
    const text = str(req.body.text, 1000);
    if (!text) throw new GenerationError("Commentaire vide", 400);
    addUserComment(pid, u, String(req.params.postId), text, str(req.body.parentId, 80) || undefined);
  }),
);

api.post(
  `${U}/posts/:postId/like`,
  act((req, pid, u) =>
    findPost(pid, u, String(req.params.postId), (p) => {
      p.stats.likes += p.liked ? -1 : 1;
      p.liked = !p.liked;
    }),
  ),
);

api.post(
  `${U}/posts/:postId/repost`,
  act((req, pid, u) =>
    findPost(pid, u, String(req.params.postId), (p) => {
      p.stats.reposts += p.reposted ? -1 : 1;
      p.reposted = !p.reposted;
    }),
  ),
);

api.post(
  `${U}/posts/:postId/comments/:cid/like`,
  act((req, pid, u) =>
    findPost(pid, u, String(req.params.postId), (p) => {
      const c: Comment | undefined = flattenComments(p.comments).find((x) => x.id === req.params.cid);
      if (!c) return;
      c.likes += c.liked ? -1 : 1;
      c.liked = !c.liked;
    }),
  ),
);

api.post(
  `${U}/feed`,
  act((req, pid, u) => generateFeed(pid, u, Number(req.body.count) || 3, str(req.body.characterId, 80) || undefined)),
);

// ---------- Conversations (privées et groupes) ----------

function findConv(pid: string, u: string, convId: string, fn: (c: Conversation) => void) {
  mutate(pid, u, (s) => {
    const c = s.conversations.find((x) => x.id === convId);
    if (!c) throw new GenerationError("Conversation introuvable", 404);
    fn(c);
  });
}

// Crée une conversation (ou retrouve la conversation privée existante avec ce personnage).
api.post(
  `${U}/conversations`,
  h((req) => {
    const { pid, uid: u } = ids(req);
    const ctx = buildCtx(pid, u);
    const participantIds = [...new Set((req.body.participantIds as string[] | undefined) ?? [])].filter((id) =>
      ctx.characters.some((c) => c.id === id),
    );
    if (!participantIds.length) throw new GenerationError("Choisis au moins un personnage.", 400);
    const isGroup = participantIds.length > 1 || req.body.isGroup === true;
    const existing = isGroup ? undefined : ctx.state.conversations.find((c) => !c.isGroup && c.participantIds[0] === participantIds[0]);
    const conversationId =
      existing?.id ??
      mutate(pid, u, (s) => {
        const now = Date.now();
        const names = participantIds.map((id) => shortName(ctx.characters.find((c) => c.id === id)!));
        const conv: Conversation = {
          id: uid(),
          participantIds,
          isGroup,
          title: isGroup ? str(req.body.title, 60) || names.join(", ") : "",
          messages: [],
          summary: "",
          summarizedCount: 0,
          memoryCursor: 0,
          lastReadAt: now,
          updatedAt: now,
        };
        s.conversations.unshift(conv);
        return conv.id;
      });
    return { conversationId, ...snapshot(pid, u) };
  }),
);

api.patch(
  `${U}/conversations/:cid`,
  act((req, pid, u) =>
    findConv(pid, u, String(req.params.cid), (c) => {
      if (!c.isGroup) return;
      if (typeof req.body.title === "string" && req.body.title.trim()) c.title = str(req.body.title, 60);
      if (Array.isArray(req.body.participantIds) && req.body.participantIds.length) {
        c.participantIds = [...new Set(req.body.participantIds as string[])];
      }
    }),
  ),
);

api.delete(
  `${U}/conversations/:cid`,
  act((req, pid, u) =>
    mutate(pid, u, (s) => {
      s.conversations = s.conversations.filter((c) => c.id !== req.params.cid);
    }),
  ),
);

api.post(
  `${U}/conversations/:cid/messages`,
  act((req, pid, u) => {
    const text = str(req.body.text, 2000);
    if (!text) throw new GenerationError("Message vide", 400);
    const convId = String(req.params.cid);
    findConv(pid, u, convId, (c) => {
      const now = Date.now();
      c.messages.push({ id: uid(), from: "me", text, createdAt: now });
      c.updatedAt = now;
      c.turnVersions = undefined;
      c.turnIndex = undefined;
      c.lastReadAt = now;
    });
    generateChat(pid, u, convId, "reply");
  }),
);

api.post(`${U}/conversations/:cid/continue`, act((req, pid, u) => generateChat(pid, u, String(req.params.cid), "continue")));

// Outils façon Character.AI
api.post(`${U}/conversations/:cid/regenerate`, act((req, pid, u) => void regenerateLastTurn(pid, u, String(req.params.cid))));
api.post(`${U}/conversations/:cid/version`, act((req, pid, u) => selectTurnVersion(pid, u, String(req.params.cid), Number(req.body.index) || 0)));
api.post(`${U}/conversations/:cid/rewind`, act((req, pid, u) => rewindFrom(pid, u, String(req.params.cid), str(req.body.messageId, 80))));
api.patch(
  `${U}/conversations/:cid/messages/:mid`,
  act((req, pid, u) => {
    const text = str(req.body.text, 2000);
    if (!text) throw new GenerationError("Message vide", 400);
    editUserMessage(pid, u, String(req.params.cid), String(req.params.mid), text);
  }),
);
api.post(`${U}/conversations/:cid/restart`, (req, res) => {
  const { pid, uid: u } = ids(req);
  try {
    const forgotten = restartConversation(pid, u, String(req.params.cid));
    res.json({ forgotten, ...snapshot(pid, u) });
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message });
  }
});
api.post(
  `${U}/conversations/:cid/timeskip`,
  act((req, pid, u) => {
    const scales = ["hours", "day", "week", "month", "auto"] as const;
    const scale = scales.find((x) => x === req.body.scale) ?? "auto";
    skipTime(pid, u, String(req.params.cid), scale);
  }),
);
api.post(`${U}/conversations/:cid/smart-replies`, async (req, res) => {
  const { pid, uid: u } = ids(req);
  try {
    res.json({ replies: await smartReplies(pid, u, String(req.params.cid)) });
  } catch (e) {
    res.status(e instanceof GenerationError ? e.status : 500).json({ error: (e as Error).message || "Erreur" });
  }
});

api.post(
  `${U}/conversations/:cid/read`,
  act((req, pid, u) =>
    findConv(pid, u, String(req.params.cid), (c) => {
      c.lastReadAt = Math.max(c.lastReadAt, Number(req.body.at) || Date.now());
    }),
  ),
);

// ---------- Génération à la demande ----------

api.post(`${U}/suggest`, async (req, res) => {
  const { pid, uid: u } = ids(req);
  try {
    const kind = req.body.kind === "message" ? "message" : "post";
    const text = await suggest(pid, u, {
      kind,
      actingAs: str(req.body.actingAs, 80) || undefined,
      conversationId: str(req.body.conversationId, 80) || undefined,
      draft: str(req.body.draft, 1000),
    });
    res.json({ text });
  } catch (error) {
    const status = error instanceof GenerationError ? error.status : 500;
    res.status(status).json({ error: (error as Error).message || "Erreur" });
  }
});

// ---------- Parties d'histoires (par persona) ----------

api.post(`${U}/story-runs`, (req, res) => {
  const { pid, uid: u } = ids(req);
  try {
    const runId = startRun(pid, u, accountOf(res), str(req.body.templateId, 80), str(req.body.roleId, 80) || null);
    res.json({ runId, ...snapshot(pid, u) });
  } catch (e) {
    fail(res, e);
  }
});
api.delete(`${U}/story-runs/:rid`, act((req, pid, u) => deleteRun(pid, u, String(req.params.rid))));
api.post(`${U}/story-runs/:rid/entries`, (req, res) => {
  const { pid, uid: u } = ids(req);
  try {
    const text = str(req.body.text, 3000);
    if (!text) throw new GenerationError("Texte vide", 400);
    addPlayerEntry(pid, u, accountOf(res), String(req.params.rid), text, req.body.mode === "narration" ? "narration" : "dialogue");
    res.json(snapshot(pid, u));
  } catch (e) {
    fail(res, e);
  }
});
api.post(`${U}/story-runs/:rid/continue`, (req, res) => {
  const { pid, uid: u } = ids(req);
  storyTurn(pid, u, accountOf(res), String(req.params.rid), "continue");
  res.json(snapshot(pid, u));
});
api.post(`${U}/story-runs/:rid/regenerate`, (req, res) => {
  const { pid, uid: u } = ids(req);
  regenerateStory(pid, u, accountOf(res), String(req.params.rid));
  res.json(snapshot(pid, u));
});
api.post(`${U}/story-runs/:rid/rewind`, act((req, pid, u) => rewindStory(pid, u, String(req.params.rid), str(req.body.entryId, 80))));
api.post(`${U}/story-runs/:rid/suggest`, async (req, res) => {
  const { pid, uid: u } = ids(req);
  try {
    res.json({ text: await suggestStory(pid, u, String(req.params.rid), req.body.mode === "narration" ? "narration" : "dialogue", str(req.body.draft, 2000)) });
  } catch (e) {
    fail(res, e);
  }
});

// ---------- Mémoire ----------

api.delete(
  `${U}/memory/:factId`,
  act((req, pid, u) =>
    mutate(pid, u, (s) => {
      s.memory = s.memory.filter((f) => f.id !== req.params.factId);
    }),
  ),
);

api.post(
  `${U}/clear-error`,
  act((_req, pid, u) =>
    mutate(pid, u, (s) => {
      s.lastError = undefined;
    }),
  ),
);
