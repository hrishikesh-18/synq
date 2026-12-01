import { useEffect, useMemo, useState } from 'react';
import { AdversarialTests } from './components/AdversarialTests';
import { AuthPage } from './components/AuthPage';
import { Benchmark } from './components/Benchmark';
import { ConflictLab } from './components/ConflictLab';
import { Dashboard } from './components/Dashboard';
import { DocumentsPage, JoinPage } from './components/DocumentsPage';
import { EditorPage } from './components/EditorPage';
import { Journey } from './components/Journey';
import { LiveEditor, useSyncClients, type Settings } from './components/LiveEditor';
import { ServerInspector } from './components/ServerInspector';
import { defaultServerUrl } from './lib/config';
import { logout, useSession } from './lib/auth';

export { defaultServerUrl } from './lib/config';

export type TabId = 'live' | 'lab' | 'journey' | 'server' | 'dashboard' | 'tests' | 'bench';

const TABS: { id: TabId; label: string }[] = [
  { id: 'live', label: 'Live Editor' },
  { id: 'lab', label: 'Conflict Lab' },
  { id: 'journey', label: 'Operation Journey' },
  { id: 'server', label: 'Server Inspector' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'tests', label: 'Adversarial Tests' },
  { id: 'bench', label: 'Benchmark vs Yjs' },
];

/** The research demos (simulated users on the open "demo" document). They need no account. */
function DemoArea() {
  const [tab, setTab] = useState<TabId>('live');
  const settings = useMemo<Settings>(() => ({ serverUrl: defaultServerUrl(), docId: 'demo' }), []);
  const clients = useSyncClients(settings);
  return (
    <div>
      <nav className="-mx-1 mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => { setTab(t.id); window.scrollTo?.(0, 0); }} className={`whitespace-nowrap border-b-2 px-3 py-2 text-[13px] ${tab === t.id ? 'border-brand font-semibold text-slate-900' : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}>
            {t.label}
          </button>
        ))}
      </nav>
      {tab === 'live' && <LiveEditor clients={clients} />}
      {tab === 'lab' && <ConflictLab />}
      {tab === 'journey' && <Journey />}
      {tab === 'server' && <ServerInspector settings={settings} />}
      {tab === 'dashboard' && <Dashboard settings={settings} />}
      {tab === 'tests' && <AdversarialTests />}
      {tab === 'bench' && <Benchmark />}
    </div>
  );
}

/** Hash routes: #/ documents, #/d/<id> editor, #/join/<id>/<token> share link, #/demo research demos. */
function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export default function App() {
  const session = useSession();
  const hash = useHash();
  const [, a, b, c] = hash.split('/');
  const demo = a === 'demo';

  let page;
  if (demo) page = <DemoArea />;
  else if (!session) page = <AuthPage after={a === 'd' || a === 'join' ? hash : undefined} />;
  else if (a === 'd' && b) page = <EditorPage key={b} docId={b} />;
  else if (a === 'join' && b && c) page = <JoinPage docId={b} token={c} />;
  else page = <DocumentsPage />;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-12 max-w-7xl items-center gap-6 px-4">
          <a href="#/" className="text-[15px] font-semibold tracking-tight text-slate-900">Synq</a>
          <nav className="flex gap-4 text-[13px]">
            <a href="#/" className={!demo ? 'font-semibold text-slate-900' : 'text-slate-600 hover:text-slate-900'}>Documents</a>
            <a href="#/demo" className={demo ? 'font-semibold text-slate-900' : 'text-slate-600 hover:text-slate-900'}>Research demos</a>
          </nav>
          <div className="ml-auto flex items-center gap-3 text-[13px]">
            {session ? (
              <>
                <span className="text-slate-600">{session.user.name}</span>
                <button className="text-slate-500 hover:text-slate-900" onClick={() => { logout(); window.location.hash = '#/'; }}>Sign out</button>
              </>
            ) : <a className="text-brand hover:underline" href="#/">Sign in</a>}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5">{page}</main>
    </div>
  );
}
