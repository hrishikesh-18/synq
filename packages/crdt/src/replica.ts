import { assertReplicaId, compareIds, makeId, parseId, type OpId } from './ids';
import { Sequence, type Elem } from './sequence';
import { hashString } from './hash';
import {
  ROOT,
  cellKey,
  colsSeq,
  rowsSeq,
  type ApplyResult,
  type ElementInfo,
  type FullNode,
  type Kind,
  type Op,
  type ViewNode,
} from './types';

/** Id of the element that owns a sequence (null for the root list). */
function ownerOf(seq: string): string | null {
  if (seq === ROOT) return null;
  const i = seq.indexOf('#');
  return i < 0 ? seq : seq.slice(0, i);
}

interface Reg {
  stamp: OpId;
  value: string;
}

/**
 * One replica of a Synq document.
 *
 * Data model
 *  - A document is a tree of sequences. The root list holds items (text or grid).
 *  - A text item owns a nested list (children). A grid owns a row sequence and a column sequence;
 *    cell values are last-writer-wins registers keyed by (grid,row,col).
 *  - Every element and operation has a unique Lamport id; deletes are tombstones.
 *
 * Delivery model
 *  - apply() is idempotent, and tolerates any delivery order: an op whose dependency is missing
 *    (insert whose origin is unknown, delete whose target is unknown) is buffered and retried.
 */
export class Replica {
  readonly id: string;
  /** Every integrated op, in the order this replica integrated it (a causally valid order). */
  readonly log: Op[] = [];

  private clock = 0;
  private seen = new Set<OpId>();
  private pending = new Map<OpId, Op>();
  private seqs = new Map<string, Sequence>();
  private elems = new Map<OpId, { seq: string; elem: Elem }>();
  private texts = new Map<OpId, Reg>();
  private cells = new Map<string, Reg>();
  /** Stamp (op id) of the latest del/res applied to each element: the highest stamp decides deleted or alive. */
  private delStamps = new Map<OpId, OpId>();

  constructor(id: string) {
    assertReplicaId(id);
    this.id = id;
  }

  // ───────────────────────── local editing (each returns the op to broadcast) ─────────────────────────

  /** Insert a text item at `index` of the list `seq` (ROOT, or an item id for a nested list). */
  insertText(seq: string, index: number, text = ''): Op {
    return this.localInsert(seq, index, 'text', text);
  }

  /** Insert an (empty) grid at `index` of the list `seq`. */
  insertGrid(seq: string, index: number): Op {
    return this.localInsert(seq, index, 'grid');
  }

  addRow(gridId: OpId, index: number): Op {
    return this.localInsert(rowsSeq(gridId), index, 'row');
  }

  addCol(gridId: OpId, index: number): Op {
    return this.localInsert(colsSeq(gridId), index, 'col');
  }

  /** Tombstone-delete an item, row or column. */
  remove(target: OpId): Op {
    return this.commit({ t: 'del', id: this.nextId(), target });
  }

  /** Bring a deleted item, row or column back (used by undo). */
  restore(target: OpId): Op {
    return this.commit({ t: 'res', id: this.nextId(), target });
  }

  setText(target: OpId, text: string): Op {
    return this.commit({ t: 'txt', id: this.nextId(), target, text });
  }

  setCell(grid: OpId, row: OpId, col: OpId, value: string): Op {
    return this.commit({ t: 'cell', id: this.nextId(), grid, row, col, value });
  }

  // ───────────────────────── remote ops ─────────────────────────

  apply(op: Op): ApplyResult {
    if (this.seen.has(op.id) || this.pending.has(op.id)) return 'duplicate';
    if (!this.integrate(op)) {
      this.pending.set(op.id, op);
      return 'pending';
    }
    this.flushPending();
    return 'applied';
  }

