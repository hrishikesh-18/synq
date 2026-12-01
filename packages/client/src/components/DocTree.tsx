import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import type { FullNode } from '@synq/crdt';
import { Btn } from './ui';

/** Everything the editor can do to a document. Each method turns into one CRDT operation. */
export interface DocActions {
  addItem(seq: string, index: number): void;
  addChild(itemId: string): void;
  addGrid(seq: string, index: number): void;
  setText(id: string, text: string): void;
  remove(id: string): void;
  addRow(gridId: string, index: number): void;
  addCol(gridId: string, index: number): void;
  setCell(gridId: string, rowId: string, colId: string, value: string): void;
  /** Tell the other users what this user is editing (item id or "grid|row|col"), or null. */
  cursor?(id: string | null): void;
  /** Move an item (and everything inside it) to position `index` of the list `seq`. */
  move?(id: string, seq: string, index: number): void;
}

/** item or cell id -> names of the other users who are editing it right now */
export type Cursors = Record<string, string[]>;
export const cellKey = (g: string, r: string, c: string) => `${g}|${r}|${c}`;

interface TreeProps { nodes: FullNode[]; seq: string; showIds: boolean; showDeleted: boolean; actions?: DocActions; cursors?: Cursors; /** the list that contains this list's owner item, and the owner's position in it (for "outdent") */ outer?: { seq: string; index: number } }

const Chip = ({ children, tone = 'slate' }: { children: string; tone?: 'slate' | 'red' }) => (
  <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={`mono rounded px-1 text-[10px] ${tone === 'red' ? 'bg-red-50 text-red-600' : 'bg-slate-100 text-slate-500'}`}>{children}</motion.span>
);
const Peers = ({ names }: { names?: string[] }) => (
  <AnimatePresence>
    {names?.length ? <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="rounded-sm bg-slate-100 px-1.5 text-[10px] font-medium text-slate-700" title="Another user is editing this right now">✎ {names.join(', ')}</motion.span> : null}
  </AnimatePresence>
);

/** Highlights something briefly (yellow glow) whenever `trigger` changes after the first render. */
function useFlash(trigger: unknown) {
  const controls = useAnimationControls();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    void controls.start({ backgroundColor: ['rgba(250,204,21,0.55)', 'rgba(250,204,21,0)'], transition: { duration: 1.2, ease: 'easeOut' } });
  }, [trigger, controls]);
  return controls;
}

function EditableText({ value, onCommit, onFocusChange, className = '', placeholder, peer }: { value: string; onCommit: (v: string) => void; onFocusChange?: (f: boolean) => void; className?: string; placeholder?: string; peer?: boolean }) {
  const [v, setV] = useState(value);
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setV(value); }, [value, focus]);
  const flash = useFlash(value);
  const commit = () => { setFocus(false); onFocusChange?.(false); if (v !== value) onCommit(v); };
  return (
    <motion.span animate={flash} className="inline-flex rounded">
      <input
        value={v}
        placeholder={placeholder}
        onFocus={() => { setFocus(true); onFocusChange?.(true); }}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        className={`min-w-0 rounded border bg-transparent px-1 py-0.5 text-sm transition-colors hover:border-slate-200 focus:border-brand focus:bg-white focus:outline-none ${peer ? 'border-blue-400 bg-slate-50' : 'border-transparent'} ${className}`}
      />
    </motion.span>
  );
}

function ReadText({ value, deleted }: { value: string; deleted?: boolean }) {
  const flash = useFlash(value);
  return (
    <motion.span animate={flash} className={`rounded px-1 text-sm transition-colors ${deleted ? 'text-red-500 line-through decoration-2' : ''}`}>
      {value || <i className="text-slate-400">(empty)</i>}
    </motion.span>
  );
}

