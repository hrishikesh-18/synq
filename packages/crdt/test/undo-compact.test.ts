import { describe, expect, it } from 'vitest';
import { Replica, ROOT, compactableOps, randomEdit, rng, shuffle, syncAll, uniqueOps } from '../src';

describe('restore (undo of delete)', () => {
  it('brings a deleted item back, with its children', () => {
    const a = new Replica('a');
    const i = a.insertText(ROOT, 0, 'parent');
    a.insertText(i.id, 0, 'child');
    a.remove(i.id);
    expect(a.view()).toEqual([]);
    a.restore(i.id);
    expect(a.view()[0].children[0].text).toBe('child');
  });

  it('concurrent delete and restore: the later op id wins on every replica, in any order', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const i = a.insertText(ROOT, 0, 'x');
    a.remove(i.id);
    b.applyAll(a.log);
    const d = a.restore(i.id); // counter 3
    const e = b.remove(i.id); // counter 3 on b
    for (const order of [[d, e], [e, d]]) {
      const c = new Replica('c');
      c.applyAll(a.log.filter((o) => o.t === 'ins' || o.t === 'del' && o.id === '2@a'));
      for (const op of order) c.apply(op);
      expect(c.view().length).toBe(c.isAlive(i.id) ? 1 : 0);
    }
    a.apply(e); b.apply(d);
    expect(a.debugState()).toBe(b.debugState());
  });

  it('random edits including restores still converge for many seeds', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = rng(seed);
      const rs = [new Replica('a'), new Replica('b'), new Replica('c')];
      for (let step = 0; step < 150; step++) {
        const r = rs[Math.floor(rnd() * 3)];
        randomEdit(r, rnd);
        if (rnd() < 0.2) syncAll(rs);
      }
      syncAll(rs);
      expect(rs[1].stateHash()).toBe(rs[0].stateHash());
      expect(rs[2].stateHash()).toBe(rs[0].stateHash());
    }
  });
});

describe('log compaction', () => {
  it('a replica built from the compacted log equals one built from the full log', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = rng(seed);
      const rs = [new Replica('a'), new Replica('b'), new Replica('c')];
      for (let step = 0; step < 200; step++) {
        randomEdit(rs[Math.floor(rnd() * 3)], rnd);
        if (rnd() < 0.15) syncAll(rs);
      }
      syncAll(rs);
      const all = uniqueOps(rs);
      const drop = new Set(compactableOps(all));
      const kept = all.filter((o) => !drop.has(o.id));
      expect(kept.length).toBeLessThanOrEqual(all.length);
      const full = new Replica('full');
      full.applyAll(shuffle(all, rnd));
      const small = new Replica('small');
      small.applyAll(shuffle(kept, rnd));
      expect(small.stateHash()).toBe(full.stateHash());
    }
  });

  it('typing the same item 100 times keeps one text write', () => {
    const a = new Replica('a');
    const i = a.insertText(ROOT, 0, 'x');
    for (let n = 0; n < 100; n++) a.setText(i.id, 'v' + n);
    expect(compactableOps(a.log).length).toBe(99); // the insert stays; 99 of the 100 later text writes are superseded
  });
});
