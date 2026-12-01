import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { compactableOps, Replica } from '@synq/crdt';
import {
  hashPassword, newId, newToken, signToken, validateEmail, validateName, validatePassword, validateTitle, verifyPassword, verifyToken,
} from './auth';
import { roleOf, type DocMeta, type DocStore, type Role, type SharedRole, type User, type UserStore } from './accounts';
import type { OpStore } from './store';
import { ValidationError, validateDocId } from './validate';

export interface ApiContext {
  app: Express;
  secret: string;
  users: UserStore;
  docs: DocStore;
  store: OpStore;
  /** Ids of documents that need an account (everything else is the open demo playground). */
  registered: Set<string>;
  /** Called after membership, link or deletion changes so live sockets can be re-checked or removed. */
  accessChanged(docId: string): void;
  docDeleted(docId: string): void;
  onlineCount(docId: string): number;
}

type AuthedRequest = Request & { user?: User };

const publicUser = (u: User) => ({ id: u.id, name: u.name, email: u.email });
const SHARED = new Set(['editor', 'viewer']);
const sharedRole = (x: unknown): SharedRole => {
  if (typeof x !== 'string' || !SHARED.has(x)) throw new ValidationError('role must be editor or viewer');
  return x as SharedRole;
};

export function mountAccountRoutes(ctx: ApiContext) {
  const { app, secret, users, docs, store, registered } = ctx;
  const json = express.json({ limit: '20kb' });
  const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { error: 'too many attempts, try again later' } });

  async function auth(req: AuthedRequest, res: Response, next: NextFunction) {
    const h = req.headers.authorization;
    const payload = h?.startsWith('Bearer ') ? verifyToken(secret, h.slice(7)) : null;
    const user = payload ? await users.byId(payload.sub) : null;
    if (!user) return void res.status(401).json({ error: 'sign in required' });
    req.user = user;
    next();
  }

  /** Loads the document and the caller's role, or answers 404 (no access looks the same as "does not exist"). */
  async function withDoc(req: AuthedRequest, res: Response, need: Role[] | null) {
    const docId = validateDocId(req.params.id);
    const doc = await docs.get(docId);
    const role = doc ? roleOf(doc, req.user!.id) : null;
    if (!doc || !role || (need && !need.includes(role))) {
      res.status(doc && role ? 403 : 404).json({ error: doc && role ? 'you do not have permission to do that' : 'document not found' });
      return null;
    }
    return { doc, role };
  }

  const describeDoc = async (doc: DocMeta, role: Role, full: boolean) => {
    const base = { id: doc.id, title: doc.title, role, createdAt: doc.createdAt, updatedAt: doc.updatedAt, online: ctx.onlineCount(doc.id) };
    if (!full) return base;
    const people = await users.byIds([doc.ownerId, ...doc.members.map((m) => m.userId)]);
    const nameOf = (id: string) => people.find((p) => p.id === id);
    return {
      ...base,
      owner: { id: doc.ownerId, name: nameOf(doc.ownerId)?.name ?? 'unknown', email: nameOf(doc.ownerId)?.email ?? '' },
      members: doc.members.map((m) => ({ userId: m.userId, role: m.role, name: nameOf(m.userId)?.name ?? 'unknown', email: nameOf(m.userId)?.email ?? '' })),
      // Only the owner can see or manage the link
      link: role === 'owner' ? doc.link : null,
    };
  };

  // ── accounts ──
  app.post('/api/auth/register', authLimiter, json, async (req, res) => {
    const name = validateName(req.body?.name);
    const email = validateEmail(req.body?.email);
    const password = validatePassword(req.body?.password);
    const user: User = { id: newId('u'), name, email, passwordHash: await hashPassword(password), createdAt: Date.now() };
    if (!(await users.create(user))) return void res.status(409).json({ error: 'an account with this email already exists' });
    res.status(201).json({ token: signToken(secret, user), user: publicUser(user) });
  });

  app.post('/api/auth/login', authLimiter, json, async (req, res) => {
    const email = validateEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = await users.byEmail(email);
    // Same answer for "no such user" and "wrong password"
    if (!user || !(await verifyPassword(password, user.passwordHash))) return void res.status(401).json({ error: 'wrong email or password' });
    res.json({ token: signToken(secret, user), user: publicUser(user) });
  });

  app.get('/api/auth/me', auth, (req: AuthedRequest, res) => {
    res.json({ user: publicUser(req.user!) });
  });

  // ── documents ──
  app.get('/api/documents', auth, async (req: AuthedRequest, res) => {
    const list = await docs.listForUser(req.user!.id);
    const lastSeq = new Map((await store.listDocs()).map((d) => [d.docId, d.lastSeq]));
    const owners = await users.byIds([...new Set(list.map((d) => d.ownerId))]);
    res.json({
      documents: await Promise.all(
        list.map(async (d) => ({
          ...(await describeDoc(d, roleOf(d, req.user!.id)!, false)),
          ownerName: owners.find((o) => o.id === d.ownerId)?.name ?? 'unknown',
          edits: lastSeq.get(d.id) ?? 0,
          members: d.members.length + 1,
        })),
      ),
    });
  });

  app.post('/api/documents', auth, json, async (req: AuthedRequest, res) => {
    const title = req.body?.title === undefined ? 'Untitled document' : validateTitle(req.body.title);
    if ((await docs.listForUser(req.user!.id)).filter((d) => d.ownerId === req.user!.id).length >= 200) throw new ValidationError('document limit reached');
    const now = Date.now();
    const doc: DocMeta = { id: newId('d') + newId('').slice(0, 6), title, ownerId: req.user!.id, members: [], link: null, createdAt: now, updatedAt: now };
    await docs.create(doc);
    registered.add(doc.id);
    res.status(201).json({ document: await describeDoc(doc, 'owner', true) });
  });

  app.get('/api/documents/:id', auth, async (req: AuthedRequest, res) => {
    const got = await withDoc(req, res, null);
    if (got) res.json({ document: await describeDoc(got.doc, got.role, true) });
  });

  app.patch('/api/documents/:id', auth, json, async (req: AuthedRequest, res) => {
    const got = await withDoc(req, res, ['owner']);
    if (!got) return;
    await docs.update(got.doc.id, { title: validateTitle(req.body?.title), updatedAt: Date.now() });
    res.json({ document: await describeDoc((await docs.get(got.doc.id))!, 'owner', true) });
  });

  app.delete('/api/documents/:id', auth, async (req: AuthedRequest, res) => {
    const got = await withDoc(req, res, ['owner']);
    if (!got) return;
    await docs.delete(got.doc.id);
    await store.deleteDoc(got.doc.id);
    registered.delete(got.doc.id);
    ctx.docDeleted(got.doc.id);
    res.json({ ok: true });
  });

  // Share with a registered user by email
  app.post('/api/documents/:id/members', auth, json, async (req: AuthedRequest, res) => {
    const got = await withDoc(req, res, ['owner']);
    if (!got) return;
    const target = await users.byEmail(validateEmail(req.body?.email));
    if (!target) return void res.status(404).json({ error: 'nobody has registered with that email yet' });
    if (target.id === got.doc.ownerId) throw new ValidationError('that person already owns this document');
    const role = sharedRole(req.body?.role);
    const members = got.doc.members.filter((m) => m.userId !== target.id).concat({ userId: target.id, role });
    if (members.length > 50) throw new ValidationError('a document can have at most 50 members');
    await docs.update(got.doc.id, { members, updatedAt: Date.now() });
    ctx.accessChanged(got.doc.id);
    res.json({ document: await describeDoc((await docs.get(got.doc.id))!, 'owner', true) });
  });

  app.delete('/api/documents/:id/members/:userId', auth, async (req: AuthedRequest, res) => {
    const got = await withDoc(req, res, ['owner']);
    if (!got) return;
    await docs.update(got.doc.id, { members: got.doc.members.filter((m) => m.userId !== req.params.userId) });
    ctx.accessChanged(got.doc.id);
    res.json({ document: await describeDoc((await docs.get(got.doc.id))!, 'owner', true) });
  });

  // Share link: owner turns it on/off, picks the role, can regenerate (which kills the old link)
  app.put('/api/documents/:id/link', auth, json, async (req: AuthedRequest, res) => {
    const got = await withDoc(req, res, ['owner']);
    if (!got) return;
    const b = req.body ?? {};
    let link: DocMeta['link'];
    if (b.role === null) link = null;
    else {
      const role = sharedRole(b.role);
      link = { token: b.regenerate || !got.doc.link ? newToken() : got.doc.link.token, role };
    }
    await docs.update(got.doc.id, { link });
    res.json({ document: await describeDoc((await docs.get(got.doc.id))!, 'owner', true) });
  });

  // Open a share link: the signed-in user becomes a member with the link's role
  app.post('/api/documents/:id/join', auth, json, async (req: AuthedRequest, res) => {
    const docId = validateDocId(req.params.id);
    const doc = await docs.get(docId);
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!doc || !doc.link || doc.link.token !== token) return void res.status(404).json({ error: 'this link is invalid or has been turned off' });
    const existing = roleOf(doc, req.user!.id);
    if (!existing) {
      await docs.update(doc.id, { members: [...doc.members, { userId: req.user!.id, role: doc.link.role }] });
      ctx.accessChanged(doc.id);
    }
    res.json({ document: await describeDoc((await docs.get(doc.id))!, roleOf((await docs.get(doc.id))!, req.user!.id)!, false) });
  });

  // Log compaction: removes operations that can no longer change the document (superseded text/cell writes, cancelled deletes)
  app.post('/api/documents/:id/compact', auth, async (req: AuthedRequest, res) => {
    const got = await withDoc(req, res, ['owner']);
    if (!got) return;
    const stored = await store.loadSince(got.doc.id, 0);
    const before = new Replica('check');
    for (const s of stored) before.apply(s.op);
    const drop = compactableOps(stored.map((s) => s.op));
    const removed = await store.deleteOps(got.doc.id, drop);
    const after = new Replica('check2');
    for (const s of await store.loadSince(got.doc.id, 0)) after.apply(s.op);
    const same = before.stateHash() === after.stateHash();
    res.json({ before: stored.length, removed, after: stored.length - removed, stateUnchanged: same });
  });

  // JSON errors for bad input
  app.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof ValidationError) return void res.status(400).json({ error: err.message });
    if ((err as { type?: string })?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'invalid JSON' });
    if ((err as { type?: string })?.type === 'entity.too.large') return void res.status(413).json({ error: 'request too large' });
    next(err);
  });
}