/** Renders a document (nested lists and tables). With `actions` it is editable; without, read-only. */
export function DocTree({ nodes, seq, showIds, showDeleted, actions, cursors, outer }: TreeProps) {
  const visible = nodes.filter((n) => !n.deleted);
  const shown = showDeleted ? nodes : visible;
  return (
    <div>
      <ul className="space-y-0.5">
        <AnimatePresence initial={false}>
          {shown.map((n) => {
            const idx = visible.indexOf(n);
            return (
              <motion.li
                key={n.id}
                layout="position"
                initial={{ opacity: 0, y: 0 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
              >
                {n.kind === 'text' ? (
                  <div className={`group flex flex-wrap items-center gap-1.5 ${n.deleted ? 'opacity-70' : ''}`}>
                    <span className="text-slate-400">•</span>
                    {actions && !n.deleted ? (
                      <EditableText value={n.text} onCommit={(t) => actions.setText(n.id, t)} onFocusChange={(f) => actions.cursor?.(f ? n.id : null)} peer={!!cursors?.[n.id]} className="w-48 max-w-full" placeholder="(empty)" />
                    ) : (
                      <ReadText value={n.text} deleted={n.deleted} />
                    )}
                    <Peers names={cursors?.[n.id]} />
                    {showIds && <Chip>{n.id}</Chip>}
                    {showIds && <Chip>{`after ${n.origin ?? 'start'}`}</Chip>}
                    {n.deleted && <Chip tone="red">tombstone</Chip>}
                    {actions && !n.deleted && (
                      <span className="flex gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                        <Btn tone="ghost" title="Add an item below" onClick={() => actions.addItem(seq, idx + 1)}>+ item</Btn>
                        <Btn tone="ghost" title="Add a nested sub-item" onClick={() => actions.addChild(n.id)}>+ child</Btn>
                        {actions.move && idx > 0 && <Btn tone="ghost" title="Move up" onClick={() => actions.move!(n.id, seq, idx - 1)}>↑</Btn>}
                        {actions.move && idx < visible.length - 1 && <Btn tone="ghost" title="Move down" onClick={() => actions.move!(n.id, seq, idx + 2)}>↓</Btn>}
                        {actions.move && idx > 0 && visible[idx - 1].kind === 'text' && <Btn tone="ghost" title="Indent: make this a sub-item of the item above" onClick={() => actions.move!(n.id, visible[idx - 1].id, visible[idx - 1].children.filter((c) => !c.deleted).length)}>→</Btn>}
                        {actions.move && outer && <Btn tone="ghost" title="Outdent: move out of its parent" onClick={() => actions.move!(n.id, outer.seq, outer.index + 1)}>←</Btn>}
                        <Btn tone="ghost" title="Delete (can be undone)" onClick={() => actions.remove(n.id)}>delete</Btn>
                      </span>
                    )}
                  </div>
                ) : (
                  <GridView node={n} showIds={showIds} showDeleted={showDeleted} actions={actions} cursors={cursors} />
                )}
                {n.kind === 'text' && n.children.length > 0 && (
                  <div className="ml-5 border-l-2 border-slate-200 pl-2">
                    <DocTree nodes={n.children} seq={n.id} showIds={showIds} showDeleted={showDeleted} actions={actions} cursors={cursors} outer={{ seq, index: idx }} />
                  </div>
                )}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {actions && (
        <div className="mt-2 flex gap-2">
          <Btn onClick={() => actions.addItem(seq, visible.length)}>+ Add item</Btn>
          {seq === 'root' && <Btn onClick={() => actions.addGrid(seq, visible.length)}>+ Add table</Btn>}
        </div>
      )}
    </div>
  );
}

function Cell({ value, locked, deleted, editable, onCommit, onFocusChange, peer, names }: { value: string; locked: boolean; deleted: boolean; editable: boolean; onCommit: (v: string) => void; onFocusChange: (f: boolean) => void; peer: boolean; names?: string[] }) {
  const flash = useFlash(value);
  if (editable && !locked) {
    return <div className="flex items-center gap-1"><EditableText value={value} onCommit={onCommit} onFocusChange={onFocusChange} peer={peer} className="w-24" /><Peers names={names} /></div>;
  }
  return <motion.span animate={flash} className={`rounded px-1 text-sm ${deleted ? 'text-red-500' : ''}`}>{value}</motion.span>;
}

function GridView({ node, showIds, showDeleted, actions, cursors }: { node: FullNode; showIds: boolean; showDeleted: boolean; actions?: DocActions; cursors?: Cursors }) {
  const g = node.grid!;
  const cols = g.cols.map((c, i) => ({ ...c, i })).filter((c) => showDeleted || !c.deleted);
  const rows = g.rows.filter((r) => showDeleted || !r.deleted);
  const visRows = g.rows.filter((r) => !r.deleted).length;
  const visCols = g.cols.filter((c) => !c.deleted).length;
  return (
    <div className={`my-1 inline-block max-w-full overflow-x-auto rounded border border-slate-200 bg-white ${node.deleted ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-2 py-1 text-xs text-slate-500">
        <span className="font-medium text-slate-700">Table</span>
        {showIds && <Chip>{node.id}</Chip>}
        {node.deleted && <Chip tone="red">tombstone</Chip>}
        {actions && !node.deleted && (
          <span className="ml-auto flex gap-1">
            <Btn tone="ghost" onClick={() => actions.addRow(node.id, visRows)}>+ row</Btn>
            <Btn tone="ghost" onClick={() => actions.addCol(node.id, visCols)}>+ column</Btn>
            <Btn tone="ghost" onClick={() => actions.remove(node.id)}>delete table</Btn>
          </span>
        )}
      </div>
      <table className="text-sm">
        <thead>
          <tr>
            <th className="w-6" />
            {cols.map((c, n) => (
              <th key={c.id} className={`border-l border-slate-100 px-2 py-1 text-left text-xs font-medium ${c.deleted ? 'text-red-500 line-through' : 'text-slate-500'}`}>
                <div className="flex items-center gap-1">
                  <span>Col {n + 1}</span>
                  {showIds && <Chip>{c.id}</Chip>}
                  {actions && !c.deleted && !node.deleted && <button className="text-slate-300 hover:text-red-500" title="Delete column" onClick={() => actions.remove(c.id)}>×</button>}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            <tr key={r.id} className={r.deleted ? 'bg-red-50/40' : ''}>
              <td className="px-1 text-[11px] text-slate-400">
                <div className="flex items-center gap-1">
                  <span>{n + 1}</span>
                  {showIds && <Chip>{r.id}</Chip>}
                  {r.deleted && <Chip tone="red">tombstone</Chip>}
                  {actions && !r.deleted && !node.deleted && <button className="text-slate-300 hover:text-red-500" title="Delete row" onClick={() => actions.remove(r.id)}>×</button>}
                </div>
              </td>
              {cols.map((c) => {
                const key = cellKey(node.id, r.id, c.id);
                return (
                  <td key={c.id} className="border-l border-t border-slate-100 px-1">
                    <Cell
                      value={r.cells[c.i] ?? ''}
                      locked={r.deleted || c.deleted || node.deleted}
                      deleted={r.deleted || c.deleted}
                      editable={!!actions}
                      onCommit={(v) => actions?.setCell(node.id, r.id, c.id, v)}
                      onFocusChange={(f) => actions?.cursor?.(f ? key : null)}
                      peer={!!cursors?.[key]}
                      names={cursors?.[key]}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={cols.length + 1} className="px-3 py-2 text-xs text-slate-400">no rows yet</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
