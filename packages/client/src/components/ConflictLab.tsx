import { useMemo, useReducer, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ROOT } from '@synq/crdt';
import { SCENARIOS, startScenario, type Lab, type Peer } from '../lib/lab';
import { Badge, Btn, Callout, Card, HashSwatch, PageHeader, Toggle } from './ui';
import { DocTree } from './DocTree';

const packetVariants = {
  initial: (d: number) => ({ opacity: 0, x: -d * 24 }),
  enter: { opacity: 1, x: 0 },
  exit: (d: number) => ({ opacity: 0, x: d * 60, transition: { duration: 0.25, ease: 'easeIn' as const } }),
};

export function ConflictLab() {
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id);
  const scenario = useMemo(() => SCENARIOS.find((s) => s.id === scenarioId)!, [scenarioId]);
  const labRef = useRef<Lab>(startScenario(scenario));
  const [done, setDone] = useState<number[]>([]);
  const [showIds, setShowIds] = useState(true);
  const [showDeleted, setShowDeleted] = useState(false);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const lab = labRef.current;

  const reset = (id = scenarioId) => {
    labRef.current = startScenario(SCENARIOS.find((s) => s.id === id)!);
    setDone([]);
    bump();
  };
  const pick = (id: string) => {
    setScenarioId(id); reset(id);
    document.getElementById('lab-top')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  const runStep = (i: number) => { scenario.steps[i].run(lab); setDone((d) => [...d, i]); bump(); };
  const nextStep = done.length < scenario.steps.length ? scenario.steps.findIndex((_, i) => !done.includes(i)) : -1;
  const allRun = done.length === scenario.steps.length;
  const explanation = allRun && lab.converged ? scenario.explain?.(lab) ?? null : null;

  const status = lab.converged
    ? <Badge tone="green">Converged: both copies are identical ✓</Badge>
    : lab.transit.length
      ? <Badge tone="amber">{lab.transit.length} operation(s) still in the network</Badge>
      : <Badge tone="red">Delivered but different (should never happen)</Badge>;

  return (
    <div className="space-y-5">
      <PageHeader title="Conflict Lab" />
      <div className="flex flex-wrap gap-2 text-xs">
        {[['lab-top', '1 · Pick and edit'], ['lab-network', '2 · Deliver'], ['lab-result', '3 · Result'], ['lab-log', '4 · Log']].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-sm bg-white px-3 py-1 font-medium text-slate-500 border border-slate-200 transition hover:bg-slate-50 hover:text-brand-dark">{label}</a>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-[250px_1fr]">
        <div className="space-y-1.5 lg:sticky lg:top-28 lg:self-start">
          {SCENARIOS.map((s, i) => (
            <motion.button
              key={s.id}
              data-testid="scenario"
              onClick={() => pick(s.id)}
              whileHover={{ x: 3 }}
              className={`relative w-full overflow-hidden rounded px-3 py-2 text-left text-sm transition-colors ${s.id === scenarioId ? 'text-slate-900' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}`}
            >
              {s.id === scenarioId && <motion.span layoutId="scenario-active" className="absolute inset-0 rounded bg-blue-50 border border-brand" transition={{ duration: 0.2, ease: 'easeOut' }} />}
              <span className="relative"><span className="mono mr-1.5 text-xs text-slate-400">{i + 1}</span>{s.title}</span>
            </motion.button>
          ))}
        </div>

        <div className="space-y-5">
          <Card id="lab-top" title={scenario.title} subtitle={scenario.problem} right={status} reveal={false}>
            <div className="space-y-4">
              <div className="rounded bg-slate-50 p-3 text-sm leading-6"><b className="text-slate-700">The rule that settles it: </b>{scenario.rule}</div>
              <div>
                <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Step 1: both users edit at the same time (nothing is delivered yet)</div>
                <div className="flex flex-wrap gap-2">
                  {scenario.steps.map((st, i) => (
                    <Btn key={i} tone={done.includes(i) ? 'ghost' : 'primary'} disabled={done.includes(i)} onClick={() => runStep(i)}>
                      {done.includes(i) ? '✓ ' : ''}{st.label}
                    </Btn>
                  ))}
                  {nextStep >= 0 && scenario.steps.length > 1 && <Btn onClick={() => scenario.steps.forEach((_, i) => !done.includes(i) && runStep(i))}>Run all steps</Btn>}
                </div>
              </div>
              <div id="lab-network" className="scroll-mt-28">
                <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Step 2: let the network deliver the operations</div>
                <div className="flex flex-wrap gap-2">
                  <Btn tone="primary" disabled={!lab.transit.length} onClick={() => { lab.deliverAll('fifo'); bump(); }}>Deliver all</Btn>
                  <Btn disabled={!lab.transit.length} onClick={() => { lab.deliverAll('reverse'); bump(); }}>Deliver all (reverse order)</Btn>
                  <Btn tone="danger" onClick={() => reset()}>Reset scenario</Btn>
                </div>
              </div>
              <div className="text-xs text-slate-500"><b>Expected result:</b> {scenario.expected}</div>
            </div>
          </Card>

          <div className="flex gap-5"><Toggle label="show IDs" checked={showIds} onChange={setShowIds} /><Toggle label="show deleted (tombstones)" checked={showDeleted} onChange={setShowDeleted} /></div>

          <div id="lab-result" className="grid scroll-mt-28 gap-5 xl:grid-cols-[1fr_250px_1fr]">
            <PeerPanel lab={lab} peer="alice" showIds={showIds} showDeleted={showDeleted} />
            <Card title="Network" subtitle="operations in flight" reveal={false}>
              <div className="min-h-24 space-y-2 overflow-hidden">
                {lab.transit.length === 0 && <div className="text-xs text-slate-400">no operations in flight</div>}
                <AnimatePresence initial={false}>
                  {lab.transit.map((t) => {
                    const d = t.to === 'bob' ? 1 : -1;
                    return (
                      <motion.div key={t.id} custom={d} variants={packetVariants} initial="initial" animate="enter" exit="exit" layout className={`rounded border p-2 text-xs  ${t.dup ? 'border-slate-300 bg-slate-50' : t.from === 'alice' ? 'border-slate-200 bg-slate-50' : 'border-slate-200 bg-slate-50'}`}>
                        <div className="font-medium text-slate-700">{t.from === 'alice' ? 'Alice → Bob' : 'Bob → Alice'}{t.dup ? ' (duplicate)' : ''}</div>
                        <div className="text-slate-600">{t.label}</div>
                        <div className="mono mt-0.5 text-[10px] text-slate-400">{t.op.id}</div>
                        <div className="mt-1.5 flex gap-1.5">
                          <Btn onClick={() => { lab.deliver(t.id); bump(); }}>Deliver</Btn>
                          {!t.dup && <Btn tone="ghost" onClick={() => { lab.duplicate(t.id); bump(); }}>Duplicate</Btn>}
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            </Card>
            <PeerPanel lab={lab} peer="bob" showIds={showIds} showDeleted={showDeleted} />
          </div>

          <AnimatePresence>
            {lab.converged && allRun && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }}>
                <Callout tone="green" title="Converged">
                  <div className="flex flex-wrap items-center gap-3">
                    <svg width="28" height="28" viewBox="0 0 24 24" className="text-emerald-600"><motion.path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, delay: 0.1 }} /></svg>
                    <span>Alice and Bob now hold exactly the same document.</span>
                    <HashSwatch hash={lab.alice.stateHash()} label="Alice" />
                    <HashSwatch hash={lab.bob.stateHash()} label="Bob" />
                  </div>
                  {explanation && <p className="mt-2 text-sm"><b>Why this result: </b>{explanation}</p>}
                </Callout>
              </motion.div>
            )}
          </AnimatePresence>

          <Card id="lab-log" title="What happened" subtitle="step by step log" reveal={false}>
            <ol className="list-decimal space-y-0.5 pl-5 text-sm text-slate-600">
              {lab.notes.length === 0 && <li className="list-none text-slate-400">Start with step 1.</li>}
              <AnimatePresence initial={false}>
                {lab.notes.map((n, i) => <motion.li key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>{n}</motion.li>)}
              </AnimatePresence>
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

function PeerPanel({ lab, peer, showIds, showDeleted }: { lab: Lab; peer: Peer; showIds: boolean; showDeleted: boolean }) {
  const r = lab.replica(peer);
  return (
    <Card
      reveal={false}
      title={<span className="flex items-center gap-2"><span className={`flex h-6 w-6 items-center justify-center rounded-sm border border-slate-300 bg-slate-100 text-xs font-semibold text-slate-700`}>{peer === 'alice' ? 'A' : 'B'}</span>{peer === 'alice' ? 'Alice\'s copy' : 'Bob\'s copy'}</span>}
      right={r.pendingCount ? <Badge tone="amber" title="Received, but waiting for an operation it depends on">{r.pendingCount} pending</Badge> : undefined}
    >
      <div className="min-h-24"><DocTree nodes={r.fullView()} seq={ROOT} showIds={showIds} showDeleted={showDeleted} /></div>
      <div className="mt-2 text-[11px] text-slate-400">SHA-256 <HashSwatch hash={r.stateHash()} /></div>
    </Card>
  );
}
