import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Replica, ROOT } from '@synq/crdt';
import { IndexedDbPersist, MemoryPersist, type PersistStore } from '../src/lib/persist';

for (const [name, make] of [['MemoryPersist', () => new MemoryPersist()], ['IndexedDbPersist (fake-indexeddb)', () => new IndexedDbPersist('t' + Math.random())]] as [string, () => PersistStore][]) {
  describe(name, () => {
    it('stores operations, the outbox (in Lamport order) and the last server sequence per key', async () => {
      const s = make();
      const r = new Replica('alice');
      const ops = [r.insertText(ROOT, 0, 'a'), r.insertText(ROOT, 1, 'b'), r.insertText(ROOT, 2, 'c')];
      for (const op of ops) await s.saveOp('doc1', op);
      await s.addOutbox('doc1', ops[2]);
      await s.addOutbox('doc1', ops[1]);
      await s.setLastSeq('doc1', 5);
      await s.saveOp('other', ops[0]);
      expect((await s.loadOps('doc1')).map((o) => o.id).sort()).toEqual(ops.map((o) => o.id).sort());
      expect((await s.loadOutbox('doc1')).map((o) => o.id)).toEqual([ops[1].id, ops[2].id]);
      expect(await s.getLastSeq('doc1')).toBe(5);
      expect(await s.getLastSeq('nothing')).toBe(0);
      expect(await s.loadOps('other')).toHaveLength(1);
      await s.removeOutbox('doc1', ops[1].id);
      expect((await s.loadOutbox('doc1')).map((o) => o.id)).toEqual([ops[2].id]);
      await s.clear('doc1');
      expect(await s.loadOps('doc1')).toHaveLength(0);
      expect(await s.loadOutbox('doc1')).toHaveLength(0);
      expect(await s.loadOps('other')).toHaveLength(1);
    });
  });
}

describe('IndexedDbPersist database name', () => {
  it('uses synq_offline_db with ops, outbox and meta stores by default', async () => {
    const s = new IndexedDbPersist();
    await s.saveOp('k', new Replica('a').insertText(ROOT, 0, 'x'));
    const dbs = await indexedDB.databases();
    expect(dbs.map((d) => d.name)).toContain('synq_offline_db');
    const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open('synq_offline_db'); r.onsuccess = () => res(r.result); });
    expect([...db.objectStoreNames].sort()).toEqual(['meta', 'ops', 'outbox']);
    db.close();
  });
});
