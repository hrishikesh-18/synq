import { type OpId, type Op, type Replica, type ViewNode } from '@synq/crdt';
import type { DocActions } from '../components/DocTree';
import type { SyncClient } from './syncClient';


/** Finds an item in the rendered tree (visible items only). */
function findNode(nodes: ViewNode[], id: OpId): ViewNode | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = findNode(n.children, id);
    if (hit) return hit;
  }
  return undefined;
}

/** Copies an item with everything inside it (children, table rows, columns, cells) into another place. Returns the new operations. */
function cloneInto(r: Replica, node: ViewNode, seq: string, index: number, out: Op[]): OpId {
  if (node.kind === 'grid' && node.grid) {
    const g = r.insertGrid(seq, index);
    out.push(g);
    if (node.text) out.push(r.setText(g.id, node.text));
    const cols = node.grid.cols.map((_, i) => { const c = r.addCol(g.id, i); out.push(c); return c.id; });
    node.grid.rows.forEach((row, ri) => {
      const rr = r.addRow(g.id, ri);
      out.push(rr);
      row.cells.forEach((v, ci) => { if (v) out.push(r.setCell(g.id, rr.id, cols[ci], v)); });
    });
    return g.id;
  }
  const t = r.insertText(seq, index, node.text);
  out.push(t);
  node.children.forEach((c, i) => cloneInto(r, c, t.id, i, out));
  return t.id;
}

/**
 * The editor's actions for one user. Every action is an undoable CRDT operation (or a few operations):
 * undo/redo only touches what THIS user did, and are themselves ordinary operations that sync to everyone.
 */
export function actionsFor(client: SyncClient): DocActions {
  const del = (id: OpId, label: string) =>
    client.act((r) => [r.remove(id)], () => ({ label, undo: (r) => [r.restore(id)], redo: (r) => [r.remove(id)] }));

  return {
    addItem: (seq, index) =>
      void client.act((r) => [r.insertText(seq, index, 'New item')], (ops) => ({ label: 'add item', undo: (r) => [r.remove(ops[0].id)], redo: (r) => [r.restore(ops[0].id)] })),
    addChild: (id) =>
      void client.act((r) => [r.insertText(id, r.visibleIds(id).length, 'New sub-item')], (ops) => ({ label: 'add sub-item', undo: (r) => [r.remove(ops[0].id)], redo: (r) => [r.restore(ops[0].id)] })),
    addGrid: (seq, index) =>
      void client.act(
        (r) => {
          const g = r.insertGrid(seq, index);
          return [g, r.addCol(g.id, 0), r.addCol(g.id, 1), r.addRow(g.id, 0), r.addRow(g.id, 1)];
        },
        (ops) => ({ label: 'add table', undo: (r) => [r.remove(ops[0].id)], redo: (r) => [r.restore(ops[0].id)] }),
      ),
    setText: (id, text) => {
      const prev = client.replica.getText(id);
      void client.act((r) => [r.setText(id, text)], () => ({ label: 'edit text', undo: (r) => [r.setText(id, prev)], redo: (r) => [r.setText(id, text)] }));
    },
    remove: (id) => void del(id, 'delete'),
    addRow: (g, index) =>
      void client.act((r) => [r.addRow(g, index)], (ops) => ({ label: 'add row', undo: (r) => [r.remove(ops[0].id)], redo: (r) => [r.restore(ops[0].id)] })),
    addCol: (g, index) =>
      void client.act((r) => [r.addCol(g, index)], (ops) => ({ label: 'add column', undo: (r) => [r.remove(ops[0].id)], redo: (r) => [r.restore(ops[0].id)] })),
    setCell: (g, row, col, v) => {
      const prev = client.replica.getCell(g, row, col);
      void client.act((r) => [r.setCell(g, row, col, v)], () => ({ label: 'edit cell', undo: (r) => [r.setCell(g, row, col, prev)], redo: (r) => [r.setCell(g, row, col, v)] }));
    },
    cursor: (id) => client.setCursor(id),
    /**
     * Move an item (with everything inside it) to another list or position. A move is a copy at the new place plus a
     * tombstone of the old one, written as one group of operations, so it is atomic for undo.
     */
    move: (id, toSeq, toIndex) => {
      const node = findNode(client.replica.view(), id);
      if (!node) return;
      void client.act(
        (r) => {
          const out: Op[] = [];
          const copy = cloneInto(r, node, toSeq, toIndex, out);
          out.push(r.remove(id));
          copyIds.set(out, copy);
          return out;
        },
        (ops) => {
          const copy = copyIds.get(ops)!;
          return {
            label: 'move',
            undo: (r) => [r.restore(id), r.remove(copy)],
            redo: (r) => [r.remove(id), r.restore(copy)],
          };
        },
      );
    },
  };
}

// act() hands the created ops back to the entry builder; this links them to the id of the new copy.
const copyIds = new WeakMap<Op[], OpId>();
