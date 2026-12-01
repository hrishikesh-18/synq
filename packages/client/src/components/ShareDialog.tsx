import { useEffect, useState } from 'react';
import { api } from '../lib/auth';
import { Badge, Btn } from './ui';

interface Detail {
  id: string; title: string; role: string;
  owner: { id: string; name: string; email: string };
  members: { userId: string; role: 'editor' | 'viewer'; name: string; email: string }[];
  link: { token: string; role: 'editor' | 'viewer' } | null;
}

export function ShareDialog({ docId, onClose }: { docId: string; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const run = async (fn: () => Promise<{ document: Detail }>) => {
    try { setD((await fn()).document); setError(''); } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void run(() => api('GET', `/api/documents/${docId}`)); }, [docId]);

  const url = d?.link ? `${window.location.origin}/#/join/${d.id}/${d.link.token}` : '';
  const sel = 'h-7 rounded border border-slate-300 bg-white px-1.5 text-xs';

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-slate-900/40 p-4 pt-20" onClick={onClose}>
      <div role="dialog" aria-label="Share document" className="w-full max-w-lg rounded-md border border-slate-200 bg-white shadow-lg" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Share “{d?.title ?? '…'}”</h2>
          <Btn tone="ghost" onClick={onClose}>Close</Btn>
        </header>
        <div className="space-y-5 p-4 text-sm">
          {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-700">{error}</p>}

          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Invite by email</h3>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api('POST', `/api/documents/${docId}/members`, { email, role })).then(() => setEmail('')); }}>
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="their account email" className="h-7 min-w-0 flex-1 rounded border border-slate-300 px-2 text-xs focus:border-brand focus:outline-none" />
              <select className={sel} value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')}><option value="editor">can edit</option><option value="viewer">can view</option></select>
              <Btn tone="primary" onClick={() => { if (email) void run(() => api('POST', `/api/documents/${docId}/members`, { email, role })).then(() => setEmail('')); }}>Invite</Btn>
            </form>
          </section>

          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">People with access</h3>
            <ul className="divide-y divide-slate-100">
              {d && <li className="flex items-center justify-between py-1.5"><span>{d.owner.name} <span className="text-xs text-slate-400">{d.owner.email}</span></span><Badge tone="blue">owner</Badge></li>}
              {d?.members.map((m) => (
                <li key={m.userId} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate">{m.name} <span className="text-xs text-slate-400">{m.email}</span></span>
                  <span className="flex items-center gap-1.5">
                    <select className={sel} value={m.role} onChange={(e) => void run(() => api('POST', `/api/documents/${docId}/members`, { email: m.email, role: e.target.value }))}><option value="editor">can edit</option><option value="viewer">can view</option></select>
                    <Btn tone="danger" onClick={() => void run(() => api('DELETE', `/api/documents/${docId}/members/${m.userId}`))}>Remove</Btn>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Share link</h3>
            <p className="mb-2 text-xs text-slate-500">Anyone who is signed in and opens the link joins the document with the role below.</p>
            <div className="flex items-center gap-2">
              <select className={sel} value={d?.link?.role ?? 'off'} onChange={(e) => void run(() => api('PUT', `/api/documents/${docId}/link`, { role: e.target.value === 'off' ? null : e.target.value }))}>
                <option value="off">Link off</option><option value="viewer">Anyone with the link can view</option><option value="editor">Anyone with the link can edit</option>
              </select>
              {d?.link && <Btn onClick={() => void run(() => api('PUT', `/api/documents/${docId}/link`, { role: d.link!.role, regenerate: true }))} title="Creates a new link; the old one stops working">New link</Btn>}
            </div>
            {d?.link && (
              <div className="mt-2 flex gap-2">
                <input readOnly value={url} onFocus={(e) => e.target.select()} className="mono h-7 min-w-0 flex-1 rounded border border-slate-300 bg-slate-50 px-2 text-xs" />
                <Btn onClick={() => { void navigator.clipboard?.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy'}</Btn>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
