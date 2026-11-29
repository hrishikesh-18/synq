import { useMemo, useState } from 'react';
import { AdversarialTests } from './components/AdversarialTests';
import { Benchmark } from './components/Benchmark';
import { ConflictLab } from './components/ConflictLab';
import { Dashboard } from './components/Dashboard';
import { Journey } from './components/Journey';
import { LiveEditor, useSyncClients, type Settings } from './components/LiveEditor';
import { ServerInspector } from './components/ServerInspector';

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

/** In dev (vite, port 5173) the server runs on port 4000; when the server hosts the app, use the same origin. */
export function defaultServerUrl(): string {
  if (typeof window === 'undefined') return 'http://localhost:4000';
  return window.location.port === '5173' ? `${window.location.protocol}//${window.location.hostname}:4000` : window.location.origin;
}

export default function App() {
  const [tab, setTab] = useState<TabId>('live');
  const settings = useMemo<Settings>(() => ({ serverUrl: defaultServerUrl(), docId: 'demo' }), []);
  const clients = useSyncClients(settings);

  const open = (t: TabId) => { setTab(t); window.scrollTo?.(0, 0); };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-12 max-w-7xl items-center gap-8 px-4">
          <span className="text-[15px] font-semibold tracking-tight text-slate-900">Synq</span>
          <nav className="flex h-full gap-1 overflow-x-auto">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => open(t.id)} className={`h-full whitespace-nowrap border-b-2 px-3 text-[13px] ${tab === t.id ? 'border-brand font-semibold text-slate-900' : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}>
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5">
        {tab === 'live' && <LiveEditor clients={clients} />}
        {tab === 'lab' && <ConflictLab />}
        {tab === 'journey' && <Journey />}
        {tab === 'server' && <ServerInspector settings={settings} />}
        {tab === 'dashboard' && <Dashboard settings={settings} />}
        {tab === 'tests' && <AdversarialTests />}
        {tab === 'bench' && <Benchmark />}
      </main>
    </div>
  );
}
