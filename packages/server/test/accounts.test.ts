import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { Replica, ROOT } from '@synq/crdt';
import { createSynqServer } from '../src/app';
import { MemoryOpStore } from '../src/store';
import { signToken, verifyToken } from '../src/auth';

let server: ReturnType<typeof createSynqServer>;
let base: string;
const sockets: Socket[] = [];

beforeEach(async () => {
  server = createSynqServer({ store: new MemoryOpStore(), jwtSecret: 'test-secret-test-secret-test-secret', metricsEveryMs: 0 });
  base = `http://localhost:${await server.listen(0)}`;
});
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.disconnect());
  await server.close();
});

async function api(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}
async function signUp(name: string) {
  const r = await api('POST', '/api/auth/register', undefined, { name, email: `${name}@example.com`, password: 'password123' });
  expect(r.status).toBe(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const sock = (token?: string) => {
  const s = connect(base, { transports: ['websocket'], forceNew: true, auth: token ? { token } : undefined });
  sockets.push(s);
  return s;
};
const emit = <T = any>(s: Socket, ev: string, payload: unknown): Promise<T> => new Promise((r) => s.emit(ev, payload, r));
const once = <T = any>(s: Socket, ev: string): Promise<T> => new Promise((r) => s.once(ev, r));
const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));

describe('accounts', () => {
  it('registers, rejects duplicates, logs in, rejects a wrong password, and hashes passwords', async () => {
    const a = await signUp('ann');
    const dup = await api('POST', '/api/auth/register', undefined, { name: 'ann', email: 'ANN@example.com', password: 'password123' });
    expect(dup.status).toBe(409);
    expect((await api('POST', '/api/auth/login', undefined, { email: 'ann@example.com', password: 'nope-nope' })).status).toBe(401);
    const ok = await api('POST', '/api/auth/login', undefined, { email: 'ann@example.com', password: 'password123' });
    expect(ok.status).toBe(200);
    expect((await api('GET', '/api/auth/me', ok.body.token)).body.user.id).toBe(a.id);
    expect((await api('GET', '/api/auth/me')).status).toBe(401);
    expect((await api('POST', '/api/auth/register', undefined, { name: 'x', email: 'bad', password: 'password123' })).status).toBe(400);
    expect((await api('POST', '/api/auth/register', undefined, { name: 'x', email: 'x@example.com', password: 'short' })).status).toBe(400);
  });

  it('tokens: tampered, expired and wrong-secret tokens are refused', () => {
    const t = signToken('s', { id: 'u1', name: 'A' });
    expect(verifyToken('s', t)?.sub).toBe('u1');
    expect(verifyToken('other', t)).toBeNull();
    expect(verifyToken('s', t.slice(0, -2) + 'xx')).toBeNull();
    expect(verifyToken('s', signToken('s', { id: 'u1', name: 'A' }, -10))).toBeNull();
    expect(verifyToken('s', 'garbage')).toBeNull();
  });
});

