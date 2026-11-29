import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ROOT, shortHash } from '@synq/crdt';
import { defaultPersist } from '../lib/persist';
import { SyncClient, displayName, type FeedItem } from '../lib/syncClient';
import { Badge, Btn, Card, HashSwatch, PageHeader, Stat, Toggle } from './ui';
import { DocTree, type Cursors, type DocActions } from './DocTree';
import { NetworkLane } from './NetworkLane';

export interface Settings { serverUrl: string; docId: string }

const FEED_STYLE: Record<FeedItem['kind'], string> = {
  local: 'text-blue-700', acked: 'text-emerald-700', remote: 'text-slate-700', buffered: 'text-amber-700', system: 'text-slate-500', error: 'text-red-600',
};
const FEED_LABEL: Record<FeedItem['kind'], string> = { local: 'YOU', acked: 'ACK', remote: 'REMOTE', buffered: 'WAIT', system: 'SYS', error: 'ERR' };
const OP_STYLE: Record<string, string> = { ins: 'bg-slate-100 text-emerald-700', del: 'bg-slate-100 text-red-700', txt: 'bg-slate-100 text-blue-700', cell: 'bg-slate-100 text-slate-700' };

/** One identity per browser tab (sessionStorage): two windows never share a replica ID, and a reload keeps its own. */
function userSuffix(): string {
  try {
    let s = sessionStorage.getItem('synq-suffix');
    if (!s) { s = Math.random().toString(36).slice(2, 6); sessionStorage.setItem('synq-suffix', s); }
    return s;
  } catch { return Math.random().toString(36).slice(2, 6); }
}

/**
 * The two collaborators live in the app (not in the Live Editor page), so they keep running and keep reporting
 * to the server while you look at the Dashboard or the Server Inspector.
 */
export function useSyncClients(settings: Settings): SyncClient[] {
  const [clients, setClients] = useState<SyncClient[]>([]);
  useEffect(() => {
    const suffix = userSuffix();
    const store = defaultPersist();
    const made = ['alice', 'bob'].map((n) => new SyncClient({ url: settings.serverUrl, docId: settings.docId, replicaId: `${n}-${suffix}`, store }));
    setClients(made);
    for (const c of made) void c.start();
    return () => { made.forEach((c) => c.dispose()); setClients([]); };
  }, [settings.serverUrl, settings.docId]);
  return clients;
}

export function LiveEditor({ clients }: { clients: SyncClient[] }) {
  const [showIds, setShowIds] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);

  return (
    <div className="space-y-5">
      <PageHeader title="Live Editor" />
      {clients.length === 2 && <NetworkLane a={clients[0]} b={clients[1]} />}
      <div className="flex flex-wrap items-center gap-5">
        <Toggle label="show IDs (Lamport ID and origin)" checked={showIds} onChange={setShowIds} />
        <Toggle label="show deleted (tombstones)" checked={showDeleted} onChange={setShowDeleted} />
        {clients.length === 2 && <ConvergenceBadge a={clients[0]} b={clients[1]} />}
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {clients.map((c, i) => <Pane key={c.key} client={c} label={i === 0 ? 'Alice' : 'Bob'} accent="" showIds={showIds} showDeleted={showDeleted} />)}
      </div>
    </div>
  );
}

function ConvergenceBadge({ a, b }: { a: SyncClient; b: SyncClient }) {
  useSyncExternalStore(a.subscribe, a.getVersion);
  useSyncExternalStore(b.subscribe, b.getVersion);
  const same = a.replica.stateHash() === b.replica.stateHash();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={same ? 'same' : 'diff'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -6 }} className="flex items-center gap-2">
        {same
          ? <Badge tone="green" title="Both replicas hold exactly the same state (equal SHA-256 fingerprints)">Alice and Bob are identical ✓</Badge>
          : <Badge tone="amber" title="Operations are still travelling, or one side is offline">Alice and Bob differ (waiting for sync)</Badge>}
        <HashSwatch hash={a.replica.stateHash()} label="Alice" />
        <HashSwatch hash={b.replica.stateHash()} label="Bob" />
      </motion.div>
    </AnimatePresence>
  );
}

