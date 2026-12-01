import { compareIds, type OpId } from './ids';
import { cellKey, type Op } from './types';

/**
 * Log compaction: returns the ids of operations that can be dropped from the log without changing the
 * state of ANY replica that still receives the remaining operations.
 *
 *  - txt / cell writes are last-writer-wins registers: only the highest-stamped write per register matters.
 *  - del / res (delete and undo-delete) are a last-writer-wins flag per element: only the highest one matters,
 *    and if the winner is a restore the element is alive, which is the same as never having been deleted.
 *  - ins ops are never dropped: other operations (and tombstoned origins) depend on them.
 */
export function compactableOps(ops: Op[]): OpId[] {
  const winnerReg = new Map<string, OpId>();
  const winnerFlag = new Map<OpId, OpId>();
  const keyOf = (op: Op): string | null => {
    if (op.t === 'txt') return `t:${op.target}`;
    if (op.t === 'cell') return `c:${cellKey(op.grid, op.row, op.col)}`;
    return null;
  };
  for (const op of ops) {
    if (op.t === 'ins' && op.text) {
      const k = `t:${op.id}`;
      const cur = winnerReg.get(k);
      if (!cur || compareIds(op.id, cur) > 0) winnerReg.set(k, op.id);
    }
    const k = keyOf(op);
    if (k) {
      const cur = winnerReg.get(k);
      if (!cur || compareIds(op.id, cur) > 0) winnerReg.set(k, op.id);
    }
    if (op.t === 'del' || op.t === 'res') {
      const cur = winnerFlag.get(op.target);
      if (!cur || compareIds(op.id, cur) > 0) winnerFlag.set(op.target, op.id);
    }
  }
  const drop: OpId[] = [];
  const kind = new Map<OpId, Op>();
  for (const op of ops) kind.set(op.id, op);
  for (const op of ops) {
    const k = keyOf(op);
    if (k && winnerReg.get(k) !== op.id) drop.push(op.id);
    if (op.t === 'del' || op.t === 'res') {
      const w = winnerFlag.get(op.target)!;
      const winnerIsRestore = kind.get(w)!.t === 'res';
      if (w !== op.id || winnerIsRestore) drop.push(op.id);
    }
  }
  return drop;
}
