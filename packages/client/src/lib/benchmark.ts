import * as Y from 'yjs';
import { Replica, ROOT, childrenSeq, rng, syncAll } from '@synq/crdt';

export interface BenchRow { workload: string; size: string; synqMs: number; yjsMs: number; synqBytes: number; yjsBytes: number }
export interface BenchConfig { typing: number; merge: number; nested: number; gridRows: number; gridCols: number }
export const DEFAULT_BENCH: BenchConfig = { typing: 2000, merge: 150, nested: 40, gridRows: 40, gridCols: 10 };

const time = (fn: () => void) => { const t = performance.now(); fn(); return performance.now() - t; };
const yjsSize = (d: Y.Doc) => Y.encodeStateAsUpdate(d).byteLength;
const synqSize = (r: Replica) => new TextEncoder().encode(JSON.stringify(r.log)).length;

function typing(n: number): BenchRow {
  const r = new Replica('a');
  const synqMs = time(() => { for (let i = 0; i < n; i++) r.insertText(ROOT, i, 'item ' + i); });
  const d = new Y.Doc(); const arr = d.getArray<string>('l');
  const yjsMs = time(() => { for (let i = 0; i < n; i++) arr.push(['item ' + i]); });
  return { workload: 'Typing: sequential list inserts', size: `${n} inserts`, synqMs, yjsMs, synqBytes: synqSize(r), yjsBytes: yjsSize(d) };
}

function merge(k: number): BenchRow {
  const rnd = rng(7);
  const rs = [new Replica('a'), new Replica('b'), new Replica('c')];
  const synqMs = time(() => {
    for (const r of rs) for (let i = 0; i < k; i++) r.insertText(ROOT, Math.floor(rnd() * (r.visibleIds(ROOT).length + 1)), 'x' + i);
    syncAll(rs);
  });
  const rnd2 = rng(7);
  const ds = [new Y.Doc(), new Y.Doc(), new Y.Doc()];
  const yjsMs = time(() => {
    for (const d of ds) { const a = d.getArray<string>('l'); for (let i = 0; i < k; i++) a.insert(Math.floor(rnd2() * (a.length + 1)), ['x' + i]); }
    for (const a of ds) for (const b of ds) if (a !== b) Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  });
  return { workload: 'Merge: 3 users edit concurrently, then sync', size: `3 x ${k} inserts`, synqMs, yjsMs, synqBytes: synqSize(rs[0]), yjsBytes: yjsSize(ds[0]) };
}

function nested(p: number): BenchRow {
  const c = 5;
  const r = new Replica('a');
  const synqMs = time(() => { for (let i = 0; i < p; i++) { const par = r.insertText(ROOT, i, 'p' + i); for (let j = 0; j < c; j++) r.insertText(childrenSeq(par.id), j, 'c' + j); } });
  const d = new Y.Doc(); const root = d.getArray<Y.Array<string>>('l');
  const yjsMs = time(() => { for (let i = 0; i < p; i++) { const child = new Y.Array<string>(); root.push([child]); for (let j = 0; j < c; j++) child.push(['c' + j]); } });
  return { workload: 'Nested lists: parents with children', size: `${p} parents x ${c} children`, synqMs, yjsMs, synqBytes: synqSize(r), yjsBytes: yjsSize(d) };
}

function grid(rows: number, cols: number): BenchRow {
  const r = new Replica('a');
  const synqMs = time(() => {
    const g = r.insertGrid(ROOT, 0).id;
    const rowIds = Array.from({ length: rows }, (_, i) => r.addRow(g, i).id);
    const colIds = Array.from({ length: cols }, (_, i) => r.addCol(g, i).id);
    for (const ri of rowIds) for (const ci of colIds) r.setCell(g, ri, ci, 'v');
  });
  const d = new Y.Doc(); const m = d.getMap<string>('cells');
  const yjsMs = time(() => { for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) m.set(`${i}:${j}`, 'v'); });
  return { workload: 'Grid: fill a table', size: `${rows} x ${cols} cells`, synqMs, yjsMs, synqBytes: synqSize(r), yjsBytes: yjsSize(d) };
}

/** Runs each workload (yielding to the UI between workloads). Yjs is a mature, heavily optimised binary library. */
export async function runBenchmark(cfg: BenchConfig, onRow: (row: BenchRow) => void): Promise<BenchRow[]> {
  const jobs = [() => typing(cfg.typing), () => merge(cfg.merge), () => nested(cfg.nested), () => grid(cfg.gridRows, cfg.gridCols)];
  const rows: BenchRow[] = [];
  for (const job of jobs) {
    await new Promise((r) => setTimeout(r, 20));
    const row = job(); rows.push(row); onRow(row);
  }
  return rows;
}
