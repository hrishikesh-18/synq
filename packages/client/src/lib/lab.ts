import { Replica, ROOT, childrenSeq, compareIds, parseId, type Op } from '@synq/crdt';

export type Peer = 'alice' | 'bob';
export const other = (p: Peer): Peer => (p === 'alice' ? 'bob' : 'alice');
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export interface Transit { id: number; from: Peer; to: Peer; op: Op; label: string; dup?: boolean }

/** Two replicas connected by a network we control: operations stay "in flight" until we deliver them. */
export class Lab {
  alice = new Replica('alice');
  bob = new Replica('bob');
  transit: Transit[] = [];
  notes: string[] = [];
  ctx: Record<string, string> = {};
  version = 0;
  private n = 0;

  replica(p: Peer) { return p === 'alice' ? this.alice : this.bob; }

  /** A user edits their own copy. The operation is queued for the other user (not delivered yet). */
  act(p: Peer, label: string, fn: (r: Replica) => Op): Op {
    const op = fn(this.replica(p));
    this.transit.push({ id: ++this.n, from: p, to: other(p), op, label });
    this.notes.push(`${cap(p)}: ${label}`);
    this.version++;
    return op;
  }

  deliver(id: number): string {
    const i = this.transit.findIndex((t) => t.id === id);
    if (i < 0) return 'nothing to deliver';
    const [t] = this.transit.splice(i, 1);
    const res = this.replica(t.to).apply(t.op);
    const msg = `${cap(t.to)} receives "${t.label}": ${res === 'applied' ? 'merged' : res === 'pending' ? 'buffered, its dependency has not arrived yet' : 'ignored, already seen (duplicate)'}`;
    this.notes.push(msg);
    this.version++;
    return msg;
  }

  duplicate(id: number): void {
    const t = this.transit.find((x) => x.id === id);
    if (t) { this.transit.push({ ...t, id: ++this.n, dup: true }); this.notes.push(`Network duplicates "${t.label}"`); this.version++; }
  }

  deliverAll(order: 'fifo' | 'reverse' = 'fifo'): void {
    const ids = this.transit.map((t) => t.id);
    if (order === 'reverse') ids.reverse();
    for (const id of ids) this.deliver(id);
  }

  /** Everything delivered and both copies identical. */
  get converged(): boolean { return this.transit.length === 0 && this.alice.debugState() === this.bob.debugState(); }
}

export interface Step { who: Peer; label: string; run: (lab: Lab) => void }
export interface Scenario {
  id: string;
  title: string;
  problem: string;
  rule: string;
  setup: (lab: Lab) => void;
  steps: Step[];
  expected: string;
  /** After delivery: why the result came out this way, computed from the real operation IDs. */
  explain?: (lab: Lab) => string | null;
}

/** Applies setup, then makes the shared starting state identical for both users. */
export function startScenario(s: Scenario): Lab {
  const lab = new Lab();
  s.setup(lab);
  lab.deliverAll();
  lab.notes = [];
  return lab;
}

/** Explains which of two operation IDs wins and why. */
export function explainOrder(a: { label: string; id: string }, b: { label: string; id: string }, what: string): string {
  const pa = parseId(a.id), pb = parseId(b.id);
  const [hi, lo] = compareIds(a.id, b.id) > 0 ? [a, b] : [b, a];
  const why = pa.counter !== pb.counter
    ? `its counter ${Math.max(pa.counter, pb.counter)} is higher than ${Math.min(pa.counter, pb.counter)}`
    : `both counters are ${pa.counter}, so the replica name breaks the tie ("${parseId(hi.id).replica}" is greater than "${parseId(lo.id).replica}")`;
  return `${hi.label} (${hi.id}) beats ${lo.label} (${lo.id}) because ${why}. ${what}`;
}

const table = (lab: Lab) => {
  const g = lab.act('alice', 'insert a table', (r) => r.insertGrid(ROOT, 0)).id;
  lab.ctx.g = g;
  lab.ctx.r1 = lab.act('alice', 'add row 1', (r) => r.addRow(g, 0)).id;
  lab.ctx.c1 = lab.act('alice', 'add column 1', (r) => r.addCol(g, 0)).id;
};