  applyAll(ops: Op[]): void {
    for (const op of ops) this.apply(op);
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  // ───────────────────────── reading ─────────────────────────

  /** Ids of the visible (non-deleted) elements of a sequence, in document order. */
  visibleIds(seq: string): OpId[] {
    return this.seqs.get(seq)?.visible().map((e) => e.id) ?? [];
  }

  /** Current text of an item ('' if none). */
  getText(id: OpId): string {
    return this.texts.get(id)?.value ?? '';
  }

  /** Current value of a grid cell ('' if none). */
  getCell(grid: OpId, row: OpId, col: OpId): string {
    return this.cells.get(cellKey(grid, row, col))?.value ?? '';
  }

  /** True when the element exists here and is not tombstoned. */
  isAlive(id: OpId): boolean {
    const e = this.elems.get(id);
    return !!e && !e.elem.deleted;
  }

  /** The rendered document tree. */
  view(): ViewNode[] {
    return this.buildList(ROOT);
  }

  /** Every element this replica knows about (including tombstones). Useful for debugging and tests. */
  elements(): ElementInfo[] {
    return [...this.elems.values()].map(({ seq, elem }) => ({
      id: elem.id,
      seq,
      kind: elem.kind,
      deleted: elem.deleted,
    }));
  }

  /**
   * Canonical dump of the full internal state, tombstones and registers included.
   * Two replicas have converged iff their debugState() strings are identical.
   */
  debugState(): string {
    const seqs = [...this.seqs.keys()].sort().map((k) => [
      k,
      this.seqs
        .get(k)!
        .all()
        .map((e) => `${e.id}<${e.origin ?? '^'}:${e.kind}${e.deleted ? 'x' : ''}`),
    ]);
    const texts = [...this.texts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, r]) => [k, r.stamp, r.value]);
    const cells = [...this.cells.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, r]) => [k, r.stamp, r.value]);
    return JSON.stringify({ seqs, texts, cells });
  }

  /** The document including tombstones and origins (used by the teaching / debug views). */
  fullView(): FullNode[] {
    return this.buildFullList(ROOT);
  }

  /** Current Lamport clock value of this replica. */
  get lamport(): number {
    return this.clock;
  }

  /** SHA-256 fingerprint of the full internal state; equal fingerprints mean converged replicas. */
  stateHash(): string {
    return hashString(this.debugState());
  }

  // ───────────────────────── internals ─────────────────────────

  private nextId(): OpId {
    return makeId(this.clock + 1, this.id);
  }

  private localInsert(seq: string, index: number, kind: Kind, text?: string): Op {
    const visible = this.seqs.get(seq)?.visible() ?? [];
    const i = Math.max(0, Math.min(index, visible.length));
    const origin = i > 0 ? visible[i - 1].id : null;
    const op: Op = { t: 'ins', id: this.nextId(), seq, origin, kind };
    if (text !== undefined && text !== '') op.text = text;
    return this.commit(op);
  }

  private commit(op: Op): Op {
    const r = this.apply(op);
    if (r !== 'applied') throw new Error(`Local op ${op.id} was not applied (${r}): invalid target?`);
    return op;
  }

  /** Try to integrate; false = a dependency is missing (caller buffers the op). */
  private integrate(op: Op): boolean {
    switch (op.t) {
      case 'ins': {
        // A nested insert needs the item that owns the list (a child waits for its parent) ...
        const owner = ownerOf(op.seq);
        if (owner && !this.elems.has(owner)) return false;
        // ... and an insert after another element needs that element.
        if (op.origin !== null) {
          const o = this.elems.get(op.origin);
          if (!o) return false;
          if (o.seq !== op.seq) throw new Error(`Op ${op.id}: origin ${op.origin} is not in sequence ${op.seq}`);
        }
        const elem: Elem = { id: op.id, origin: op.origin, kind: op.kind, deleted: false };
        let seq = this.seqs.get(op.seq);
        if (!seq) {
          seq = new Sequence();
          this.seqs.set(op.seq, seq);
        }
        seq.insert(elem);
        this.elems.set(op.id, { seq: op.seq, elem });
        if (op.text) this.writeReg(this.texts, op.id, op.id, op.text);
        break;
      }
      case 'del':
      case 'res': {
        const t = this.elems.get(op.target);
        if (!t) return false;
        const cur = this.delStamps.get(op.target);
        if (!cur || compareIds(op.id, cur) > 0) {
          this.delStamps.set(op.target, op.id);
          t.elem.deleted = op.t === 'del';
        }
        break;
      }
      case 'txt':
        this.writeReg(this.texts, op.target, op.id, op.text);
        break;
      case 'cell':
        this.writeReg(this.cells, cellKey(op.grid, op.row, op.col), op.id, op.value);
        break;
    }
    this.seen.add(op.id);
    this.log.push(op);
    this.clock = Math.max(this.clock, parseId(op.id).counter);
    return true;
  }

  /** Last-writer-wins register write: the highest op id wins, whatever order writes arrive in. */
  private writeReg(map: Map<string, Reg>, key: string, stamp: OpId, value: string): void {
    const cur = map.get(key);
    if (!cur || compareIds(stamp, cur.stamp) > 0) map.set(key, { stamp, value });
  }

  private flushPending(): void {
    let progress = true;
    while (progress && this.pending.size > 0) {
      progress = false;
      for (const [id, op] of this.pending) {
        if (this.integrate(op)) {
          this.pending.delete(id);
          progress = true;
        }
      }
    }
  }

  private buildList(seqKey: string): ViewNode[] {
    const seq = this.seqs.get(seqKey);
    return seq ? seq.visible().map((e) => this.buildNode(e)) : [];
  }

  private buildNode(e: Elem): ViewNode {
    const text = this.texts.get(e.id)?.value ?? '';
    if (e.kind === 'grid') {
      const cols = this.visibleIds(colsSeq(e.id));
      const rows = this.visibleIds(rowsSeq(e.id)).map((rowId) => ({
        id: rowId,
        cells: cols.map((c) => this.cells.get(cellKey(e.id, rowId, c))?.value ?? ''),
      }));
      return { id: e.id, kind: 'grid', text, children: [], grid: { cols, rows } };
    }
    return { id: e.id, kind: 'text', text, children: this.buildList(e.id) };
  }

  private buildFullList(seqKey: string): FullNode[] {
    const seq = this.seqs.get(seqKey);
    return seq ? seq.all().map((e) => this.buildFullNode(e)) : [];
  }

  private buildFullNode(e: Elem): FullNode {
    const text = this.texts.get(e.id)?.value ?? '';
    const base = { id: e.id, text, deleted: e.deleted, origin: e.origin };
    if (e.kind === 'grid') {
      const cols = (this.seqs.get(colsSeq(e.id))?.all() ?? []).map((c) => ({ id: c.id, deleted: c.deleted }));
      const rows = (this.seqs.get(rowsSeq(e.id))?.all() ?? []).map((r) => ({
        id: r.id,
        deleted: r.deleted,
        cells: cols.map((c) => this.cells.get(cellKey(e.id, r.id, c.id))?.value ?? ''),
      }));
      return { ...base, kind: 'grid', children: [], grid: { cols, rows } };
    }
    return { ...base, kind: 'text', children: this.buildFullList(e.id) };
  }
}
