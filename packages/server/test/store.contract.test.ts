import { describe, expect, it } from 'vitest';
import { Replica, ROOT } from '@synq/crdt';
import { MongoOpStore } from '../src/mongoStore';
import { MemoryOpStore, type OpStore } from '../src/store';

/**
 * The same contract is run against every OpStore.
 * The MongoDB run is skipped unless TEST_MONGODB_URI is set, e.g.
 *   TEST_MONGODB_URI="mongodb://localhost:27017" npm test --workspace @synq/server
 */
function contract(name: string, make: () => Promise<OpStore>, skip = false) {
  (skip ? describe.skip : describe)(`OpStore contract: ${name}`, () => {
    it('appends ops with increasing seq and replays them in order', async () => {
      const store = await make();
      const docId = 'c' + Math.random().toString(36).slice(2, 10);
      const r = new Replica('alice');
      const ops = [r.insertText(ROOT, 0, 'a'), r.insertText(ROOT, 1, 'b'), r.insertText(ROOT, 2, 'c')];
      const seqs: number[] = [];
      for (const op of ops) seqs.push((await store.append(docId, op)).seq);
      expect(seqs[0]).toBeLessThan(seqs[1]);
      expect(seqs[1]).toBeLessThan(seqs[2]);
      expect((await store.loadSince(docId, 0)).map((s) => s.op)).toEqual(ops);
      expect((await store.loadSince(docId, seqs[0])).map((s) => s.op)).toEqual([ops[1], ops[2]]);
      await store.close();
    });

    it('storing the same op twice is idempotent', async () => {
      const store = await make();
      const docId = 'd' + Math.random().toString(36).slice(2, 10);
      const op = new Replica('alice').insertText(ROOT, 0, 'x');
      const first = await store.append(docId, op);
      const second = await store.append(docId, op);
      expect(first.duplicate).toBe(false);
      expect(second).toEqual({ seq: first.seq, duplicate: true });
      expect(await store.loadSince(docId, 0)).toHaveLength(1);
      await store.close();
    });

    it('keeps documents separate', async () => {
      const store = await make();
      const id1 = 'p' + Math.random().toString(36).slice(2, 10);
      const id2 = 'q' + Math.random().toString(36).slice(2, 10);
      await store.append(id1, new Replica('alice').insertText(ROOT, 0, 'x'));
      expect(await store.loadSince(id2, 0)).toHaveLength(0);
      await store.close();
    });
  });
}

contract('MemoryOpStore', async () => new MemoryOpStore());
const mongoUri = process.env.TEST_MONGODB_URI;
contract('MongoOpStore', async () => MongoOpStore.connect(mongoUri!, 'synq_test'), !mongoUri);
