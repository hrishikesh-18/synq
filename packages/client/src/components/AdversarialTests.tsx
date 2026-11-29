import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { runAdversarialSeed, type AdversarialResult } from '@synq/crdt';
import { Badge, Btn, Card, PageHeader, Stat } from './ui';

/** FR10: adversarial op-order testing, run live in the browser. */
export function AdversarialTests() {
  const [runs, setRuns] = useState(60);
  const [steps, setSteps] = useState(60);
  const [results, setResults] = useState<AdversarialResult[]>([]);
  const [running, setRunning] = useState(false);
  const stop = useRef(false);

  const start = async () => {
    stop.current = false; setResults([]); setRunning(true);
    const acc: AdversarialResult[] = [];
    for (let seed = 1; seed <= runs && !stop.current; seed++) {
      acc.push(runAdversarialSeed(seed, steps, 6));
      if (seed % 3 === 0 || seed === runs) { setResults([...acc]); await new Promise((r) => setTimeout(r, 0)); }
    }
    setResults([...acc]); setRunning(false);
  };

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const totalOps = results.reduce((a, r) => a + r.ops, 0);
  const totalMs = results.reduce((a, r) => a + r.ms, 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Adversarial Tests" />
      <Card title="Run the test" reveal={false} right={running ? <Btn tone="danger" onClick={() => { stop.current = true; }}>Stop</Btn> : <Btn tone="primary" onClick={() => void start()}>Run {runs} randomized runs</Btn>}>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">Runs <input type="number" min={1} max={500} value={runs} onChange={(e) => setRuns(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} className="w-20 rounded border border-slate-300 px-2 py-1" /></label>
          <label className="flex items-center gap-2">Edits per run <input type="number" min={10} max={300} value={steps} onChange={(e) => setSteps(Math.max(10, Math.min(300, Number(e.target.value) || 10)))} className="w-20 rounded border border-slate-300 px-2 py-1" /></label>
        </div>
        {results.length > 0 && (
          <div className="mt-5 space-y-4">
            <div className="h-2.5 overflow-hidden rounded-sm bg-slate-100"><motion.div className="h-2.5 rounded-sm bg-brand" animate={{ width: `${(results.length / runs) * 100}%` }} transition={{ duration: 0.2, ease: 'easeOut' }} /></div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Passed" value={`${passed} / ${results.length}`} tone={failed.length ? 'red' : 'green'} />
              <Stat label="Failed" value={failed.length} tone={failed.length ? 'red' : undefined} />
              <Stat label="Operations merged" value={totalOps} hint="across all runs" />
              <Stat label="Time" value={`${(totalMs / 1000).toFixed(2)} s`} />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {results.map((r, i) => (
                <motion.span
                  key={r.seed}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.15, delay: (i % 30) * 0.005 }}
                  
                  title={`seed ${r.seed}: ${r.ok ? `${r.ops} ops, ${r.trials} shuffled deliveries OK` : r.error}`}
                  className={`h-5 w-5 rounded ${r.ok ? 'bg-emerald-600' : 'bg-red-500'}`}
                />
              ))}
            </div>
            <AnimatePresence>
              {!running && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                  {failed.length === 0
                    ? <Badge tone="green">All {passed} runs converged: strong eventual consistency holds</Badge>
                    : <Badge tone="red">{failed.length} run(s) failed, first: seed {failed[0].seed} ({failed[0].error})</Badge>}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </Card>
    </div>
  );
}
