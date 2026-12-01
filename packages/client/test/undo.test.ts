import { describe, expect, it } from 'vitest';
import { Replica, ROOT } from '@synq/crdt';
import { actionsFor } from '../src/lib/actions';
import { MemoryPersist } from '../src/lib/persist';
import { SyncClient } from '../src/lib/syncClient';

const make = (id = 'u1-s0') => new SyncClient({ url: 'http://x', docId: 'd', replicaId: id, store: new MemoryPersist(), reportEveryMs: 0 });
const settle = () => new Promise((r) => setTimeout(r, 5));
const texts = (c: SyncClient) => c.replica.view().map((n) => n.text);

describe('undo / redo (per user, as real operations)', () => {
  it('undoes and redoes adding, editing and deleting an item', async () => {
    const c = make();
    const a = actionsFor(c);
    a.addItem(ROOT, 0); await settle();
    const id = c.replica.view()[0].id;
    a.setText(id, 'Hello'); await settle();
    a.remove(id); await settle();
    expect(texts(c)).toEqual([]);
    await c.undo(); expect(texts(c)).toEqual(['Hello']);
    await c.undo(); expect(texts(c)).toEqual(['New item']);
    await c.undo(); expect(texts(c)).toEqual([]);
    await c.redo(); expect(texts(c)).toEqual(['New item']);
    await c.redo(); expect(texts(c)).toEqual(['Hello']);
    await c.redo(); expect(texts(c)).toEqual([]);
    expect(c.canRedo).toBe(false);
  });

  it('a new action clears the redo stack', async () => {
    const c = make();
    const a = actionsFor(c);
    a.addItem(ROOT, 0); await settle();
    await c.undo();
    expect(c.canRedo).toBe(true);
    a.addItem(ROOT, 0); await settle();
    expect(c.canRedo).toBe(false);
  });

  it('undo of a table cell edit restores the previous value; table undo removes the whole table', async () => {
    const c = make();
    const a = actionsFor(c);
    a.addGrid(ROOT, 0); await settle();
    const g = c.replica.view()[0];
    const [row, col] = [g.grid!.rows[0].id, g.grid!.cols[0]];
    a.setCell(g.id, row, col, 'A'); await settle();
    a.setCell(g.id, row, col, 'B'); await settle();
    const cell = () => c.replica.view()[0].grid!.rows[0].cells[0];
    expect(cell()).toBe('B');
    await c.undo(); expect(cell()).toBe('A');
    await c.undo(); expect(cell()).toBe('');
    await c.undo(); expect(c.replica.view()).toHaveLength(0);
  });

  it('undo only reverts your own actions; other people\'s edits stay', async () => {
    const me = make('u1-s0');
    const a = actionsFor(me);
    a.addItem(ROOT, 0); await settle();
    const other = new Replica('u2-s0');
    other.applyAll(me.replica.log);
    me.replica.apply(other.insertText(ROOT, 1, 'from someone else'));
    await me.undo();
    expect(texts(me)).toEqual(['from someone else']);
  });

  it('moves an item with its children between parents, and undo puts it back', async () => {
    const c = make();
    const a = actionsFor(c);
    a.addItem(ROOT, 0); await settle();
    a.addItem(ROOT, 1); await settle();
    const [p, q] = c.replica.view();
    a.setText(p.id, 'P'); a.setText(q.id, 'Q'); await settle();
    a.addChild(q.id); await settle();
    // indent Q under P (move Q, with its child, into P's list)
    a.move!(q.id, p.id, 0); await settle();
    const tree = () => c.replica.view().map((n) => ({ t: n.text, kids: n.children.map((k) => ({ t: k.text, kids: k.children.length })) }));
    expect(tree()).toEqual([{ t: 'P', kids: [{ t: 'Q', kids: 1 }] }]);
    await c.undo();
    expect(tree()).toEqual([{ t: 'P', kids: [] }, { t: 'Q', kids: [{ t: 'New sub-item', kids: 0 }] }].map((x: any) => ({ t: x.t, kids: x.kids })));
    await c.redo();
    expect(tree()).toEqual([{ t: 'P', kids: [{ t: 'Q', kids: 1 }] }]);
  });

  it('move down reorders siblings; moves a table too', async () => {
    const c = make();
    const a = actionsFor(c);
    a.addItem(ROOT, 0); await settle();
    a.addItem(ROOT, 1); await settle();
    const [x, y] = c.replica.view();
    a.setText(x.id, 'X'); a.setText(y.id, 'Y'); await settle();
    a.move!(x.id, ROOT, 2); await settle(); // move X after Y
    expect(texts(c)).toEqual(['Y', 'X']);
    a.addGrid(ROOT, 2); await settle();
    const grid = c.replica.view()[2];
    a.setCell(grid.id, grid.grid!.rows[0].id, grid.grid!.cols[0], 'cell'); await settle();
    a.move!(grid.id, ROOT, 0); await settle();
    const moved = c.replica.view()[0];
    expect(moved.kind).toBe('grid');
    expect(moved.grid!.rows[0].cells[0]).toBe('cell');
    expect(moved.grid!.rows).toHaveLength(2);
  });

  it('undo operations sync like any others: two replicas converge afterwards', async () => {
    const c = make('u1-s0');
    const a = actionsFor(c);
    a.addItem(ROOT, 0); await settle();
    a.addItem(ROOT, 1); await settle();
    await c.undo();
    const peer = new Replica('u2-s0');
    peer.applyAll(c.replica.log);
    expect(peer.stateHash()).toBe(c.replica.stateHash());
  });
});
