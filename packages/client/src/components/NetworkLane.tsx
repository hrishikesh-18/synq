import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { SyncClient } from '../lib/syncClient';
import { displayName } from '../lib/syncClient';
import { Dot } from './ui';

interface Particle { id: number; seg: 0 | 1; dir: 1 | -1; delay: number; color: string }
let nextId = 1;

/**
 * Live picture of the system: Alice <-> Server <-> Bob.
 * Every time a client's edit is accepted by the server, a glowing packet travels to the server and then on to the other client.
 */
export function NetworkLane({ a, b }: { a: SyncClient; b: SyncClient }) {
  useSyncExternalStore(a.subscribe, a.getVersion);
  useSyncExternalStore(b.subscribe, b.getVersion);
  const [parts, setParts] = useState<Particle[]>([]);
  const prev = useRef({ a: a.acked, b: b.acked });

  useEffect(() => {
    const add: Particle[] = [];
    if (a.acked > prev.current.a) {
      add.push({ id: nextId++, seg: 0, dir: 1, delay: 0, color: '#0f62fe' });
      if (b.status === 'online') add.push({ id: nextId++, seg: 1, dir: 1, delay: 0.75, color: '#0f62fe' });
    }
    if (b.acked > prev.current.b) {
      add.push({ id: nextId++, seg: 1, dir: -1, delay: 0, color: '#0f62fe' });
      if (a.status === 'online') add.push({ id: nextId++, seg: 0, dir: -1, delay: 0.75, color: '#0f62fe' });
    }
    prev.current = { a: a.acked, b: b.acked };
    if (add.length) setParts((p) => [...p, ...add]);
  }, [a.acked, b.acked, a.status, b.status]);

  const remove = (id: number) => setParts((p) => p.filter((x) => x.id !== id));
  const seg = (client: SyncClient, idx: 0 | 1) => {
    const online = client.status === 'online';
    return (
      <div className="relative mx-1 h-10 flex-1">
        <div className={`absolute left-0 right-0 top-1/2 -translate-y-1/2 ${online ? 'h-px bg-slate-300' : 'border-t border-dashed border-red-400'}`} />
        {!online && <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white px-1.5 text-[10px] font-medium text-red-600">offline</span>}
        <AnimatePresence>
          {parts.filter((p) => p.seg === idx).map((p) => (
            <motion.span
              key={p.id}
              className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ background: p.color }}
              initial={{ left: p.dir > 0 ? '0%' : '100%', opacity: 0 }}
              animate={{ left: p.dir > 0 ? '100%' : '0%', opacity: [0, 1, 1, 0], }}
              transition={{ duration: 0.75, delay: p.delay, ease: 'linear', times: [0, 0.15, 0.85, 1] }}
              onAnimationComplete={() => remove(p.id)}
            />
          ))}
        </AnimatePresence>
      </div>
    );
  };

  const node = (label: string, sub: string, grad: string, tone: 'green' | 'amber' | 'red') => (
    <div className="flex w-24 flex-col items-center gap-1">
      <div className={`relative flex h-10 w-10 items-center justify-center rounded border border-slate-300 bg-slate-50 text-sm font-semibold text-slate-800`}>
        {label[0]}
        <span className="absolute -right-1 -top-1"><Dot tone={tone} /></span>
      </div>
      <div className="text-xs font-medium text-slate-700">{label}</div>
      <div className="mono text-[10px] text-slate-400">{sub}</div>
    </div>
  );
  const tone = (c: SyncClient) => (c.status === 'online' ? 'green' : c.status === 'connecting' ? 'amber' : 'red');

  return (
    <div className="flex items-center rounded-md border border-slate-200 bg-white px-4 py-3">
      {node(displayName(a.opts.replicaId).replace(/^./, (c) => c.toUpperCase()), `outbox ${a.outbox.length}`, '', tone(a))}
      {seg(a, 0)}
      <div className="flex w-28 flex-col items-center gap-1">
        <div className="flex h-10 w-10 items-center justify-center rounded border border-slate-400 bg-slate-100 text-[11px] font-semibold text-slate-800">LOG</div>
        <div className="text-xs font-medium text-slate-700">Server</div>
        <div className="mono text-[10px] text-slate-400">log #{Math.max(a.lastSeq, b.lastSeq)}</div>
      </div>
      {seg(b, 1)}
      {node(displayName(b.opts.replicaId).replace(/^./, (c) => c.toUpperCase()), `outbox ${b.outbox.length}`, '', tone(b))}
    </div>
  );
}