export const SCENARIOS: Scenario[] = [
  {
    id: 'same-position',
    title: 'Two users insert at the same position',
    problem: 'Alice and Bob both add an item right after "Milk" at the same moment. Whose item goes first?',
    rule: 'Every insert says "put me after item X". When two inserts share the same X, they are ordered by Lamport ID, highest first (counter, then replica name). Every copy applies the same rule, so every copy shows the same order and nothing is lost.',
    setup: (lab) => { lab.act('alice', 'insert "Milk"', (r) => r.insertText(ROOT, 0, 'Milk')); },
    steps: [
      { who: 'alice', label: 'Alice inserts "Eggs" after Milk', run: (l) => { l.ctx.eggs = l.act('alice', 'insert "Eggs" after Milk', (r) => r.insertText(ROOT, 1, 'Eggs')).id; } },
      { who: 'bob', label: 'Bob inserts "Bread" after Milk (at the same time)', run: (l) => { l.ctx.bread = l.act('bob', 'insert "Bread" after Milk', (r) => r.insertText(ROOT, 1, 'Bread')).id; } },
    ],
    expected: 'Both items survive, in the same order on both screens.',
    explain: (l) => (l.ctx.eggs && l.ctx.bread ? explainOrder({ label: '"Eggs"', id: l.ctx.eggs }, { label: '"Bread"', id: l.ctx.bread }, 'The higher ID is placed first on every copy.') : null),
  },
  {
    id: 'delete-vs-edit',
    title: 'One user deletes an item while another edits it',
    problem: 'Alice deletes "Call dentist" while Bob changes its text to "Call dentist at 5pm".',
    rule: 'A delete never removes the item: it marks it with a tombstone. Bob\'s edit is still applied to the (now hidden) item, so both copies end in exactly the same state and nothing crashes.',
    setup: (lab) => { lab.ctx.t = lab.act('alice', 'insert "Call dentist"', (r) => r.insertText(ROOT, 0, 'Call dentist')).id; },
    steps: [
      { who: 'alice', label: 'Alice deletes the item', run: (l) => { l.act('alice', 'delete "Call dentist"', (r) => r.remove(l.ctx.t)); } },
      { who: 'bob', label: 'Bob edits the same item', run: (l) => { l.act('bob', 'set text to "Call dentist at 5pm"', (r) => r.setText(l.ctx.t, 'Call dentist at 5pm')); } },
    ],
    expected: 'The item is deleted on both screens (tombstone kept). Turn on "show deleted" to see it.',
  },
  {
    id: 'insert-after-deleted',
    title: 'Insert after an item that was just deleted',
    problem: 'Alice deletes item "A". At the same time Bob adds "B" right after "A".',
    rule: 'Because deleted items stay as tombstones, Bob\'s operation can still find "A" as its anchor. If deletes removed items for real, Bob\'s insert would have nothing to attach to.',
    setup: (lab) => { lab.ctx.a = lab.act('alice', 'insert "A"', (r) => r.insertText(ROOT, 0, 'A')).id; },
    steps: [
      { who: 'alice', label: 'Alice deletes "A"', run: (l) => { l.act('alice', 'delete "A"', (r) => r.remove(l.ctx.a)); } },
      { who: 'bob', label: 'Bob inserts "B" after "A"', run: (l) => { l.act('bob', 'insert "B" after A', (r) => r.insertText(ROOT, 1, 'B')); } },
    ],
    expected: '"B" appears on both screens; "A" is a tombstone.',
  },
  {
    id: 'child-of-deleted',
    title: 'Add a sub-item under an item that was just deleted',
    problem: 'Alice deletes the parent "Project" while Bob adds a sub-task under it.',
    rule: 'The parent stays as a tombstone, so Bob\'s sub-task keeps a valid parent to attach to. Nothing is dropped and no pointer breaks: the sub-task is stored under the hidden parent on both copies.',
    setup: (lab) => { lab.ctx.p = lab.act('alice', 'insert "Project"', (r) => r.insertText(ROOT, 0, 'Project')).id; },
    steps: [
      { who: 'alice', label: 'Alice deletes "Project"', run: (l) => { l.act('alice', 'delete "Project"', (r) => r.remove(l.ctx.p)); } },
      { who: 'bob', label: 'Bob adds "Write report" under Project', run: (l) => { l.act('bob', 'add "Write report" under Project', (r) => r.insertText(childrenSeq(l.ctx.p), 0, 'Write report')); } },
    ],
    expected: 'The project is hidden on both screens; turn on "show deleted" to find the sub-task under it.',
  },
  {
    id: 'nested',
    title: 'Concurrent edits inside a nested list',
    problem: 'Both users add a sub-item under the same parent "Groceries" at the same time.',
    rule: 'A parent item owns its own child list. The same ordering rule applies inside every nested list, so nested structure merges exactly like a flat list.',
    setup: (lab) => { lab.ctx.p = lab.act('alice', 'insert "Groceries"', (r) => r.insertText(ROOT, 0, 'Groceries')).id; },
    steps: [
      { who: 'alice', label: 'Alice adds "Apples" under Groceries', run: (l) => { l.ctx.apples = l.act('alice', 'add "Apples" under Groceries', (r) => r.insertText(childrenSeq(l.ctx.p), 0, 'Apples')).id; } },
      { who: 'bob', label: 'Bob adds "Rice" under Groceries', run: (l) => { l.ctx.rice = l.act('bob', 'add "Rice" under Groceries', (r) => r.insertText(childrenSeq(l.ctx.p), 0, 'Rice')).id; } },
    ],
    expected: 'Both sub-items are present, in the same order on both screens.',
    explain: (l) => (l.ctx.apples && l.ctx.rice ? explainOrder({ label: '"Apples"', id: l.ctx.apples }, { label: '"Rice"', id: l.ctx.rice }, 'Inside a nested list the same rule applies: the higher ID goes first.') : null),
  },
  {
    id: 'row-vs-cell',
    title: 'Delete a table row while another user edits its cell',
    problem: 'Alice deletes row 1 of a table while Bob types a value into a cell of that row.',
    rule: 'Rows are tombstoned like list items, and cell values are stored separately by (row, column). Bob\'s write lands on the hidden row; both copies hold identical data and no error occurs.',
    setup: table,
    steps: [
      { who: 'alice', label: 'Alice deletes row 1', run: (l) => { l.act('alice', 'delete row 1', (r) => r.remove(l.ctx.r1)); } },
      { who: 'bob', label: 'Bob edits the cell in row 1', run: (l) => { l.act('bob', 'set cell (row 1, col 1) = "42"', (r) => r.setCell(l.ctx.g, l.ctx.r1, l.ctx.c1, '42')); } },
    ],
    expected: 'The row is gone on both screens; the cell value is kept in the tombstoned row (turn on "show deleted").',
  },
  {
    id: 'cell-lww',
    title: 'Two users write the same cell',
    problem: 'Alice types "10" and Bob types "20" into the same cell at the same time.',
    rule: 'A cell holds one value, so one write must win. Last-writer-wins: the write with the higher Lamport ID wins (counter first, then replica name as the tie-break). Every copy compares the same two IDs, so every copy picks the same winner.',
    setup: table,
    steps: [
      { who: 'alice', label: 'Alice writes "10" into the cell', run: (l) => { l.ctx.w10 = l.act('alice', 'set cell = "10"', (r) => r.setCell(l.ctx.g, l.ctx.r1, l.ctx.c1, '10')).id; } },
      { who: 'bob', label: 'Bob writes "20" into the same cell', run: (l) => { l.ctx.w20 = l.act('bob', 'set cell = "20"', (r) => r.setCell(l.ctx.g, l.ctx.r1, l.ctx.c1, '20')).id; } },
    ],
    expected: 'The same single value appears on both screens.',
    explain: (l) => (l.ctx.w10 && l.ctx.w20 ? explainOrder({ label: 'The write "10"', id: l.ctx.w10 }, { label: 'the write "20"', id: l.ctx.w20 }, 'The winning value is kept on every copy; the other write is overwritten.') : null),
  },
  {
    id: 'out-of-order',
    title: 'Operations arrive out of order',
    problem: 'Alice adds "First", then "Second" after it. The network delivers "Second" to Bob before "First".',
    rule: '"Second" says "put me after First", but Bob has never heard of First. Bob buffers the operation (pending) and applies it automatically as soon as First arrives.',
    setup: () => {},
    steps: [
      { who: 'alice', label: 'Alice adds "First"', run: (l) => { l.act('alice', 'insert "First"', (r) => r.insertText(ROOT, 0, 'First')); } },
      { who: 'alice', label: 'Alice adds "Second" after First', run: (l) => { l.act('alice', 'insert "Second" after First', (r) => r.insertText(ROOT, 1, 'Second')); } },
    ],
    expected: 'Use "Deliver all (reverse order)": Bob shows 1 pending operation in between, then both lists match.',
  },
  {
    id: 'duplicate',
    title: 'The network delivers an operation twice',
    problem: 'Messages can be retried by the network, so the same operation may arrive more than once.',
    rule: 'Every operation has a unique ID. A replica that has already seen the ID ignores the repeat, so applying an operation twice is the same as applying it once (idempotent).',
    setup: () => {},
    steps: [{ who: 'alice', label: 'Alice adds "Once"', run: (l) => { l.act('alice', 'insert "Once"', (r) => r.insertText(ROOT, 0, 'Once')); } }],
    expected: 'Click "Duplicate" on the message, then deliver both copies: Bob still shows one "Once".',
  },
  {
    id: 'offline',
    title: 'Offline editing, then reconnect',
    problem: 'Alice and Bob both edit while disconnected, making several changes each. Then both reconnect.',
    rule: 'While offline every change is just an operation waiting in a queue (the outbox). After reconnecting the queues are exchanged; because merging does not depend on order, both users end with the same document.',
    setup: (lab) => { lab.ctx.t = lab.act('alice', 'insert "Plan"', (r) => r.insertText(ROOT, 0, 'Plan')).id; },
    steps: [
      { who: 'alice', label: 'Alice (offline) adds "Alice 1"', run: (l) => { l.act('alice', 'insert "Alice 1"', (r) => r.insertText(ROOT, 1, 'Alice 1')); } },
      { who: 'alice', label: 'Alice (offline) edits "Plan"', run: (l) => { l.act('alice', 'set text to "Plan v2"', (r) => r.setText(l.ctx.t, 'Plan v2')); } },
      { who: 'bob', label: 'Bob (offline) adds "Bob 1"', run: (l) => { l.act('bob', 'insert "Bob 1"', (r) => r.insertText(ROOT, 1, 'Bob 1')); } },
      { who: 'bob', label: 'Bob (offline) edits "Plan"', run: (l) => { l.act('bob', 'set text to "Plan v3"', (r) => r.setText(l.ctx.t, 'Plan v3')); } },
    ],
    expected: 'After "Deliver all" both lists are identical; one of the two "Plan" texts wins (last writer wins).',
  },
];
