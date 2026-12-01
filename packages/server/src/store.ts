import type { Op } from '@synq/crdt';

export interface StoredOp {
  /** Per-document, strictly increasing server sequence number (may have gaps). */
  seq: number;
  op: Op;
  receivedAt: number;
}

/** Append-only operation log. Operations are never updated or deleted. */
export interface OpStore {
  /** Appends an op. If an op with the same id already exists for the doc, nothing is written (duplicate = true). */
  append(docId: string, op: Op): Promise<{ seq: number; duplicate: boolean }>;
  /** All ops with seq > afterSeq, ordered by seq. */
  loadSince(docId: string, afterSeq: number): Promise<StoredOp[]>;
  /** Every document known to the log with its highest sequence number. */
  listDocs(): Promise<{ docId: string; lastSeq: number }[]>;
  /** Removes specific operations (log compaction only: callers must pass ops that cannot affect state). Returns how many were removed. */
  deleteOps(docId: string, opIds: string[]): Promise<number>;
  /** Removes a whole document's log (document deletion). */
  deleteDoc(docId: string): Promise<void>;
  close(): Promise<void>;
}

/** In-memory log for development and tests (data is lost on restart). */
export class MemoryOpStore implements OpStore {
  private docs = new Map<string, { ops: StoredOp[]; byId: Map<string, number> }>();
  private seqCounter = new Map<string, number>();

  private doc(docId: string) {
    let d = this.docs.get(docId);
    if (!d) {
      d = { ops: [], byId: new Map() };
      this.docs.set(docId, d);
    }
    return d;
  }

  async append(docId: string, op: Op) {
    const d = this.doc(docId);
    const existing = d.byId.get(op.id);
    if (existing !== undefined) return { seq: existing, duplicate: true };
    const seq = Math.max(this.seqCounter.get(docId) ?? 0, d.ops.length === 0 ? 0 : d.ops[d.ops.length - 1].seq) + 1;
    this.seqCounter.set(docId, seq);
    d.ops.push({ seq, op, receivedAt: Date.now() });
    d.byId.set(op.id, seq);
    return { seq, duplicate: false };
  }

  async loadSince(docId: string, afterSeq: number) {
    return this.doc(docId).ops.filter((s) => s.seq > afterSeq);
  }

  async listDocs() {
    return [...this.docs.entries()].map(([docId, d]) => ({ docId, lastSeq: this.seqCounter.get(docId) ?? d.ops.length }));
  }

  async deleteOps(docId: string, opIds: string[]) {
    const d = this.doc(docId);
    const drop = new Set(opIds);
    const before = d.ops.length;
    d.ops = d.ops.filter((s) => !drop.has(s.op.id));
    // seq numbers are never reused: keep the original values, so byId still maps to the stored seq.
    for (const id of drop) d.byId.delete(id);
    return before - d.ops.length;
  }

  async deleteDoc(docId: string) {
    this.docs.delete(docId);
    this.seqCounter.delete(docId);
  }

  async close() {}
}
