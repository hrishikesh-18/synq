import { describe, expect, it } from 'vitest';
import { Replica } from '../src';
import { randomEdit, rng, shuffle, sync, syncAll, uniqueOps } from './helpers';

/**
 * Adversarial op-order testing.
 * Three replicas edit concurrently (with random partial syncs along the way). Then the complete operation set
 * is delivered to brand-new replicas in random orders, with random duplicate deliveries.
 * Strong eventual consistency demands every one of them ends in exactly the same state.
 */
describe('adversarial op-order convergence (fuzz)', () => {
  for (let seed = 1; seed <= 60; seed++) {
    it(`seed ${seed}`, () => {
      const rnd = rng(seed);
      const a = new Replica('a');
      const b = new Replica('b');
      const c = new Replica('c');
      const all = [a, b, c];

      for (let i = 0; i < 6; i++) randomEdit(a, rnd);
      syncAll(all);

      for (let step = 0; step < 60; step++) {
        randomEdit(all[Math.floor(rnd() * 3)], rnd);
        if (rnd() < 0.12) {
          const from = all[Math.floor(rnd() * 3)];
          const to = all[Math.floor(rnd() * 3)];
          if (from !== to) sync(from, to);
        }
      }
      syncAll(all);
      const reference = a.debugState();
      expect(b.debugState()).toBe(reference);
      expect(c.debugState()).toBe(reference);

      const ops = uniqueOps(all);
      for (let trial = 0; trial < 6; trial++) {
        const z = new Replica('z' + trial);
        let delivery = shuffle(ops, rnd);
        // sprinkle duplicates
        delivery = delivery.flatMap((op) => (rnd() < 0.2 ? [op, op] : [op]));
        for (const op of delivery) z.apply(op);
        expect(z.pendingCount).toBe(0);
        expect(z.debugState()).toBe(reference);
        expect(JSON.stringify(z.view())).toBe(JSON.stringify(a.view()));
      }
    });
  }
});