describe('documents and permissions', () => {
  it('create, list, rename, delete; strangers cannot see a document', async () => {
    const ann = await signUp('ann');
    const bob = await signUp('bob');
    const created = await api('POST', '/api/documents', ann.token, { title: 'Plan' });
    expect(created.status).toBe(201);
    const id = created.body.document.id;
    expect((await api('GET', '/api/documents', ann.token)).body.documents.map((d: any) => d.title)).toEqual(['Plan']);
    expect((await api('GET', '/api/documents', bob.token)).body.documents).toEqual([]);
    expect((await api('GET', `/api/documents/${id}`, bob.token)).status).toBe(404);
    expect((await api('PATCH', `/api/documents/${id}`, ann.token, { title: 'Plan v2' })).body.document.title).toBe('Plan v2');
    expect((await api('DELETE', `/api/documents/${id}`, bob.token)).status).toBe(404);
    expect((await api('DELETE', `/api/documents/${id}`, ann.token)).status).toBe(200);
    expect((await api('GET', `/api/documents/${id}`, ann.token)).status).toBe(404);
  });

  it('share by email and by link; roles; revoke', async () => {
    const ann = await signUp('ann');
    const bob = await signUp('bob');
    const cy = await signUp('cy');
    const id = (await api('POST', '/api/documents', ann.token, { title: 'Shared' })).body.document.id;

    expect((await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'nobody@example.com', role: 'editor' })).status).toBe(404);
    const shared = await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'bob@example.com', role: 'viewer' });
    expect(shared.body.document.members[0].role).toBe('viewer');
    expect((await api('GET', `/api/documents/${id}`, bob.token)).body.document.role).toBe('viewer');
    // viewers cannot manage
    expect((await api('POST', `/api/documents/${id}/members`, bob.token, { email: 'cy@example.com', role: 'editor' })).status).toBe(403);

    // link
    expect((await api('POST', `/api/documents/${id}/join`, cy.token, { token: 'whatever' })).status).toBe(404);
    const link = (await api('PUT', `/api/documents/${id}/link`, ann.token, { role: 'editor' })).body.document.link;
    expect(link.role).toBe('editor');
    expect((await api('GET', `/api/documents/${id}`, bob.token)).body.document.link).toBeNull(); // only the owner sees the link
    const joined = await api('POST', `/api/documents/${id}/join`, cy.token, { token: link.token });
    expect(joined.body.document.role).toBe('editor');
    // turning the link off invalidates it
    await api('PUT', `/api/documents/${id}/link`, ann.token, { role: null });
    const dan = await signUp('dan');
    expect((await api('POST', `/api/documents/${id}/join`, dan.token, { token: link.token })).status).toBe(404);

    await api('DELETE', `/api/documents/${id}/members/${bob.id}`, ann.token);
    expect((await api('GET', `/api/documents/${id}`, bob.token)).status).toBe(404);
  });

  it('account documents are hidden from the public debug endpoints', async () => {
    const ann = await signUp('ann');
    const id = (await api('POST', '/api/documents', ann.token, { title: 'Secret' })).body.document.id;
    expect((await api('GET', `/api/docs/${id}/ops`)).status).toBe(404);
    expect((await api('GET', `/api/docs/${id}/state`)).status).toBe(404);
    expect((await api('GET', '/api/docs')).body.docs.map((d: any) => d.docId)).not.toContain(id);
  });
});