function Pane({ client, label, accent, showIds, showDeleted }: { client: SyncClient; label: string; accent: string; showIds: boolean; showDeleted: boolean }) {
  useSyncExternalStore(client.subscribe, client.getVersion);
  const doc = client.replica.fullView();
  const actions: DocActions = useMemo(() => ({
    addItem: (seq, index) => void client.mutate((r) => r.insertText(seq, index, 'New item')),
    addChild: (id) => void client.mutate((r) => r.insertText(id, r.visibleIds(id).length, 'New sub-item')),
    addGrid: async (seq, index) => {
      const g = await client.mutate((r) => r.insertGrid(seq, index));
      await client.mutate((r) => r.addCol(g.id, 0)); await client.mutate((r) => r.addCol(g.id, 1));
      await client.mutate((r) => r.addRow(g.id, 0)); await client.mutate((r) => r.addRow(g.id, 1));
    },
    setText: (id, text) => void client.mutate((r) => r.setText(id, text)),
    remove: (id) => void client.mutate((r) => r.remove(id)),
    addRow: (g, index) => void client.mutate((r) => r.addRow(g, index)),
    addCol: (g, index) => void client.mutate((r) => r.addCol(g, index)),
    setCell: (g, row, col, v) => void client.mutate((r) => r.setCell(g, row, col, v)),
    cursor: (id) => client.setCursor(id),
  }), [client]);
  const cursors: Cursors = {};
  for (const [rid, item] of Object.entries(client.cursors)) if (item) (cursors[item] ??= []).push(displayName(rid));
  const tone = client.status === 'online' ? 'green' : client.status === 'connecting' ? 'amber' : 'red';
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className={`flex h-6 w-6 items-center justify-center rounded-sm border border-slate-300 bg-slate-100 text-xs font-semibold text-slate-700 ${accent}`}>{label[0]}</span>
          {label} <span className="mono text-xs font-normal text-slate-400">{client.opts.replicaId}</span>
        </span>
      }
      right={
        <div className="flex items-center gap-2">
          <Badge tone={tone}>{client.status}</Badge>
          {client.wantsOnline
            ? <Btn onClick={() => client.setOnline(false)} title="Disconnect: edits keep working and queue in the outbox">Go offline</Btn>
            : <Btn tone="primary" onClick={() => client.setOnline(true)} title="Reconnect: missed operations are fetched and the outbox is sent">Go online</Btn>}
        </div>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Lamport clock" value={client.replica.lamport} hint="next ID counter" />
        <Stat label="Outbox" value={client.outbox.length} hint="not yet acknowledged" tone={client.outbox.length ? 'red' : 'green'} />
        <Stat label="Last server #" value={client.lastSeq} hint="position in the op log" />
        <Stat label="Avg ack time" value={client.avgRtt == null ? '-' : `${client.avgRtt.toFixed(1)} ms`} hint={`${client.presence} online in room`} />
      </div>
      <div className="mb-3 flex min-h-8 flex-wrap items-center gap-1.5 text-xs text-slate-500">
        <span className="font-medium text-slate-600">Outbox queue:</span>
        <AnimatePresence>
          {client.outbox.slice(0, 8).map((op) => (
            <motion.span key={op.id} layout initial={{ opacity: 0, y: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }} className={`mono rounded px-1.5 py-0.5 text-[10px] ${OP_STYLE[op.t]}`} title={op.id}>
              {op.t} {op.id}
            </motion.span>
          ))}
        </AnimatePresence>
        {client.outbox.length === 0 && <span className="text-emerald-600">empty: everything is saved on the server</span>}
        {client.outbox.length > 8 && <span>+{client.outbox.length - 8} more</span>}
      </div>
      {client.peers.length > 0 && <div className="mb-2 flex flex-wrap items-center gap-1 text-xs text-slate-500">In the room with you: {client.peers.map((p) => <Badge key={p} tone="purple">{displayName(p)}</Badge>)}</div>}
      <div className="min-h-32 rounded border border-slate-200 bg-white p-3">
        <DocTree nodes={doc} seq={ROOT} showIds={showIds} showDeleted={showDeleted} actions={actions} cursors={cursors} />
      </div>
      <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
        <span>SHA-256 <span className="mono text-slate-600">{shortHash(client.replica.stateHash())}</span></span>
        <span>{client.replica.log.length} operations known{client.replica.pendingCount ? `, ${client.replica.pendingCount} waiting` : ''}</span>
      </div>
      <details className="mt-2" open>
        <summary className="cursor-pointer text-xs font-medium text-slate-600">What this client is doing (live feed)</summary>
        <div className="mono mt-1 max-h-48 overflow-auto rounded bg-slate-50 p-2 text-[11px] leading-5">
          {client.feed.length === 0 && <div className="text-slate-400">nothing yet</div>}
          <AnimatePresence initial={false}>
            {[...client.feed].reverse().slice(0, 40).map((f) => (
              <motion.div key={f.at + f.text} layout="position" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} className={FEED_STYLE[f.kind]}><b className="mr-1.5 inline-block w-14">{FEED_LABEL[f.kind]}</b>{f.text}</motion.div>
            ))}
          </AnimatePresence>
        </div>
      </details>
    </Card>
  );
}
