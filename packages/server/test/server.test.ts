import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { Replica, ROOT, type Op } from '@synq/crdt';
import { createSynqServer } from '../src/app';
import { MemoryOpStore } from '../src/store';

let server: ReturnType<typeof createSynqServer>;
let port: number;
const sockets: Socket[] = [];

beforeEach(async () => {
  server = createSynqServer({ store: new MemoryOpStore() });
  port = await server.listen(0);
});
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.disconnect());
  await server.close();
});

function client(): Socket {
  const s = connect(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return s;
}
const emit = <T = any>(s: Socket, ev: string, payload: unknown): Promise<T> =>
  new Promise((resolve) => s.emit(ev, payload, resolve));
const once = <T = any>(s: Socket, ev: string): Promise<T> => new Promise((resolve) => s.once(ev, resolve));
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

async function join(s: Socket, docId: string, replicaId: string, lastSeq?: number) {
  return emit(s, 'join', { docId, replicaId, lastSeq });
}

describe('http', () => {
  it('health check', async () => {
    const res = await fetch(`http://localhost:${port}/health`);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('join / op / broadcast', () => {
  it('broadcasts an op to the other client but not back to the sender', async () => {
    const a = client();
    const b = client();
    await join(a, 'doc1', 'alice');
    await join(b, 'doc1', 'bob');

    const gotB = once(b, 'op');
    let echoed = false;
    a.on('op', () => (echoed = true));

    const alice = new Replica('alice');
    const op = alice.insertText(ROOT, 0, 'hello');
    const ack = await emit(a, 'op', { op });
    expect(ack).toMatchObject({ ok: true, seq: 1, duplicate: false });

    const received = await gotB;
    expect(received.op).toEqual(op);
    expect(received.seq).toBe(1);
    await tick();
    expect(echoed).toBe(false);
  });

  it('does not leak ops across documents', async () => {
    const a = client();
    const b = client();
    await join(a, 'docA', 'alice');
    await join(b, 'docB', 'bob');
    let leaked = false;
    b.on('op', () => (leaked = true));
    await emit(a, 'op', { op: new Replica('alice').insertText(ROOT, 0, 'secret') });
    await tick();
    expect(leaked).toBe(false);
  });

  it('a late joiner replays the full history, and lastSeq returns only what is new', async () => {
    const a = client();
    await join(a, 'doc2', 'alice');
    const alice = new Replica('alice');
    const ops: Op[] = [alice.insertText(ROOT, 0, 'one'), alice.insertText(ROOT, 1, 'two'), alice.insertText(ROOT, 2, 'three')];
    for (const op of ops) await emit(a, 'op', { op });

    const late = client();
    const full = await join(late, 'doc2', 'carol');
    expect(full.ok).toBe(true);
    expect(full.ops.map((s: any) => s.op)).toEqual(ops);
    expect(full.seq).toBe(3);

    const reconnect = client();
    const delta = await join(reconnect, 'doc2', 'carol', 2);
    expect(delta.ops.map((s: any) => s.op)).toEqual([ops[2]]);
  });

  it('duplicate ops are acknowledged but not re-broadcast', async () => {
    const a = client();
    const b = client();
    await join(a, 'doc3', 'alice');
    await join(b, 'doc3', 'bob');
    let count = 0;
    b.on('op', () => count++);
    const op = new Replica('alice').insertText(ROOT, 0, 'x');
    const r1 = await emit(a, 'op', { op });
    const r2 = await emit(a, 'op', { op });
    await tick();
    expect(r1.duplicate).toBe(false);
    expect(r2).toMatchObject({ ok: true, duplicate: true, seq: r1.seq });
    expect(count).toBe(1);
  });

  it('reports presence counts', async () => {
    const a = client();
    await join(a, 'doc4', 'alice');
    const p = once(a, 'presence');
    const b = client();
    await join(b, 'doc4', 'bob');
    expect((await p).count).toBe(2);
  });
});

describe('validation and security', () => {
  it('rejects ops before join', async () => {
    const a = client();
    const res = await emit(a, 'op', { op: new Replica('alice').insertText(ROOT, 0, 'x') });
    expect(res.ok).toBe(false);
  });

  it('rejects malformed ops and ops spoofing another replica', async () => {
    const a = client();
    await join(a, 'doc5', 'alice');
    expect((await emit(a, 'op', { op: { t: 'ins', id: 'nope' } })).ok).toBe(false);
    expect((await emit(a, 'op', { op: { t: 'hack', id: '1@alice' } })).ok).toBe(false);
    expect((await emit(a, 'op', { op: null })).ok).toBe(false);
    const spoof = new Replica('mallory').insertText(ROOT, 0, 'x');
    const res = await emit(a, 'op', { op: spoof });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/replicaId/);
  });

  it('rejects invalid doc and replica ids', async () => {
    const a = client();
    expect((await join(a, 'bad/doc', 'alice')).ok).toBe(false);
    expect((await join(a, 'ok', 'bad@id')).ok).toBe(false);
  });

  it('rate limits a flooding client', async () => {
    const limited = createSynqServer({ store: new MemoryOpStore(), maxOpsPerSecond: 5 });
    const p = await limited.listen(0);
    const s = connect(`http://localhost:${p}`, { transports: ['websocket'], forceNew: true });
    await emit(s, 'join', { docId: 'flood', replicaId: 'alice' });
    const alice = new Replica('alice');
    const results = [];
    for (let i = 0; i < 10; i++) results.push(await emit(s, 'op', { op: alice.insertText(ROOT, i, 'x') }));
    expect(results.filter((r) => r.ok)).toHaveLength(5);
    s.disconnect();
    await limited.close();
  });
});

describe('end to end with the CRDT engine', () => {
  it('two replicas editing concurrently through the server converge, and a late joiner matches', async () => {
    const sa = client();
    const sb = client();
    const alice = new Replica('alice');
    const bob = new Replica('bob');
    sa.on('op', ({ op }) => alice.apply(op));
    sb.on('op', ({ op }) => bob.apply(op));
    await join(sa, 'e2e', 'alice');
    await join(sb, 'e2e', 'bob');

    const send = (s: Socket, op: Op) => emit(s, 'op', { op });

    const first = alice.insertText(ROOT, 0, 'shared');
    await send(sa, first);
    await tick();

    // concurrent edits: both insert after the same item, both edit the grid
    const g = alice.insertGrid(ROOT, 1);
    const ops: Promise<unknown>[] = [send(sa, g)];
    await tick();
    const ra = alice.addRow(g.id, 0);
    const ca = alice.addCol(g.id, 0);
    const bobText = bob.insertText(ROOT, 1, 'from-bob');
    const aliceText = alice.insertText(ROOT, 1, 'from-alice');
    ops.push(send(sa, ra), send(sa, ca), send(sb, bobText), send(sa, aliceText));
    await Promise.all(ops);
    await tick(150);

    const cell = alice.setCell(g.id, ra.id, ca.id, 'A1');
    await send(sa, cell);
    await tick(100);

    expect(alice.pendingCount).toBe(0);
    expect(bob.pendingCount).toBe(0);
    expect(bob.debugState()).toBe(alice.debugState());

    // late joiner replays history from the server
    const sc = client();
    const carol = new Replica('carol');
    const hist = await join(sc, 'e2e', 'carol');
    for (const s of hist.ops) carol.apply(s.op);
    expect(carol.debugState()).toBe(alice.debugState());

    // server-side rebuild agrees too
    const state = await (await fetch(`http://localhost:${port}/api/docs/e2e/state`)).json();
    expect(state.opCount).toBe(alice.log.length);
    expect(JSON.stringify(state.view)).toBe(JSON.stringify(alice.view()));
  });
});

describe('observability: stats, events, clients, docs', () => {
  it('counts accepted, duplicate and rejected operations and lists them as events', async () => {
    const a = client();
    await join(a, 'obs', 'alice');
    const op = new Replica('alice').insertText(ROOT, 0, 'x');
    await emit(a, 'op', { op });
    await emit(a, 'op', { op });
    await emit(a, 'op', { op: { t: 'hack', id: '1@alice' } });
    const stats = await (await fetch(`http://localhost:${port}/api/stats`)).json();
    expect(stats).toMatchObject({ opsAccepted: 1, opsDuplicate: 1, opsRejected: 1, joins: 1, connectedClients: 1 });
    expect(stats.rejectReasons['invalid operation']).toBe(1);
    const { events } = await (await fetch(`http://localhost:${port}/api/events`)).json();
    expect(events.map((e: any) => e.kind)).toEqual(['connect', 'join', 'op', 'duplicate', 'reject']);
    const { events: later } = await (await fetch(`http://localhost:${port}/api/events?after=${events[3].id}`)).json();
    expect(later).toHaveLength(1);
  });

  it('lists documents and tracks client reports for the convergence dashboard', async () => {
    const a = client();
    const b = client();
    await join(a, 'dash', 'alice');
    await join(b, 'dash', 'bob');
    await emit(a, 'op', { op: new Replica('alice').insertText(ROOT, 0, 'x') });
    a.emit('report', { hash: 'abc', opCount: 1, pending: 0, rttMs: 3 });
    b.emit('report', { hash: 'abc', opCount: 1, pending: 0, rttMs: 4 });
    await tick(100);
    const docs = await (await fetch(`http://localhost:${port}/api/docs`)).json();
    expect(docs.docs).toEqual([{ docId: 'dash', lastSeq: 1, clients: 2 }]);
    let info = await (await fetch(`http://localhost:${port}/api/docs/dash/clients`)).json();
    expect(info.converged).toBe(true);
    expect(info.clients).toHaveLength(2);
    b.emit('report', { hash: 'zzz', opCount: 0, pending: 1, rttMs: null });
    await tick(100);
    info = await (await fetch(`http://localhost:${port}/api/docs/dash/clients`)).json();
    expect(info.converged).toBe(false);
    b.disconnect();
    await tick(100);
    info = await (await fetch(`http://localhost:${port}/api/docs/dash/clients`)).json();
    expect(info.clients).toHaveLength(1);
  });
});

describe('peer presence and cursors', () => {
  it('sends the roster of names with the presence count', async () => {
    const a = client();
    await join(a, 'room', 'alice');
    const p = once(a, 'presence');
    const b = client();
    await join(b, 'room', 'bob');
    const res = await p;
    expect(res.count).toBe(2);
    expect(res.peers.sort()).toEqual(['alice', 'bob']);
  });

  it('relays cursor positions to the others only, and ignores malformed ones', async () => {
    const a = client();
    const b = client();
    await join(a, 'cur', 'alice');
    await join(b, 'cur', 'bob');
    let echoed = false;
    a.on('cursor', () => (echoed = true));
    const got = once(b, 'cursor');
    a.emit('cursor', { itemId: '3@alice' });
    expect(await got).toEqual({ replicaId: 'alice', itemId: '3@alice' });
    const none = once(b, 'cursor');
    a.emit('cursor', { itemId: null });
    expect(await none).toEqual({ replicaId: 'alice', itemId: null });
    let bad = false;
    b.on('cursor', (m: any) => { if (m.itemId === '<script>') bad = true; });
    a.emit('cursor', { itemId: '<script>' });
    await tick(120);
    expect(bad).toBe(false);
    expect(echoed).toBe(false);
  });
});
