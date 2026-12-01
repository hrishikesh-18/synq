import type { OpId } from './ids';

/** Kinds of elements that live inside sequences. */
export type Kind = 'text' | 'grid' | 'row' | 'col';

/** Key of the top-level list. Element ids always contain "@", so they never collide with it. */
export const ROOT = 'root';
/** Nested list of an item lives in the sequence keyed by the item's own id. */
export const childrenSeq = (itemId: OpId): string => itemId;
export const rowsSeq = (gridId: OpId): string => `${gridId}#rows`;
export const colsSeq = (gridId: OpId): string => `${gridId}#cols`;
export const cellKey = (gridId: OpId, rowId: OpId, colId: OpId): string =>
  `${gridId}|${rowId}|${colId}`;

/** Insert an element into a sequence, right after `origin` (null = at the head). */
export interface InsertOp {
  t: 'ins';
  id: OpId;
  seq: string;
  origin: OpId | null;
  kind: Kind;
  text?: string;
}
/** Tombstone-delete the element `target`. */
export interface DeleteOp {
  t: 'del';
  id: OpId;
  target: OpId;
}
/** Restore a tombstoned element (undo of a delete). Deleted-ness is a last-writer-wins flag: del and res race by op id. */
export interface RestoreOp {
  t: 'res';
  id: OpId;
  target: OpId;
}
/** Last-writer-wins assignment of an item's text. */
export interface TextOp {
  t: 'txt';
  id: OpId;
  target: OpId;
  text: string;
}
/** Last-writer-wins assignment of a grid cell. */
export interface CellOp {
  t: 'cell';
  id: OpId;
  grid: OpId;
  row: OpId;
  col: OpId;
  value: string;
}
export type Op = InsertOp | DeleteOp | RestoreOp | TextOp | CellOp;

/** 'applied' = integrated now, 'pending' = buffered until its dependency arrives, 'duplicate' = already seen. */
export type ApplyResult = 'applied' | 'pending' | 'duplicate';

export interface ElementInfo {
  id: OpId;
  seq: string;
  kind: Kind;
  deleted: boolean;
}

export interface GridView {
  cols: OpId[];
  rows: { id: OpId; cells: string[] }[];
}
export interface ViewNode {
  id: OpId;
  kind: 'text' | 'grid';
  text: string;
  children: ViewNode[];
  grid?: GridView;
}

/** Like GridView but includes tombstoned rows/columns (for debugging and teaching views). */
export interface FullGridView {
  cols: { id: OpId; deleted: boolean }[];
  rows: { id: OpId; deleted: boolean; cells: string[] }[];
}
/** Like ViewNode but includes tombstones and the origin each element was inserted after. */
export interface FullNode {
  id: OpId;
  kind: 'text' | 'grid';
  text: string;
  deleted: boolean;
  origin: OpId | null;
  children: FullNode[];
  grid?: FullGridView;
}
