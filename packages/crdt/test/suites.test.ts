import { describe, expect, it } from 'vitest';
import { Replica, ROOT, childrenSeq, compareIds, parseId, type Op } from '../src';
import { shuffle, rng, syncAll } from './helpers';

/**
 * The eight consistency suites of the project report (npm run test:consistency).
 * Each suite proves one property that strong eventual consistency depends on.
 */

describe('Suite 1: Lamport timestamps', () => {
  it('ticks monotonically for local operations', () => {
    const a = new Replica('alice');
    const ids = [a.insertText(ROOT, 0, 'x'), a.insertText(ROOT, 1, 'y'), a.insertText(ROOT, 2, 'z')].map((o) => parseId(o.id).counter);
    expect(ids).toEqual([1, 2, 3]);
  });
  it('observes remote clocks: the next local operation is causally after anything seen', () => {
    const a = new Replica('alice');
    const b = new Replica('bob');
    for (let i = 0; i < 20; i++) a.insertText(ROOT, i, 'n');
    b.applyAll(a.log);
    const next = b.insertText(ROOT, 0, 'after');
    expect(parseId(next.id).counter).toBe(21);
    expect(compareIds(next.id, a.log[19].id)).toBeGreaterThan(0);
  });
});

describe('Suite 2: RGA sequence convergence', () => {
  it('concurrent inserts at the same anchor give one identical order on every replica', () => {
    const a = new Replica('alice');
    const b = new Replica('bob');
    b.apply(a.insertText(ROOT, 0, 'anchor'));
    a.insertText(ROOT, 1, 'from-alice');
    b.insertText(ROOT, 1, 'from-bob');
    syncAll([a, b]);
    expect(a.view().map((n) => n.text)).toEqual(b.view().map((n) => n.text));
    expect(a.view()).toHaveLength(3);
  });
});

describe('Suite 3: Tombstone preservation', () => {
  it('a child added under a parent that was deleted concurrently still attaches safely', () => {
    const a = new Replica('alice');
    const b = new Replica('bob');
    const parent = a.insertText(ROOT, 0, 'parent');
    b.apply(parent);
    a.remove(parent.id);
    b.insertText(childrenSeq(parent.id), 0, 'child');
    syncAll([a, b]);
    expect(a.view()).toHaveLength(0);
    expect(a.fullView()[0].children[0].text).toBe('child');
    expect(a.stateHash()).toBe(b.stateHash());
  });
});

describe('Suite 4: LWW table cells', () => {
  it('a higher Lamport counter overwrites a lower one on every replica, in any order', () => {
    const a = new Replica('alice');
    const g = a.insertGrid(ROOT, 0).id;
    const r = a.addRow(g, 0).id;
    const c = a.addCol(g, 0).id;
    const low = a.setCell(g, r, c, 'old');
    const high = a.setCell(g, r, c, 'new');
    const x = new Replica('x');
    const y = new Replica('y');
    x.applyAll([...a.log].filter((o) => o !== low && o !== high).concat([low, high]));
    y.applyAll([...a.log].filter((o) => o !== low && o !== high).concat([high, low]));
    expect(x.view()[0].grid!.rows[0].cells[0]).toBe('new');
    expect(y.view()[0].grid!.rows[0].cells[0]).toBe('new');
  });
});

describe('Suite 5: Pending operation buffer', () => {
  it('out-of-order child operations wait in memory and drain automatically when the parent arrives', () => {
    const a = new Replica('alice');
    const parent = a.insertText(ROOT, 0, 'parent');
    const child = a.insertText(childrenSeq(parent.id), 0, 'child');
    const grandchild = a.insertText(childrenSeq(child.id), 0, 'grandchild');
    const b = new Replica('bob');
    expect(b.apply(grandchild)).toBe('pending');
    expect(b.apply(child)).toBe('pending');
    expect(b.pendingCount).toBe(2);
    expect(b.apply(parent)).toBe('applied');
    expect(b.pendingCount).toBe(0);
    expect(b.stateHash()).toBe(a.stateHash());
  });
});

describe('Suite 6: LWW deterministic tie-breaker', () => {
  it('equal Lamport counters (10@alice vs 10@bob) resolve by replica ID order on every replica', () => {
    const alice = new Replica('alice');
    const bob = new Replica('bob');
    const g = alice.insertGrid(ROOT, 0).id;
    const r = alice.addRow(g, 0).id;
    const c = alice.addCol(g, 0).id;
    for (let i = 0; i < 6; i++) alice.insertText(ROOT, 0, 'pad'); // advance the clock
    bob.applyAll(alice.log);
    const a = alice.setCell(g, r, c, 'alice-value');
    const b = bob.setCell(g, r, c, 'bob-value');
    expect(parseId(a.id).counter).toBe(parseId(b.id).counter);
    alice.apply(b);
    bob.apply(a);
    const cell = (r: Replica) => r.view().find((n) => n.kind === 'grid')!.grid!.rows[0].cells[0];
    expect(cell(alice)).toBe('bob-value'); // 'bob' > 'alice'
    expect(cell(bob)).toBe('bob-value');
  });
});

describe('Suite 7: Idempotency and duplicate suppression', () => {
  it('re-delivered packets are discarded without changing state or hash', () => {
    const a = new Replica('alice');
    const b = new Replica('bob');
    const ops: Op[] = [a.insertText(ROOT, 0, 'x'), a.insertText(ROOT, 1, 'y'), a.setText(a.log[0].id, 'x2')];
    b.applyAll(ops);
    const before = b.stateHash();
    for (const op of ops) expect(b.apply(op)).toBe('duplicate');
    expect(b.stateHash()).toBe(before);
    expect(b.log).toHaveLength(3);
  });
});

describe('Suite 8: Strong eventual consistency (commutativity)', () => {
  it('delivery order (1,2,3) and (1,3,2) produce identical SHA-256 state hashes', () => {
    const a = new Replica('alice');
    const o1 = a.insertText(ROOT, 0, 'one');
    const o2 = a.insertText(ROOT, 1, 'two');
    const o3 = a.setText(o1.id, 'one!');
    const x = new Replica('x');
    const y = new Replica('y');
    [o1, o2, o3].forEach((o) => x.apply(o));
    [o1, o3, o2].forEach((o) => y.apply(o));
    expect(x.stateHash()).toBe(y.stateHash());
    expect(x.stateHash()).toBe(a.stateHash());
  });
  it('every permutation of a mixed set of operations converges to the same hash', () => {
    const a = new Replica('alice');
    const g = a.insertGrid(ROOT, 0);
    const r = a.addRow(g.id, 0);
    const c = a.addCol(g.id, 0);
    const ops = [g, r, c, a.setCell(g.id, r.id, c.id, 'v'), a.insertText(ROOT, 1, 't'), a.remove(r.id)];
    const hashes = new Set<string>();
    const rnd = rng(11);
    for (let i = 0; i < 50; i++) {
      const z = new Replica('z' + i);
      shuffle(ops, rnd).forEach((o) => z.apply(o));
      expect(z.pendingCount).toBe(0);
      hashes.add(z.stateHash());
    }
    expect(hashes.size).toBe(1);
  });
});
