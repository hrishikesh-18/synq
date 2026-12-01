import { Replica } from './replica';
import { ROOT, colsSeq, rowsSeq, type Op } from './types';

/** Deterministic PRNG so every randomized run is reproducible from its seed. */
export function rng(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Send everything `from` has integrated to `to` (idempotent). */
export function sync(from: Replica, to: Replica): void {
  to.applyAll(from.log);
}

export function syncAll(replicas: Replica[]): void {
  for (let pass = 0; pass < 2; pass++) for (const a of replicas) for (const b of replicas) if (a !== b) sync(a, b);
}

/** One random local edit. Targets may be tombstoned elements, to exercise concurrent delete/edit. */
export function randomEdit(r: Replica, rnd: () => number): Op | undefined {
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)];
  const els = r.elements();
  const items = els.filter((e) => e.kind === 'text');
  const grids = els.filter((e) => e.kind === 'grid');
  const roll = rnd();
  if (roll < 0.35 || els.length === 0) {
    const seq = rnd() < 0.5 || items.length === 0 ? ROOT : pick(items).id;
    return r.insertText(seq, Math.floor(rnd() * (r.visibleIds(seq).length + 1)), 'x' + Math.floor(rnd() * 1000));
  }
  if (roll < 0.43) return r.insertGrid(ROOT, Math.floor(rnd() * (r.visibleIds(ROOT).length + 1)));
  if (roll < 0.55 && grids.length) {
    const g = pick(grids).id;
    return rnd() < 0.5
      ? r.addRow(g, Math.floor(rnd() * (r.visibleIds(rowsSeq(g)).length + 1)))
      : r.addCol(g, Math.floor(rnd() * (r.visibleIds(colsSeq(g)).length + 1)));
  }
  if (roll < 0.72 && grids.length) {
    const g = pick(grids).id;
    const rows = els.filter((e) => e.seq === rowsSeq(g));
    const cols = els.filter((e) => e.seq === colsSeq(g));
    if (rows.length && cols.length) return r.setCell(g, pick(rows).id, pick(cols).id, 'v' + Math.floor(rnd() * 1000));
    return undefined;
  }
  if (roll < 0.86 && items.length) return r.setText(pick(items).id, 'edit' + Math.floor(rnd() * 1000));
  const tombstones = els.filter((e) => e.deleted);
  if (tombstones.length && rnd() < 0.3) return r.restore(pick(tombstones).id);
  const deletable = els.filter((e) => !e.deleted);
  return deletable.length ? r.remove(pick(deletable).id) : undefined;
}

export function uniqueOps(replicas: Replica[]): Op[] {
  const map = new Map<string, Op>();
  for (const r of replicas) for (const op of r.log) map.set(op.id, op);
  return [...map.values()];
}
