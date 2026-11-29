import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Badge, Callout, Card, HashSwatch, PageHeader, Stat, usePoll } from './ui';
import type { Settings } from './LiveEditor';

interface ClientInfo { socketId: string; replicaId: string; hash?: string; opCount?: number; pending?: number; rttMs?: number | null; reportedAt?: number }
interface ClientsRes { clients: ClientInfo[]; converged: boolean | null }
interface StateRes { opCount: number; lastSeq: number; stateHash: string }
interface Stats { opsAccepted: number }
const j = async <T,>(url: string): Promise<T> => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };

const C = 2 * Math.PI * 46;

/** Convergence ring: a full green ring with a check mark when all replicas are identical; a spinning amber arc while they differ. */
function Ring({ state }: { state: 'ok' | 'diverged' | 'wait' }) {
  const color = state === 'ok' ? '#2f855a' : state === 'diverged' ? '#f59e0b' : '#94a3b8';
  return (
    <svg width="120" height="120" viewBox="0 0 110 110" role="img" aria-label={state === 'ok' ? 'converged' : state === 'diverged' ? 'diverged' : 'waiting'}>
      <circle cx="55" cy="55" r="46" fill="none" stroke="#e2e8f0" strokeWidth="8" />
      <g transform="rotate(-90 55 55)">
        <motion.circle
          cx="55" cy="55" r="46" fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray={C}
          style={{ transformOrigin: '55px 55px' }}
          animate={{ stroke: color, strokeDashoffset: state === 'ok' ? 0 : state === 'diverged' ? C * 0.65 : C * 0.88, rotate: state === 'diverged' ? 360 : 0 }}
          transition={{ stroke: { duration: 0.4 }, strokeDashoffset: { duration: 0.8, ease: 'easeOut' }, rotate: state === 'diverged' ? { repeat: Infinity, duration: 1.4, ease: 'linear' } : { duration: 0.4 } }}
        />
      </g>
      {state === 'ok' && <motion.path d="M36 57l13 13 26-28" fill="none" stroke="#2f855a" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, delay: 0.3 }} />}
      {state === 'diverged' && <text x="55" y="61" textAnchor="middle" fontSize="22" fill="#f59e0b">≠</text>}
      {state === 'wait' && <text x="55" y="61" textAnchor="middle" fontSize="20" fill="#94a3b8">…</text>}
    </svg>
  );
}

/** FR11: convergence dashboard. Every client reports a SHA-256 fingerprint of its state; equal fingerprints mean converged. */
export function Dashboard({ settings }: { settings: Settings }) {
  const base = settings.serverUrl;
  const doc = encodeURIComponent(settings.docId);
  const { data: info, error } = usePoll(() => j<ClientsRes>(`${base}/api/docs/${doc}/clients`), 1000, [base, doc]);
  const { data: state } = usePoll(() => j<StateRes>(`${base}/api/docs/${doc}/state`), 1500, [base, doc]);
  const { data: stats } = usePoll(() => j<Stats>(`${base}/api/stats`), 1000, [base]);

  // ops/sec from the server counter
  const samples = useRef<{ t: number; n: number }[]>([]);
  const [rate, setRate] = useState(0);
  useEffect(() => {
    if (!stats) return;
    samples.current.push({ t: Date.now(), n: stats.opsAccepted });
    samples.current = samples.current.slice(-6);
    const a = samples.current[0], b = samples.current[samples.current.length - 1];
    setRate(b.t > a.t ? ((b.n - a.n) / (b.t - a.t)) * 1000 : 0);
  }, [stats]);

  // approximate time to converge after a divergence (polling resolution = 1 s)
  const divergedAt = useRef<number | null>(null);
  const [lastConv, setLastConv] = useState<number | null>(null);
  useEffect(() => {
    if (info?.converged === false && divergedAt.current == null) divergedAt.current = Date.now();
    if (info?.converged === true && divergedAt.current != null) { setLastConv(Date.now() - divergedAt.current); divergedAt.current = null; }
  }, [info?.converged]);

  if (error && !info) return <Callout tone="amber" title="Server not reachable">Start the server with <code className="mono">npm start</code>. ({error})</Callout>;
  const clients = info?.clients ?? [];
  const maxRtt = Math.max(1, ...clients.map((c) => c.rttMs ?? 0));
  const ring = info?.converged == null ? 'wait' : info.converged ? 'ok' : 'diverged';

  return (
    <div className="space-y-5">
      <PageHeader title="Convergence Dashboard" />
      <div className="grid gap-5 md:grid-cols-[auto_1fr]">
        <Card reveal={false} className="flex items-center justify-center">
          <div className="flex flex-col items-center gap-2">
            <Ring state={ring} />
            <div>
              {ring === 'wait' && <Badge tone="gray">waiting for 2+ clients</Badge>}
              {ring === 'ok' && <Badge tone="green">CONVERGED ✓</Badge>}
              {ring === 'diverged' && <Badge tone="amber">DIVERGED (syncing)</Badge>}
            </div>
          </div>
        </Card>
        <div className="grid grid-cols-2 content-start gap-3 md:grid-cols-3">
          <Stat label="Throughput" value={`${rate.toFixed(1)} ops/s`} hint="accepted by the server (5 s window)" />
          <Stat label="Last convergence took" value={lastConv == null ? '-' : `~${(lastConv / 1000).toFixed(1)} s`} hint="after a divergence (1 s resolution)" />
          <div className="rounded border border-slate-200 bg-white px-3 py-2">
            <div className="text-[11px] uppercase tracking-wide text-slate-500">Server log</div>
            <div className="mono text-lg font-semibold text-slate-900">{state ? `${state.opCount} ops` : '-'}</div>
            <div className="text-[11px] text-slate-400"><HashSwatch hash={state?.stateHash} label="server" /></div>
          </div>
        </div>
      </div>
      <Card title={`Clients in document "${settings.docId}"`} subtitle="live, from the clients' own reports" reveal={false}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Replica</th><th>Ops known</th><th>Outbox</th><th>Avg ack time</th><th>State fingerprint</th><th>Matches server log</th></tr></thead>
          <tbody>
            {clients.length === 0 && <tr><td colSpan={6} className="py-3 text-slate-400">No clients reporting. Open the Live Editor tab.</td></tr>}
            <AnimatePresence initial={false}>
              {clients.map((c) => {
                const match = !!state && c.hash === state.stateHash;
                return (
                  <motion.tr key={c.socketId} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="border-t border-slate-100">
                    <td className="mono py-2">{c.replicaId}</td>
                    <td className="mono">{c.opCount ?? '-'}</td>
                    <td className="mono">{c.pending ? <span className="text-red-600">{c.pending}</span> : 0}</td>
                    <td className="w-48">
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded bg-slate-100"><motion.div className="h-2 rounded bg-brand" animate={{ width: `${((c.rttMs ?? 0) / maxRtt) * 100}%` }} transition={{ duration: 0.2, ease: 'easeOut' }} /></div>
                        <span className="mono text-xs">{c.rttMs == null ? '-' : `${c.rttMs.toFixed(1)} ms`}</span>
                      </div>
                    </td>
                    <td><HashSwatch hash={c.hash} /></td>
                    <td>{c.hash ? (match ? <Badge tone="green">yes</Badge> : <Badge tone="amber">not yet</Badge>) : '-'}</td>
                  </motion.tr>
                );
              })}
            </AnimatePresence>
          </tbody>
        </table>
      </Card>
    </div>
  );
}
