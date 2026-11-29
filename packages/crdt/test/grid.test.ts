import { describe, expect, it } from 'vitest';
import { Replica, ROOT } from '../src';
import { syncAll } from './helpers';

function gridWithAB() {
  const a = new Replica('a');
  const b = new Replica('b');
  const g = a.insertGrid(ROOT, 0);
  const r1 = a.addRow(g.id, 0);
  const c1 = a.addCol(g.id, 0);
  const c2 = a.addCol(g.id, 1);
  b.applyAll(a.log);
  return { a, b, g: g.id, r1: r1.id, c1: c1.id, c2: c2.id };
}

describe('grid / table', () => {
  it('renders rows x cols with cell values', () => {
    const { a, g, r1, c1, c2 } = gridWithAB();
    a.setCell(g, r1, c1, 'hello');
    a.setCell(g, r1, c2, 'world');
    const grid = a.view()[0].grid!;
    expect(grid.cols).toHaveLength(2);
    expect(grid.rows).toHaveLength(1);
    expect(grid.rows[0].cells).toEqual(['hello', 'world']);
  });

  it('concurrent writes to the same cell converge (LWW)', () => {
    const { a, b, g, r1, c1 } = gridWithAB();
    a.setCell(g, r1, c1, 'from-a');
    b.setCell(g, r1, c1, 'from-b');
    syncAll([a, b]);
    expect(a.view()[0].grid!.rows[0].cells[0]).toBe(b.view()[0].grid!.rows[0].cells[0]);
    expect(a.debugState()).toBe(b.debugState());
  });

  it('concurrent writes to different cells are both kept', () => {
    const { a, b, g, r1, c1, c2 } = gridWithAB();
    a.setCell(g, r1, c1, 'A');
    b.setCell(g, r1, c2, 'B');
    syncAll([a, b]);
    expect(a.view()[0].grid!.rows[0].cells).toEqual(['A', 'B']);
    expect(b.view()[0].grid!.rows[0].cells).toEqual(['A', 'B']);
  });

  it('concurrent row inserts both survive; concurrent row-add + cell edit converge', () => {
    const { a, b, g, r1, c1 } = gridWithAB();
    a.addRow(g, 1);
    b.addRow(g, 1);
    a.setCell(g, r1, c1, 'edit');
    syncAll([a, b]);
    expect(a.view()[0].grid!.rows).toHaveLength(3);
    expect(a.debugState()).toBe(b.debugState());
  });

  it('deleting a row while another user edits one of its cells: row stays deleted, no crash', () => {
    const { a, b, g, r1, c1 } = gridWithAB();
    a.remove(r1);
    b.setCell(g, r1, c1, 'late edit');
    syncAll([a, b]);
    expect(a.view()[0].grid!.rows).toHaveLength(0);
    expect(a.debugState()).toBe(b.debugState());
  });

  it('deleting a column removes it from every row', () => {
    const { a, g, r1, c1, c2 } = gridWithAB();
    a.setCell(g, r1, c1, 'x');
    a.setCell(g, r1, c2, 'y');
    a.remove(c1);
    const grid = a.view()[0].grid!;
    expect(grid.cols).toHaveLength(1);
    expect(grid.rows[0].cells).toEqual(['y']);
  });
});
