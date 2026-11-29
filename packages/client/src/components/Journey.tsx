import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ROOT, childrenSeq, type Op } from '@synq/crdt';
import { Lab } from '../lib/lab';
import { describe } from '../lib/syncClient';
import { Btn, Card, HashSwatch, PageHeader, Toggle } from './ui';
import { DocTree } from './DocTree';

type Mode = 'normal' | 'ooo';

const STEPS = [
  { icon: '✎', short: 'Edit', title: '1 · You edit', text: 'Alice types a new item. Nothing has been sent anywhere yet: the editor only knows "insert this text after Eggs".' },
  { icon: '#', short: 'Lamport ID', title: '2 · Give it a unique ID', text: 'Every operation gets an ID made of the Lamport clock counter and the replica name. It is unique (the name is part of it) and comparable (the counter only goes up). Comparing IDs is what makes merging deterministic.' },
  { icon: '⚡', short: 'Apply locally', title: '3 · Apply to your own copy instantly', text: 'Alice\'s screen updates at once, without waiting for the network. This is why the editor feels instant, even offline.' },
  { icon: '📤', short: 'Outbox / Send', title: '4 · Queue it and send it', text: 'The operation waits in the outbox until the server confirms it. If Alice were offline it would stay in the outbox (IndexedDB) and survive a page reload.' },
  { icon: '🛡', short: 'Validate + Log', title: '5 · The server checks it and logs it', text: 'The server never edits the document. It validates the operation, checks it is not a duplicate, and appends it to the append-only log with the next sequence number.' },
  { icon: '📡', short: 'Broadcast', title: '6 · The server forwards it', text: 'The operation is sent to every other user in the document room. The sender does not get an echo.' },
  { icon: '🔗', short: 'Dependency check', title: '7 · Bob checks the dependencies', text: 'An operation says "put me after item X". Bob can only apply it if he already knows X. If not, the operation waits in the pending buffer instead of being lost.' },
  { icon: '🧬', short: 'CRDT merge', title: '8 · Bob merges it', text: 'Bob applies the operation with the RGA rule: items after the same anchor are ordered by ID, highest first. Deletes become tombstones and cell writes are last-writer-wins.' },
  { icon: '✅', short: 'Converge', title: '9 · Both copies are identical', text: 'Both users now hold exactly the same document, which the equal fingerprints prove. The same would be true whatever order the operations had arrived in.' },
];

interface Ctx { ops: Op[]; clockBefore: number; pendingMid: number }

/** Replays the journey up to step k on two real replicas, so every number on screen comes from the real engine. */
function build(k: number, text: string, mode: Mode): { lab: Lab; ctx: Ctx } {
  const lab = new Lab();
  lab.act('alice', 'insert "Eggs"', (r) => r.insertText(ROOT, 0, 'Eggs'));
  lab.deliverAll();
  lab.notes = [];
  const ctx: Ctx = { ops: [], clockBefore: lab.alice.lamport, pendingMid: 0 };
  const label = text.trim() || 'New item';
  if (k >= 2) {
    if (mode === 'normal') ctx.ops = [lab.act('alice', `insert "${label}"`, (r) => r.insertText(ROOT, 1, label))];
    else {
      const p = lab.act('alice', `insert "${label}"`, (r) => r.insertText(ROOT, 1, label));
      const c = lab.act('alice', 'add a sub-item', (r) => r.insertText(childrenSeq(p.id), 0, 'sub-item'));
      ctx.ops = [p, c];
    }
  }
  if (k >= 6 && mode === 'ooo') {
    const child = lab.transit.find((t) => t.op.id === ctx.ops[1].id);
    if (child) lab.deliver(child.id);
    ctx.pendingMid = lab.bob.pendingCount;
  }
  if (k >= 7) lab.deliverAll();
  return { lab, ctx };
}

const CHECKS = [
  'The operation has a known type and the right fields',
  'The ID looks like counter@replica',
  'The sender matches the replica that joined (no spoofing)',
  'The text is within the size limit',
  'The sender is within the rate limit',
  'It is not a duplicate (the ID is new)',
];

