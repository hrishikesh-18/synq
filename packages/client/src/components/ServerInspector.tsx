import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import { Replica, ROOT, type Op } from '@synq/crdt';
import { describe } from '../lib/syncClient';
import { AnimatedNumber, Badge, Btn, Callout, Card, PageHeader, Stat, Toggle, usePoll, HashSwatch } from './ui';
import { DocTree } from './DocTree';
import type { Settings } from './LiveEditor';

interface Stats { opsAccepted: number; opsDuplicate: number; opsRejected: number; rejectReasons: Record<string, number>; joins: number; historyOpsSent: number; broadcasts: number; uptimeSec: number; connectedClients: number }
interface ServerEvent { id: number; at: number; kind: string; docId?: string; replica?: string; opId?: string; opType?: string; seq?: number; reason?: string; detail?: string }
interface StoredOp { seq: number; op: Op; receivedAt: number }

const j = async <T,>(url: string): Promise<T> => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
const KIND_STYLE: Record<string, string> = { connect: 'text-slate-500', join: 'text-blue-700', leave: 'text-slate-500', op: 'text-emerald-700', duplicate: 'text-amber-700', reject: 'text-red-600' };
const KIND_LABEL: Record<string, string> = { connect: 'CONNECT', join: 'JOIN', leave: 'LEAVE', op: 'ACCEPT', duplicate: 'DUPLICATE', reject: 'REJECT' };

export function ServerInspector({ settings }: { settings: Settings }) {
  const base = settings.serverUrl;
  const { data: stats, error } = usePoll(() => j<Stats>(`${base}/api/stats`), 1000, [base]);
  const [events, setEvents] = useState<ServerEvent[]>([]);
  const lastId = useRef(0);
  useEffect(() => { setEvents([]); lastId.current = 0; }, [base]);
  usePoll(async () => {
    const r = await j<{ events: ServerEvent[]; lastId: number }>(`${base}/api/events?after=${lastId.current}`);
    if (r.events.length) { lastId.current = r.lastId; setEvents((e) => [...e, ...r.events].slice(-150)); }
    return null;
  }, 1000, [base]);

  if (error && !stats) return <Callout tone="amber" title="Server not reachable">Start the server with <code className="mono">npm start</code>. ({error})</Callout>;
  const received = stats ? stats.opsAccepted + stats.opsDuplicate + stats.opsRejected : 0;

  return (
    <div className="space-y-4">
      <PageHeader title="Server Inspector" />

      <Card title="Life of an operation">
        <Pipeline stats={stats} />
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Connected clients" value={stats?.connectedClients ?? '-'} />
          <Stat label="Joins" value={stats?.joins ?? '-'} hint="each replays missed history" />
          <Stat label="History ops replayed" value={stats?.historyOpsSent ?? '-'} />
          <Stat label="Uptime" value={stats ? `${stats.uptimeSec}s` : '-'} />
        </div>
        {stats && Object.keys(stats.rejectReasons).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-600">Rejected because: {Object.entries(stats.rejectReasons).map(([k, v]) => <Badge key={k} tone="red">{k}: {v}</Badge>)}</div>
        )}
      </Card>

      <Card title="Live server activity" subtitle="newest first">
        <div className="mono max-h-64 overflow-auto rounded bg-slate-50 p-2 text-[11px] leading-5">
          {events.length === 0 && <div className="text-slate-400">no activity yet: edit something in the Live Editor</div>}
          <AnimatePresence initial={false}>
          {[...events].reverse().slice(0, 60).map((e) => (
            <motion.div key={e.id} layout="position" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} className={KIND_STYLE[e.kind]}>
              <span className="mr-2 text-slate-400">{new Date(e.at).toLocaleTimeString()}</span>
              <b className="mr-2 inline-block w-20">{KIND_LABEL[e.kind]}</b>
              {e.docId && <span className="mr-2">doc={e.docId}</span>}
              {e.replica && <span className="mr-2">by {e.replica}</span>}
              {e.opId && <span className="mr-2">{e.opType} {e.opId}</span>}
              {e.seq != null && <span className="mr-2">log #{e.seq}</span>}
              {e.detail && <span>{e.detail}</span>}
            </motion.div>
          ))}
          </AnimatePresence>
        </div>
      </Card>

      <OpLog base={base} defaultDoc={settings.docId} />
    </div>
  );
}

