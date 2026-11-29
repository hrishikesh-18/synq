import { compareIds, type OpId } from './ids';
import type { Kind } from './types';

export interface Elem {
  id: OpId;
  origin: OpId | null;
  kind: Kind;
  deleted: boolean;
}

const HEAD = '^';

/**
 * RGA-style replicated sequence.
 * Every element remembers the element it was inserted after (its origin). Elements that share an origin are
 * ordered by id, highest first, so concurrent inserts at the same spot land in the same order on every replica.
 * Deleted elements stay in the structure as tombstones (they may still be an origin of later inserts).
 */
export class Sequence {
  private children = new Map<string, Elem[]>();

  insert(e: Elem): void {
    const key = e.origin ?? HEAD;
    let list = this.children.get(key);
    if (!list) {
      list = [];
      this.children.set(key, list);
    }
    let i = 0;
    while (i < list.length && compareIds(list[i].id, e.id) > 0) i++;
    list.splice(i, 0, e);
  }

  /** All elements including tombstones, in document order. */
  all(): Elem[] {
    return this.walk(false);
  }

  /** Only non-deleted elements, in document order. */
  visible(): Elem[] {
    return this.walk(true);
  }

  // Iterative pre-order walk (no recursion, so long typing chains cannot overflow the stack).
  private walk(onlyVisible: boolean): Elem[] {
    const out: Elem[] = [];
    const stack: Elem[] = [];
    const pushChildren = (key: string) => {
      const list = this.children.get(key);
      if (list) for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
    };
    pushChildren(HEAD);
    while (stack.length) {
      const e = stack.pop()!;
      if (!onlyVisible || !e.deleted) out.push(e);
      pushChildren(e.id);
    }
    return out;
  }
}
