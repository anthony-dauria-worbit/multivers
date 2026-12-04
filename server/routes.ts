import { Router, type Request, type Response } from "express";
import { getUniverse, universes } from "../shared/universes";
import type { Character, Comment, Conversation, Persona, Post, StateResponse } from "../shared/types";
import { buildCtx, flattenComments } from "./context";
import { GenerationError } from "./errors";
import { suggest } from "./autopilot";
import { addUserComment, generateChat, generateFeed, generateReactions } from "./simulation";
import { saveImage } from "./uploads";
import { bearer, changePassword, getAccount, inviteRequired, login, logout, requireAuth, signup } from "./auth";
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

api.get("/auth/config", h(() => ({ inviteRequired: inviteRequired() })));
api.post("/auth/signup", h((req) => {
  const r = signup(req.body ?? {}, ip(req));
  // Premier compte : il récupère les personas créées avant l'arrivée des comptes.
  const claimed = r.isFirst ? claimOrphans(r.account.id) : 0;
  return { token: r.token, account: r.account, personas: listProfiles(r.account.id), claimed };
}));
api.post("/auth/login", h((req) => {
  const r = login(req.body ?? {}, ip(req));
  return { token: r.token, account: r.account, personas: listProfiles(r.account.id) };
}));

// Tout le reste exige une session valide.
api.use(["/auth/me", "/auth/logout", "/auth/password", "/personas", "/uploads"], requireAuth);

const accountOf = (res: Response) => String(res.locals.accountId);

api.get("/auth/me", (_req, res) => {
  const accountId = accountOf(res);
  res.json({ account: getAccount(accountId), personas: listProfiles(accountId) });
});
api.post("/auth/logout", (req, res) => {
  logout(bearer(req));
  res.json({ ok: true });
});
api.post("/auth/password", (req, res) => {
  try {
    changePassword(accountOf(res), req.body?.current, req.body?.next);
    res.json({ ok: true });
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
  h(() => universes.map(({ id, name, emoji, tagline, appName, accent }) => ({ id, name, emoji, tagline, appName, accent }))),
);

// ---------- État d'un univers pour un profil ----------

const U = "/personas/:pid/universes/:uid";
const ids = (req: Request) => ({ pid: String(req.params.pid), uid: String(req.params.uid) });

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
        const names = participantIds.map((id) => ctx.characters.find((c) => c.id === id)!.name.split(" ")[0]);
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
      c.lastReadAt = now;
    });
    generateChat(pid, u, convId, "reply");
  }),
);

api.post(`${U}/conversations/:cid/continue`, act((req, pid, u) => generateChat(pid, u, String(req.params.cid), "continue")));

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
