import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ROOT, shortHash } from '@synq/crdt';
import { actionsFor } from '../lib/actions';
import { api, useSession } from '../lib/auth';
import { defaultServerUrl } from '../lib/config';
import { defaultPersist } from '../lib/persist';
import { acquireReplicaId } from '../lib/replicaId';
import { SyncClient } from '../lib/syncClient';
import { DocTree, type Cursors } from './DocTree';
import { ShareDialog } from './ShareDialog';
import { Badge, Btn, Callout, Stat, Toggle } from './ui';

interface Meta { id: string; title: string; role: 'owner' | 'editor' | 'viewer' }

const COLORS = ['#0f62fe', '#198038', '#8a3ffc', '#b28600', '#d12771', '#007d79', '#da1e28', '#6f6f6f'];
const colorOf = (key: string) => { let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0; return COLORS[Math.abs(h) % COLORS.length]; };

export function Avatar({ name, id, title }: { name: string; id: string; title?: string }) {
  return (
    <span title={title ?? name} style={{ background: colorOf(id) }} className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-white">
      {name.trim()[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

export function EditorPage({ docId }: { docId: string }) {
  const session = useSession()!;
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState('');
  const [client, setClient] = useState<SyncClient | null>(null);

  useEffect(() => {
    let cancelled = false;
    let made: SyncClient | undefined;
    (async () => {
      try {
        const { document } = await api<{ document: Meta }>('GET', `/api/documents/${docId}`);
        if (cancelled) return;
        setMeta(document);
        const replicaId = await acquireReplicaId(session.user.id);
        if (cancelled) return;
        made = new SyncClient({ url: defaultServerUrl(), docId, replicaId, store: defaultPersist(), token: session.token, reportEveryMs: 0, onAuthError: () => { import('../lib/auth').then((m) => m.logout()); } });
        setClient(made);
        void made.start();
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => { cancelled = true; made?.dispose(); setClient(null); };
  }, [docId, session.token, session.user.id]);

  if (error) return (
    <div className="mx-auto mt-16 max-w-sm text-center">
      <p role="alert" className="mb-3 text-sm text-red-700">{error === 'document not found' ? 'This document does not exist, or you do not have access to it.' : error}</p>
      <a className="text-sm text-brand hover:underline" href="#/">Back to your documents</a>
    </div>
  );
  if (!meta || !client) return <p className="mt-10 text-center text-sm text-slate-500">Opening document…</p>;
  return <Editor client={client} meta={meta} setMeta={setMeta} />;
}

function Editor({ client, meta, setMeta }: { client: SyncClient; meta: Meta; setMeta: (m: Meta) => void }) {
  useSyncExternalStore(client.subscribe, client.getVersion);
  const [share, setShare] = useState(false);
  const [showIds, setShowIds] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [details, setDetails] = useState(false);
  const [title, setTitle] = useState(meta.title);
  const [note, setNote] = useState('');
  const actions = useMemo(() => (client.readOnly ? undefined : actionsFor(client)), [client, client.readOnly]);

  // Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z / Ctrl+Y undo and redo your own changes (inside a text box the browser's own undo keeps working)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); void client.undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); void client.redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client]);

  const names = new Map(client.people.map((p) => [p.replicaId, p.name]));
  const cursors: Cursors = {};
  for (const [rid, item] of Object.entries(client.cursors)) if (item) (cursors[item] ??= []).push(names.get(rid) ?? 'someone');

  // one avatar per person (a person with two tabs counts once)
  const others = [...new Map(client.people.filter((p) => p.replicaId !== client.opts.replicaId).map((p) => [p.userId ?? p.replicaId, p])).values()];
  const tone = client.status === 'online' ? 'green' : client.status === 'connecting' ? 'amber' : 'red';
  const isOwner = meta.role === 'owner';

  const saveTitle = async () => {
    const t = title.trim();
    if (!isOwner || !t || t === meta.title) { setTitle(meta.title); return; }
    try { await api('PATCH', `/api/documents/${meta.id}`, { title: t }); setMeta({ ...meta, title: t }); } catch (e) { setTitle(meta.title); setNote((e as Error).message); }
  };
  const compact = async () => {
    try {
      const r = await api<{ before: number; removed: number; after: number; stateUnchanged: boolean }>('POST', `/api/documents/${meta.id}/compact`);
      setNote(`Compaction: ${r.before} operations in the log, ${r.removed} superseded ones removed, ${r.after} kept. Document unchanged: ${r.stateUnchanged ? 'yes' : 'NO'}.`);
    } catch (e) { setNote((e as Error).message); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <a href="#/" className="text-sm text-slate-500 hover:text-slate-900">← Documents</a>
        <input
          value={title}
          disabled={!isOwner}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void saveTitle()}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="Document title"
          maxLength={120}
          className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-lg font-semibold text-slate-900 enabled:hover:border-slate-200 enabled:focus:border-brand enabled:focus:bg-white focus:outline-none"
        />
        <div className="flex items-center gap-2">
          <span className="flex -space-x-1.5">
            <Avatar name={client.opts.replicaId ? 'You' : '?'} id={client.opts.replicaId.split('-')[0]} title="You" />
            {others.slice(0, 6).map((p) => <Avatar key={p.userId ?? p.replicaId} name={p.name} id={p.userId ?? p.replicaId} title={`${p.name} (${p.role ?? 'editor'})`} />)}
          </span>
          {others.length > 6 && <span className="text-xs text-slate-500">+{others.length - 6}</span>}
          <Badge tone={tone}>{client.status}</Badge>
          <Badge tone={isOwner ? 'blue' : 'gray'}>{client.role ?? meta.role}</Badge>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Btn disabled={!client.canUndo} onClick={() => void client.undo()} title="Undo your last change (Ctrl+Z)">↶ Undo</Btn>
        <Btn disabled={!client.canRedo} onClick={() => void client.redo()} title="Redo (Ctrl+Shift+Z)">↷ Redo</Btn>
        {isOwner && <Btn tone="primary" onClick={() => setShare(true)}>Share</Btn>}
        {isOwner && <Btn onClick={() => void compact()} title="Remove superseded operations from the stored log; the document does not change">Compact log</Btn>}
        {client.wantsOnline
          ? <Btn onClick={() => client.setOnline(false)} title="Disconnect: edits keep working and are sent when you go online">Work offline</Btn>
          : <Btn tone="primary" onClick={() => client.setOnline(true)}>Go online</Btn>}
        <span className="mx-1 h-5 border-l border-slate-200" />
        <Toggle label="show tombstones" checked={showDeleted} onChange={setShowDeleted} />
        <Toggle label="show IDs" checked={showIds} onChange={setShowIds} />
        <span className="ml-auto text-xs text-slate-500">
          {client.outbox.length ? <span className="text-amber-700">{client.outbox.length} change(s) waiting to sync</span> : client.status === 'online' ? 'All changes saved' : ''}
        </span>
      </div>

      {client.kickedReason && <Callout tone="amber" title="Access ended">{client.kickedReason}. <a className="text-brand hover:underline" href="#/">Back to your documents</a></Callout>}
      {!client.kickedReason && client.role === 'viewer' && <Callout tone="blue" title="View only">You can see everyone's changes live, but only editors can change this document.</Callout>}
      {client.lastError && !client.kickedReason && client.role !== 'viewer' && client.status !== 'online' && <Callout tone="amber" title="Cannot sync">{client.lastError}</Callout>}
      {note && <Callout tone="green">{note} <button className="ml-2 text-xs text-slate-500 underline" onClick={() => setNote('')}>dismiss</button></Callout>}

      <div className="min-h-64 rounded-md border border-slate-200 bg-white p-4">
        <DocTree nodes={client.replica.fullView()} seq={ROOT} showIds={showIds} showDeleted={showDeleted} actions={actions} cursors={cursors} />
        {client.replica.view().length === 0 && <p className="mt-2 text-sm text-slate-400">This document is empty. {actions ? 'Add an item or a table to start.' : ''}</p>}
      </div>

      <div>
        <button className="text-xs font-medium text-slate-600 hover:text-slate-900" onClick={() => setDetails(!details)}>{details ? '▾' : '▸'} Sync details</button>
        {details && (
          <div className="mt-2 space-y-2 rounded-md border border-slate-200 bg-white p-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Outbox" value={client.outbox.length} hint="not yet acknowledged" tone={client.outbox.length ? 'red' : 'green'} />
              <Stat label="Last server #" value={client.lastSeq} hint="position in the log" />
              <Stat label="Operations known" value={client.replica.log.length} hint={`${client.replica.pendingCount} waiting`} />
              <Stat label="Avg ack time" value={client.avgRtt == null ? '-' : `${client.avgRtt.toFixed(1)} ms`} hint={`${client.presence} connected`} />
            </div>
            <div className="text-[11px] text-slate-500">Replica <span className="mono text-slate-700">{client.opts.replicaId}</span> · state SHA-256 <span className="mono text-slate-700">{shortHash(client.replica.stateHash())}</span></div>
            <div className="mono max-h-40 overflow-auto rounded bg-slate-50 p-2 text-[11px] leading-5 text-slate-600">
              {[...client.feed].reverse().slice(0, 30).map((f, i) => <div key={i}>{f.text}</div>)}
              {client.feed.length === 0 && <span className="text-slate-400">nothing yet</span>}
            </div>
          </div>
        )}
      </div>
      {share && <ShareDialog docId={meta.id} onClose={() => setShare(false)} />}
    </div>
  );
}