interface Packet { id: number; kind: 'ok' | 'dup' | 'rej' }
let packetId = 1;

const STAGES = [
  { title: 'Receive', text: 'Socket.io message from a client', key: 'received' },
  { title: 'Validate', text: 'shape, ID format, size, sender must match the joined replica, rate limit', key: 'rejected' },
  { title: 'Duplicate check', text: 'seen this operation ID before? acknowledge only', key: 'dups' },
  { title: 'Append to log', text: 'MongoDB (or memory) with a server sequence number', key: 'stored' },
  { title: 'Broadcast', text: 'sent to every other client of the document', key: 'broadcast' },
] as const;

/** Five stages with live counters; a glowing packet travels along the pipeline whenever an operation arrives. */
function Pipeline({ stats }: { stats?: Stats }) {
  const values: Record<(typeof STAGES)[number]['key'], number> = {
    received: stats ? stats.opsAccepted + stats.opsDuplicate + stats.opsRejected : 0,
    rejected: stats?.opsRejected ?? 0,
    dups: stats?.opsDuplicate ?? 0,
    stored: stats?.opsAccepted ?? 0,
    broadcast: stats?.broadcasts ?? 0,
  };
  const prev = useRef<{ acc: number; dup: number; rej: number } | null>(null);
  const [packets, setPackets] = useState<Packet[]>([]);
  useEffect(() => {
    if (!stats) return;
    const cur = { acc: stats.opsAccepted, dup: stats.opsDuplicate, rej: stats.opsRejected };
    const p = prev.current;
    prev.current = cur;
    if (!p) return; // first poll: do not replay history
    const add: Packet[] = [];
    for (let i = 0; i < Math.min(5, cur.acc - p.acc); i++) add.push({ id: packetId++, kind: 'ok' });
    for (let i = 0; i < Math.min(3, cur.dup - p.dup); i++) add.push({ id: packetId++, kind: 'dup' });
    for (let i = 0; i < Math.min(3, cur.rej - p.rej); i++) add.push({ id: packetId++, kind: 'rej' });
    if (add.length) setPackets((x) => [...x, ...add]);
  }, [stats]);
  const tone: Record<string, string> = { rejected: 'text-red-600', dups: 'text-amber-600', stored: 'text-emerald-600', broadcast: 'text-emerald-600', received: 'text-slate-900' };
  const path = { ok: ['0%', '10%', '30%', '50%', '70%', '90%', '100%'], dup: ['0%', '10%', '30%', '50%', '50%'], rej: ['0%', '10%', '30%', '30%'] };
  const color = { ok: '#2f855a', dup: '#f59e0b', rej: '#ef4444' };
  return (
    <div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
        {STAGES.map((st, i) => (
          <StageCard key={st.key} n={i + 1} title={st.title} text={st.text} value={values[st.key]} tone={tone[st.key]} />
        ))}
      </div>
      <div className="relative mt-3 hidden h-8 md:block">
        <div className="absolute left-0 right-0 top-1/2 h-0.5 -translate-y-1/2 rounded bg-slate-300" />
        <AnimatePresence>
          {packets.map((pk) => (
            <motion.span
              key={pk.id}
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ background: color[pk.kind] }}
              initial={{ left: '0%', opacity: 0 }}
              animate={{ left: path[pk.kind], opacity: [0, 1, 1, 1, 1, 1, 0].slice(0, path[pk.kind].length) }}
              transition={{ duration: 2.2, ease: 'easeInOut' }}
              onAnimationComplete={() => setPackets((x) => x.filter((y) => y.id !== pk.id))}
            />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

function StageCard({ n, title, text, value, tone }: { n: number; title: string; text: string; value: number; tone: string }) {
  const controls = useAnimationControls();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    void controls.start({ backgroundColor: ['#eff6ff', '#ffffff'], transition: { duration: 0.6 } });
  }, [value, controls]);
  return (
    <motion.div animate={controls} className="rounded border border-slate-200 bg-white p-3 ">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{n}. {title}</div>
      <div className={`mono text-2xl font-semibold ${tone}`}><AnimatedNumber value={value} /></div>
      <div className="text-[11px] leading-4 text-slate-500">{text}</div>
    </motion.div>
  );
}

/** The operation log of a document, with a time-travel slider that rebuilds the document step by step. */
function OpLog({ base, defaultDoc }: { base: string; defaultDoc: string }) {
  const { data: docs } = usePoll(() => j<{ docs: { docId: string; lastSeq: number; clients: number }[] }>(`${base}/api/docs`), 2000, [base]);
  const [docId, setDocId] = useState(defaultDoc);
  const [ops, setOps] = useState<StoredOp[]>([]);
  const [upto, setUpto] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showIds, setShowIds] = useState(true);
  const [showDeleted, setShowDeleted] = useState(true);
  const [follow, setFollow] = useState(true);
  const lastSeq = docs?.docs.find((d) => d.docId === docId)?.lastSeq ?? 0;

  usePoll(async () => {
    const r = await j<{ ops: StoredOp[] }>(`${base}/api/docs/${encodeURIComponent(docId)}/ops`);
    setOps(r.ops);
    return null;
  }, 2000, [base, docId, lastSeq]);
  useEffect(() => { if (follow) setUpto(ops.length); }, [ops.length, follow]);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setUpto((u) => { if (u >= ops.length) { setPlaying(false); return u; } return u + 1; }), 500);
    return () => clearInterval(t);
  }, [playing, ops.length]);

  const replica = useMemo(() => { const r = new Replica('viewer'); for (const s of ops.slice(0, upto)) r.apply(s.op); return r; }, [ops, upto]);
  const current = ops[upto - 1];

  return (
    <Card
      title="Operation log and time travel"
      right={<select value={docId} onChange={(e) => setDocId(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs">
        {[...new Set([defaultDoc, ...(docs?.docs.map((d) => d.docId) ?? [])])].map((d) => <option key={d}>{d}</option>)}
      </select>}
    >
      {ops.length === 0 ? <div className="text-sm text-slate-400">This document has no operations yet.</div> : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Btn onClick={() => { setFollow(false); setUpto(0); setPlaying(false); }}>⏮ start</Btn>
            <Btn tone="primary" onClick={() => { setFollow(false); if (upto >= ops.length) setUpto(0); setPlaying((p) => !p); }}>{playing ? '⏸ pause' : '▶ play'}</Btn>
            <input type="range" min={0} max={ops.length} value={upto} onChange={(e) => { setFollow(false); setUpto(Number(e.target.value)); }} className="w-64 accent-[#0f62fe]" />
            <span className="mono text-xs text-slate-600">{upto} / {ops.length} operations</span>
            <Toggle label="follow live" checked={follow} onChange={setFollow} />
            <Toggle label="IDs" checked={showIds} onChange={setShowIds} />
            <Toggle label="tombstones" checked={showDeleted} onChange={setShowDeleted} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="max-h-80 overflow-auto rounded border border-slate-200">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left text-slate-500"><tr><th className="px-2 py-1">#</th><th className="px-2 py-1">operation ID</th><th className="px-2 py-1">what it does</th></tr></thead>
                <tbody>
                  {ops.map((s, i) => (
                    <tr key={s.seq} onClick={() => { setFollow(false); setUpto(i + 1); }} className={`cursor-pointer border-t border-slate-100 ${i + 1 === upto ? 'bg-slate-50' : i + 1 > upto ? 'text-slate-300' : ''}`}>
                      <td className="mono px-2 py-1">{s.seq}</td>
                      <td className="mono px-2 py-1">{s.op.id}</td>
                      <td className="px-2 py-1">{describe(s.op)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rounded border border-slate-200 p-3">
              <div className="mb-2 text-xs text-slate-500">{current ? <>Document after operation <b>#{current.seq}</b>: <span className="mono">{describe(current.op)}</span></> : 'Empty document (before any operation)'}</div>
              <DocTree nodes={replica.fullView()} seq={ROOT} showIds={showIds} showDeleted={showDeleted} />
              <div className="mt-2 text-[11px] text-slate-400">SHA-256 <HashSwatch hash={replica.stateHash()} /></div>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
