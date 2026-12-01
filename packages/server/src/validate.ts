import { parseId, type Op } from '@synq/crdt';

export class ValidationError extends Error {}

const ID_RE = /^\d{1,12}@[A-Za-z0-9_-]{1,64}$/;
const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const KINDS = new Set(['text', 'grid', 'row', 'col']);
const MAX_TEXT = 10_000;
const MAX_SEQ = 200;

export function validateDocId(x: unknown): string {
  if (typeof x !== 'string' || !NAME_RE.test(x)) throw new ValidationError('invalid docId');
  return x;
}

export function validateReplicaId(x: unknown): string {
  if (typeof x !== 'string' || !NAME_RE.test(x)) throw new ValidationError('invalid replicaId');
  return x;
}

function id(x: unknown, field: string): string {
  if (typeof x !== 'string' || !ID_RE.test(x)) throw new ValidationError(`invalid ${field}`);
  return x;
}

function str(x: unknown, field: string, max: number): string {
  if (typeof x !== 'string' || x.length > max) throw new ValidationError(`invalid ${field}`);
  return x;
}

/** Validates an untrusted operation and returns a clean copy that contains only known fields. */
export function validateOp(x: unknown): Op {
  if (typeof x !== 'object' || x === null) throw new ValidationError('op must be an object');
  const o = x as Record<string, unknown>;
  const opId = id(o.id, 'id');
  switch (o.t) {
    case 'ins': {
      if (typeof o.kind !== 'string' || !KINDS.has(o.kind)) throw new ValidationError('invalid kind');
      const op: Op = {
        t: 'ins',
        id: opId,
        seq: str(o.seq, 'seq', MAX_SEQ),
        origin: o.origin === null ? null : id(o.origin, 'origin'),
        kind: o.kind as 'text' | 'grid' | 'row' | 'col',
      };
      if (o.text !== undefined) op.text = str(o.text, 'text', MAX_TEXT);
      return op;
    }
    case 'del':
      return { t: 'del', id: opId, target: id(o.target, 'target') };
    case 'res':
      return { t: 'res', id: opId, target: id(o.target, 'target') };
    case 'txt':
      return { t: 'txt', id: opId, target: id(o.target, 'target'), text: str(o.text, 'text', MAX_TEXT) };
    case 'cell':
      return {
        t: 'cell',
        id: opId,
        grid: id(o.grid, 'grid'),
        row: id(o.row, 'row'),
        col: id(o.col, 'col'),
        value: str(o.value, 'value', MAX_TEXT),
      };
    default:
      throw new ValidationError('unknown op type');
  }
}

/** Replica id embedded in an op id. */
export function opReplica(op: Op): string {
  return parseId(op.id).replica;
}

const CURSOR_RE = /^[A-Za-z0-9@|#_-]{1,200}$/;
/** A cursor target is the ID of the item or cell a user is editing, or null when they stop. */
export function validateCursor(x: unknown): string | null {
  if (x === null) return null;
  if (typeof x !== 'string' || !CURSOR_RE.test(x)) throw new ValidationError('invalid cursor');
  return x;
}
