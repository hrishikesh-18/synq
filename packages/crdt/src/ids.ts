/**
 * Operation / element identifiers.
 * An id is "<lamportCounter>@<replicaId>", e.g. "17@alice".
 * Ids are globally unique and totally ordered (counter first, replica id as tie-break).
 */
export type OpId = string;

const REPLICA_RE = /^[A-Za-z0-9_-]+$/;

export function assertReplicaId(replica: string): void {
  if (!REPLICA_RE.test(replica)) {
    throw new Error(`Invalid replica id "${replica}" (allowed: letters, digits, _ and -)`);
  }
}

export function makeId(counter: number, replica: string): OpId {
  return `${counter}@${replica}`;
}

export function parseId(id: OpId): { counter: number; replica: string } {
  const i = id.indexOf('@');
  return { counter: Number(id.slice(0, i)), replica: id.slice(i + 1) };
}

/** Total order on ids: negative if a < b, positive if a > b, 0 if equal. */
export function compareIds(a: OpId, b: OpId): number {
  if (a === b) return 0;
  const pa = parseId(a);
  const pb = parseId(b);
  if (pa.counter !== pb.counter) return pa.counter - pb.counter;
  return pa.replica < pb.replica ? -1 : 1;
}