describe('real-time sync with accounts', () => {
  it('only members can join; replica ids are tied to the account; viewers are read-only; editors sync live', async () => {
    const ann = await signUp('ann');
    const bob = await signUp('bob');
    const cy = await signUp('cy');
    const id = (await api('POST', '/api/documents', ann.token, { title: 'Live' })).body.document.id;
    await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'bob@example.com', role: 'editor' });
    await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'cy@example.com', role: 'viewer' });
    const dan = await signUp('dan');

    expect((await emit(sock(), 'join', { docId: id, replicaId: 'anon' })).ok).toBe(false); // not signed in
    expect((await emit(sock(dan.token), 'join', { docId: id, replicaId: `${dan.id}-s0` })).ok).toBe(false); // not a member
    expect((await emit(sock(ann.token), 'join', { docId: id, replicaId: 'someone-else' })).ok).toBe(false); // wrong replica prefix
    const bad = sock('not-a-token');
    expect(await new Promise((r) => bad.once('connect_error', (e) => r(e.message)))).toBe('invalid token');

    const a = sock(ann.token), b = sock(bob.token), c = sock(cy.token);
    const ja = await emit(a, 'join', { docId: id, replicaId: `${ann.id}-s0` });
    const jb = await emit(b, 'join', { docId: id, replicaId: `${bob.id}-s0` });
    const jc = await emit(c, 'join', { docId: id, replicaId: `${cy.id}-s0` });
    expect([ja.role, jb.role, jc.role]).toEqual(['owner', 'editor', 'viewer']);

    const ra = new Replica(`${ann.id}-s0`);
    const op = ra.insertText(ROOT, 0, 'hello');
    const gotB = once(b, 'op');
    const gotC = once(c, 'op');
    expect((await emit(a, 'op', { op })).ok).toBe(true);
    expect((await gotB).op.id).toBe(op.id);
    expect((await gotC).op.id).toBe(op.id); // viewers receive live updates

    const rc = new Replica(`${cy.id}-s0`);
    const denied = await emit(c, 'op', { op: rc.insertText(ROOT, 0, 'nope') });
    expect(denied.ok).toBe(false);
    expect(denied.error).toMatch(/read-only/);
  });

  it('presence lists the real people in the document', async () => {
    const ann = await signUp('ann');
    const bob = await signUp('bob');
    const id = (await api('POST', '/api/documents', ann.token, { title: 'P' })).body.document.id;
    await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'bob@example.com', role: 'editor' });
    const a = sock(ann.token), b = sock(bob.token);
    await emit(a, 'join', { docId: id, replicaId: `${ann.id}-s0` });
    const seen = new Promise<any>((r) => a.on('presence', (p) => p.count === 2 && r(p)));
    await emit(b, 'join', { docId: id, replicaId: `${bob.id}-s0` });
    expect((await seen).people.map((p: any) => p.name).sort()).toEqual(['ann', 'bob']);
  });

  it('removing a member kicks their live connection; deleting a document kicks everyone', async () => {
    const ann = await signUp('ann');
    const bob = await signUp('bob');
    const id = (await api('POST', '/api/documents', ann.token, { title: 'K' })).body.document.id;
    await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'bob@example.com', role: 'editor' });
    const a = sock(ann.token), b = sock(bob.token);
    await emit(a, 'join', { docId: id, replicaId: `${ann.id}-s0` });
    await emit(b, 'join', { docId: id, replicaId: `${bob.id}-s0` });
    const kicked = once(b, 'kicked');
    await api('DELETE', `/api/documents/${id}/members/${bob.id}`, ann.token);
    expect((await kicked).reason).toMatch(/no longer/);
    await tick();
    const r = new Replica(`${bob.id}-s0`);
    expect((await emit(b, 'op', { op: r.insertText(ROOT, 0, 'x') })).ok).toBe(false);
    const kickedA = once(a, 'kicked');
    await api('DELETE', `/api/documents/${id}`, ann.token);
    expect((await kickedA).reason).toMatch(/deleted/);
  });

  it('role changes apply to a connected user immediately', async () => {
    const ann = await signUp('ann');
    const bob = await signUp('bob');
    const id = (await api('POST', '/api/documents', ann.token, { title: 'R' })).body.document.id;
    await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'bob@example.com', role: 'editor' });
    const b = sock(bob.token);
    await emit(b, 'join', { docId: id, replicaId: `${bob.id}-s0` });
    const r = new Replica(`${bob.id}-s0`);
    expect((await emit(b, 'op', { op: r.insertText(ROOT, 0, 'ok') })).ok).toBe(true);
    await api('POST', `/api/documents/${id}/members`, ann.token, { email: 'bob@example.com', role: 'viewer' });
    await tick();
    expect((await emit(b, 'op', { op: r.insertText(ROOT, 0, 'no') })).ok).toBe(false);
  });
});

describe('log compaction', () => {
  it('removes superseded writes and the document state stays identical', async () => {
    const ann = await signUp('ann');
    const id = (await api('POST', '/api/documents', ann.token, { title: 'C' })).body.document.id;
    const a = sock(ann.token);
    await emit(a, 'join', { docId: id, replicaId: `${ann.id}-s0` });
    const r = new Replica(`${ann.id}-s0`);
    const item = r.insertText(ROOT, 0, 'x');
    await emit(a, 'op', { op: item });
    for (let n = 0; n < 30; n++) await emit(a, 'op', { op: r.setText(item.id, `v${n}`) });
    const res = await api('POST', `/api/documents/${id}/compact`, ann.token);
    expect(res.body).toMatchObject({ before: 31, removed: 29, after: 2, stateUnchanged: true });
    const rejoin = await emit(sock(ann.token), 'join', { docId: id, replicaId: `${ann.id}-s1` });
    const fresh = new Replica('fresh');
    rejoin.ops.forEach((s: any) => fresh.apply(s.op));
    // the compaction removed the older text writes but kept the insert; text is still the insert's own text
    expect(fresh.view()).toHaveLength(1);
  });
});
