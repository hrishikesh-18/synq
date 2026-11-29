import { Replica } from './replica';
import { randomEdit, rng, shuffle, sync, syncAll, uniqueOps } from './testkit';

export interface AdversarialResult {
  seed: number;
  ops: number;
  trials: number;
  ok: boolean;
  ms: number;
  error?: string;
}

/**
 * Adversarial op-order test for one seed.
 * Three replicas edit concurrently (with random partial syncs). The complete operation set is then delivered to
 * brand-new replicas in random orders, with random duplicate deliveries. All of them must reach exactly the same
 * state as the live replicas (strong eventual consistency).
 */
export function runAdversarialSeed(seed: number, steps = 60, trials = 6): AdversarialResult {
  const t0 = performance.now();
  try {
    const rnd = rng(seed);
    const a = new Replica('a');
    const b = new Replica('b');
    const c = new Replica('c');
    const all = [a, b, c];
    for (let i = 0; i < 6; i++) randomEdit(a, rnd);
    syncAll(all);
    for (let step = 0; step < steps; step++) {
      randomEdit(all[Math.floor(rnd() * 3)], rnd);
      if (rnd() < 0.12) {
        const from = all[Math.floor(rnd() * 3)];
        const to = all[Math.floor(rnd() * 3)];
        if (from !== to) sync(from, to);
      }
    }
    syncAll(all);
    const reference = a.debugState();
    if (b.debugState() !== reference || c.debugState() !== reference) throw new Error('live replicas diverged');
    const ops = uniqueOps(all);
    for (let trial = 0; trial < trials; trial++) {
      const z = new Replica('z' + trial);
      const delivery = shuffle(ops, rnd).flatMap((op) => (rnd() < 0.2 ? [op, op] : [op]));
      for (const op of delivery) z.apply(op);
      if (z.pendingCount !== 0) throw new Error(`trial ${trial}: ${z.pendingCount} operations stayed pending`);
      if (z.debugState() !== reference) throw new Error(`trial ${trial}: shuffled delivery diverged`);
    }
    return { seed, ops: ops.length, trials, ok: true, ms: performance.now() - t0 };
  } catch (e) {
    return { seed, ops: 0, trials, ok: false, ms: performance.now() - t0, error: (e as Error).message };
  }
}

export function runAdversarial(seeds: number, steps = 60, trials = 6): AdversarialResult[] {
  return Array.from({ length: seeds }, (_, i) => runAdversarialSeed(i + 1, steps, trials));
}