export function Journey() {
  const [k, setK] = useState(0);
  const [text, setText] = useState('Buy milk');
  const [mode, setMode] = useState<Mode>('normal');
  const [playing, setPlaying] = useState(false);
  const { lab, ctx } = useMemo(() => build(k, text, mode), [k, text, mode]);
  const last = STEPS.length - 1;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setK((v) => { if (v >= last) { setPlaying(false); return v; } return v + 1; }), 2400);
    return () => clearInterval(t);
  }, [playing, last]);

  const go = (v: number) => setK(Math.max(0, Math.min(last, v)));
  const step = STEPS[k];
  const op = ctx.ops[0];
  const where = k <= 3 ? 0 : k === 4 ? 1 : k === 5 ? 1.5 : 2;

  return (
    <div className="space-y-5">
      <PageHeader title="Operation Journey" />

      <Card reveal={false}>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-600">New item text
            <input value={text} maxLength={30} onChange={(e) => { setText(e.target.value); }} className="rounded border border-slate-300 px-2 py-1 text-sm focus:border-brand focus:outline-none" />
          </label>
          <Toggle label="Out-of-order delivery (watch the pending buffer)" checked={mode === 'ooo'} onChange={(v) => { setMode(v ? 'ooo' : 'normal'); setK(0); }} />
          <div className="ml-auto flex items-center gap-2">
            <Btn disabled={k === 0} onClick={() => { setPlaying(false); go(k - 1); }}>← Back</Btn>
            <Btn tone="primary" disabled={k === last} onClick={() => { setPlaying(false); go(k + 1); }}>Next step →</Btn>
            <Btn onClick={() => { if (k >= last) setK(0); setPlaying((p) => !p); }}>{playing ? '⏸ Pause' : '▶ Auto-play'}</Btn>
            <Btn tone="ghost" onClick={() => { setPlaying(false); setK(0); }}>Reset</Btn>
          </div>
        </div>

        {/* pipeline */}
        <div className="relative mt-6 overflow-x-auto pb-2">
          <div className="relative mx-auto flex min-w-[820px] items-start justify-between">
            <div className="absolute left-6 right-6 top-6 h-0.5 bg-slate-200" />
            <motion.div className="absolute left-6 top-6 h-0.5 bg-brand" animate={{ width: `calc((100% - 3rem) * ${k / last})` }} transition={{ duration: 0.2, ease: 'easeOut' }} />
            {STEPS.map((s, i) => (
              <button key={s.short} onClick={() => { setPlaying(false); go(i); }} className="relative z-10 flex w-20 flex-col items-center gap-1.5 text-center">
                <motion.span
                  animate={{ backgroundColor: i <= k ? '#0f62fe' : '#ffffff', color: i <= k ? '#ffffff' : '#64748b' }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-300 text-base"
                  style={{ border: '1px solid #cbd5e1' }}
                >
                  {i < k ? '✓' : s.icon}
                </motion.span>
                <span className={`text-[11px] font-medium leading-3 ${i === k ? 'text-brand-dark' : 'text-slate-500'}`}>{s.short}</span>
              </button>
            ))}
            <motion.span
              className="pointer-events-none absolute top-[18px] z-20 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-brand"
              style={{ boxShadow: '0 0 16px 5px rgba(124,58,237,0.45)' }}
              animate={{ left: `calc(2.5rem + (100% - 5rem) * ${k / last})` }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            />
          </div>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card reveal={false} title={step.title}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={k + mode} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.25 }} className="space-y-3">
              <p className="text-sm leading-6 text-slate-600">{step.text}</p>
              <div className="rounded bg-slate-900 p-3 text-xs leading-5 text-slate-100">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Real data from the engine</div>
                <Data k={k} ctx={ctx} lab={lab} text={text} mode={mode} op={op} />
              </div>
            </motion.div>
          </AnimatePresence>
        </Card>

        <div className="space-y-5">
          <Card reveal={false} title="Where is the operation?">
            <div className="flex items-center justify-between px-2 py-2">
              {['Alice', 'Server', 'Bob'].map((n, i) => (
                <div key={n} className="flex flex-1 items-center">
                  <motion.div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded border text-xs font-semibold ${Math.round(where) === i ? 'border-brand bg-blue-50 text-brand' : 'border-slate-300 bg-white text-slate-700'}`}>{n}</motion.div>
                  {i < 2 && <div className="relative mx-1 h-0.5 flex-1 bg-slate-200">{Math.floor(where) === i && where % 1 !== 0 && <motion.span layoutId="packet" className="absolute -top-1.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-brand" />}</div>}
                </div>
              ))}
            </div>
            <div className="text-center text-xs text-slate-400">{k <= 3 ? 'still on Alice\'s device' : k === 4 ? 'on the server' : k === 5 ? 'travelling to Bob' : 'on Bob\'s device'}</div>
          </Card>
          <div className="grid gap-5 sm:grid-cols-2">
            <Card reveal={false} title="Alice's copy">
              <DocTree nodes={lab.alice.fullView()} seq={ROOT} showIds showDeleted={false} />
              <div className="mt-2 text-[11px] text-slate-400"><HashSwatch hash={lab.alice.stateHash()} label="Alice" /></div>
            </Card>
            <Card reveal={false} title="Bob's copy" right={lab.bob.pendingCount ? <span className="rounded-sm bg-slate-100 px-2 py-0.5 text-xs font-medium text-amber-800">{lab.bob.pendingCount} pending</span> : undefined}>
              <DocTree nodes={lab.bob.fullView()} seq={ROOT} showIds showDeleted={false} />
              <div className="mt-2 text-[11px] text-slate-400"><HashSwatch hash={lab.bob.stateHash()} label="Bob" /></div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function Line({ children, tone = 'text-slate-100' }: { children: ReactNode; tone?: string }) {
  return <div className={`mono ${tone}`}>{children}</div>;
}

function Data({ k, ctx, lab, text, mode, op }: { k: number; ctx: Ctx; lab: Lab; text: string; mode: Mode; op?: Op }) {
  const label = text.trim() || 'New item';
  const json = (o: Op) => JSON.stringify(o);
  if (k === 0) return <><Line>action: insert "{label}" after "Eggs"</Line><Line tone="text-slate-400">// nothing sent, no ID yet</Line></>;
  if (k === 1) return <><Line>Alice's Lamport clock = {ctx.clockBefore}</Line><Line>next counter = {ctx.clockBefore} + 1 = {ctx.clockBefore + 1}</Line><Line tone="text-emerald-300">new operation ID = {ctx.clockBefore + 1}@alice</Line><Line tone="text-slate-400">// counter first, then replica name</Line></>;
  if (!op) return null;
  if (k === 2) return <><Line>{json(op)}</Line><Line tone="text-emerald-300">Alice's document already shows "{label}"</Line>{mode === 'ooo' && <Line tone="text-slate-400">// plus a sub-item that depends on "{label}"</Line>}</>;
  if (k === 3) return <><Line>outbox = [{ctx.ops.map((o) => o.id).join(', ')}]</Line><Line tone="text-amber-300">status: waiting for the server to acknowledge</Line><Line tone="text-slate-400">// offline? it stays here, saved in IndexedDB</Line></>;
  if (k === 4) return (
    <>
      {CHECKS.map((c, i) => <motion.div key={c} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.18 }} className="text-emerald-300">✓ {c}</motion.div>)}
      {ctx.ops.map((o, i) => <motion.div key={o.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2 + i * 0.2 }} className="mono mt-1 text-sky-300">log #{2 + i} ← {o.id} ({describe(o)})</motion.div>)}
    </>
  );
  if (k === 5) return <><Line>room doc:demo = [alice, bob]</Line><Line tone="text-sky-300">emit "op" to bob: {ctx.ops.map((o) => o.id).join(', ')}</Line><Line tone="text-slate-400">// the sender (alice) gets only an acknowledgment</Line></>;
  if (k === 6) {
    if (mode === 'ooo') {
      const child = ctx.ops[1];
      return <><Line>received {child.id} first (the sub-item)</Line><Line>it needs its parent {ctx.ops[0].id}</Line><Line>Bob knows {ctx.ops[0].id}? <span className="text-red-300">no</span></Line><Line tone="text-amber-300">→ held in the pending buffer ({ctx.pendingMid} pending)</Line></>;
    }
    return <><Line>{op.id} says: insert after {op.t === 'ins' ? op.origin : '-'}</Line><Line>Bob knows {op.t === 'ins' ? op.origin : '-'}? <span className="text-emerald-300">yes</span></Line><Line tone="text-emerald-300">→ ready to apply</Line></>;
  }
  if (k === 7) return <><Line>anchor {op.t === 'ins' ? op.origin : '-'} gets the new child {op.id}</Line><Line>siblings of one anchor are sorted by ID, highest first</Line>{mode === 'ooo' && <Line tone="text-emerald-300">parent {ctx.ops[0].id} arrived → buffered {ctx.ops[1].id} applied automatically</Line>}<Line tone="text-emerald-300">pending on Bob: {lab.bob.pendingCount}</Line></>;
  return <><Line>Alice  {lab.alice.stateHash().slice(0, 24)}…</Line><Line>Bob    {lab.bob.stateHash().slice(0, 24)}…</Line><Line tone={lab.converged ? 'text-emerald-300' : 'text-red-300'}>{lab.converged ? 'identical → converged ✓' : 'different'}</Line></>;
}
