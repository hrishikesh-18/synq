import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/auth';
import { Badge, Btn, Card } from './ui';

export interface DocSummary { id: string; title: string; role: 'owner' | 'editor' | 'viewer'; ownerName: string; updatedAt: number; online: number; edits: number; members: number }

export const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

export function DocumentsPage() {
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);

  const load = useCallback(async () => {
    try { setDocs((await api<{ documents: DocSummary[] }>('GET', '/api/documents')).documents); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ document: { id: string } }>('POST', '/api/documents', { title: title.trim() || 'Untitled document' });
      setTitle('');
      window.location.hash = `#/d/${r.document.id}`;
    } catch (err) { setError((err as Error).message); }
  };
  const rename = async () => {
    if (!renaming) return;
    try { await api('PATCH', `/api/documents/${renaming.id}`, { title: renaming.title }); setRenaming(null); await load(); }
    catch (err) { setError((err as Error).message); }
  };
  const remove = async (d: DocSummary) => {
    if (!window.confirm(`Delete "${d.title}" for everyone? This cannot be undone.`)) return;
    try { await api('DELETE', `/api/documents/${d.id}`); await load(); } catch (err) { setError((err as Error).message); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Your documents</h1>
          <p className="text-sm text-slate-500">Open a document to edit it live with other people. Share it with a link or by email.</p>
        </div>
        <form onSubmit={create} className="flex gap-2">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New document title" maxLength={120} className="h-8 w-56 rounded border border-slate-300 px-2.5 text-sm focus:border-brand focus:outline-none" />
          <button className="h-8 rounded border border-brand bg-brand px-3 text-xs font-medium text-white hover:bg-brand-dark">+ New document</button>
        </form>
      </div>
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <Card>
        {docs === null ? <p className="text-sm text-slate-500">Loading…</p> : docs.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No documents yet. Create your first one above, or open a share link someone sent you.</p>
        ) : (
          <ul className="-my-2 divide-y divide-slate-100">
            {docs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  {renaming?.id === d.id ? (
                    <form onSubmit={(e) => { e.preventDefault(); void rename(); }} className="flex gap-2">
                      <input autoFocus value={renaming.title} onChange={(e) => setRenaming({ id: d.id, title: e.target.value })} className="h-7 w-64 rounded border border-slate-300 px-2 text-sm" maxLength={120} />
                      <Btn tone="primary" onClick={() => void rename()}>Save</Btn>
                      <Btn onClick={() => setRenaming(null)}>Cancel</Btn>
                    </form>
                  ) : (
                    <a href={`#/d/${d.id}`} className="block truncate text-sm font-medium text-slate-900 hover:text-brand">{d.title}</a>
                  )}
                  <div className="text-xs text-slate-500">
                    {d.role === 'owner' ? 'You own this' : `Owned by ${d.ownerName}`} · edited {ago(d.updatedAt)} · {d.members} {d.members === 1 ? 'person' : 'people'}
                  </div>
                </div>
                {d.online > 0 && <Badge tone="green" title="People connected right now">{d.online} online</Badge>}
                <Badge tone={d.role === 'owner' ? 'blue' : 'gray'}>{d.role}</Badge>
                <div className="flex gap-1.5">
                  <a href={`#/d/${d.id}`} className="inline-flex h-7 items-center rounded border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Open</a>
                  {d.role === 'owner' && <Btn onClick={() => setRenaming({ id: d.id, title: d.title })}>Rename</Btn>}
                  {d.role === 'owner' && <Btn tone="danger" onClick={() => void remove(d)}>Delete</Btn>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** /#/join/<docId>/<token>: use a share link, then open the document. */
export function JoinPage({ docId, token }: { docId: string; token: string }) {
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    api('POST', `/api/documents/${docId}/join`, { token })
      .then(() => { if (!cancelled) window.location.hash = `#/d/${docId}`; })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [docId, token]);
  return (
    <div className="mx-auto mt-16 max-w-sm text-center">
      {error ? (<><p role="alert" className="mb-3 text-sm text-red-700">{error}</p><a className="text-sm text-brand hover:underline" href="#/">Go to your documents</a></>) : <p className="text-sm text-slate-600">Opening shared document…</p>}
    </div>
  );
}
