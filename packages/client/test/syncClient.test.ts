import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROOT } from '@synq/crdt';
import { createSynqServer } from '../../server/src/app';
import { MemoryOpStore } from '../../server/src/store';
import { SyncClient, displayName } from '../src/lib/syncClient';
import { MemoryPersist } from '../src/lib/persist';

let server: ReturnType<typeof createSynqServer>;
let url = '';
const clients: SyncClient[] = [];

beforeEach(async () => {
  server = createSynqServer({ store: new MemoryOpStore() });
  url = `http://localhost:${await server.listen(0)}`;
});
afterEach(async () => {
  clients.splice(0).forEach((c) => c.dispose());
  await server.close();
});

async function make(name: string, store = new MemoryPersist(), docId = 'doc') {
  const c = new SyncClient({ url, docId, replicaId: name, store, reportEveryMs: 100 });
  clients.push(c);
  await c.start();
  return c;
}
async function waitFor(cond: () => boolean, ms = 6000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 25));
  }
}
const same = (a: SyncClient, b: SyncClient) => a.replica.stateHash() === b.replica.stateHash();

describe('SyncClient with the real server', () => {
  it('two online clients see each other\'s edits and converge', async () => {
    const a = await make('alice');
    const b = await make('bob');
    await waitFor(() => a.status === 'online' && b.status === 'online');
    await a.mutate((r) => r.insertText(ROOT, 0, 'hello'));
    await b.mutate((r) => r.insertText(ROOT, 0, 'world'));
    await waitFor(() => a.replica.view().length === 2 && same(a, b) && a.outbox.length === 0 && b.outbox.length === 0);
    expect(a.acked).toBe(1);
    expect(a.rtts.length).toBe(1);
    await waitFor(() => a.presence === 2 && a.peers.includes('bob'));
  });

  it('offline edits queue in the outbox and reconcile after reconnect (FR8, FR9)', async () => {
    const a = await make('alice');
    const b = await make('bob');
    await waitFor(() => a.status === 'online' && b.status === 'online');
    const item = await a.mutate((r) => r.insertText(ROOT, 0, 'shared'));
    await waitFor(() => b.replica.view().length === 1);

    a.setOnline(false);
    await waitFor(() => a.status === 'offline');
    await a.mutate((r) => r.insertText(ROOT, 1, 'a1'));
    await a.mutate((r) => r.insertText(ROOT, 2, 'a2'));
    await a.mutate((r) => r.setText(item.id, 'shared (edited offline)'));
    expect(a.outbox).toHaveLength(3);
    await b.mutate((r) => r.insertText(ROOT, 1, 'b1'));
    await waitFor(() => b.outbox.length === 0);
    expect(same(a, b)).toBe(false);

    a.setOnline(true);
    await waitFor(() => a.status === 'online' && a.outbox.length === 0 && same(a, b), 8000);
    expect(a.replica.view().length).toBe(4);
    expect(a.replica.pendingCount + b.replica.pendingCount).toBe(0);
  });

  it('a reloaded client rebuilds its document and unsent edits from local storage while offline', async () => {
    const store = new MemoryPersist();
    const a = await make('alice', store);
    await waitFor(() => a.status === 'online');
    await a.mutate((r) => r.insertText(ROOT, 0, 'saved'));
    await waitFor(() => a.outbox.length === 0);
    a.setOnline(false);
    await a.mutate((r) => r.insertText(ROOT, 1, 'unsent'));
    const before = a.replica.stateHash();
    a.dispose();

    const reloaded = new SyncClient({ url, docId: 'doc', replicaId: 'alice', store, reportEveryMs: 0 });
    clients.push(reloaded);
    (reloaded as unknown as { wantOnline: boolean }).wantOnline = false; // reopen the page without network
    await reloaded.start();
    expect(reloaded.replica.stateHash()).toBe(before);
    expect(reloaded.outbox).toHaveLength(1);
    reloaded.setOnline(true);
    const b = await make('bob');
    await waitFor(() => reloaded.outbox.length === 0 && same(reloaded, b), 8000);
    expect(b.replica.view().map((n) => n.text)).toEqual(['saved', 'unsent']);
  });

  it('clients report their SHA-256 fingerprint so the server can tell whether they converged', async () => {
    const a = await make('alice');
    const b = await make('bob');
    await waitFor(() => a.status === 'online' && b.status === 'online');
    await a.mutate((r) => r.insertText(ROOT, 0, 'x'));
    await waitFor(() => same(a, b));
    let info: { converged: boolean | null; clients: { hash?: string }[] } = { converged: null, clients: [] };
    for (let i = 0; i < 60 && info.converged !== true; i++) {
      info = await (await fetch(`${url}/api/docs/doc/clients`)).json();
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(info.converged).toBe(true);
    expect(info.clients).toHaveLength(2);
    expect(info.clients[0].hash).toHaveLength(64);
  });

  it('shows what the other user is editing (cursors) and forgets it when they go offline', async () => {
    const a = await make('alice-x1y2');
    const b = await make('bob-x1y2');
    await waitFor(() => a.status === 'online' && b.status === 'online' && a.peers.length === 1);
    const item = await a.mutate((r) => r.insertText(ROOT, 0, 'shared'));
    await waitFor(() => b.replica.view().length === 1);
    a.setCursor(item.id);
    await waitFor(() => b.cursors['alice-x1y2'] === item.id);
    a.setCursor(null);
    await waitFor(() => b.cursors['alice-x1y2'] === null);
    a.setCursor(item.id);
    await waitFor(() => b.cursors['alice-x1y2'] === item.id);
    a.setOnline(false);
    await waitFor(() => !b.peers.includes('alice-x1y2') && b.cursors['alice-x1y2'] === undefined);
    expect(displayName('alice-x1y2')).toBe('alice');
  });
});
