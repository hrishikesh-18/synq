import { useState } from 'react';
import { motion } from 'framer-motion';
import { DEFAULT_BENCH, runBenchmark, type BenchConfig, type BenchRow } from '../lib/benchmark';
import { Btn, Card, PageHeader } from './ui';

const PRESETS: Record<string, BenchConfig> = {
  Small: { typing: 500, merge: 50, nested: 15, gridRows: 15, gridCols: 6 },
  Medium: DEFAULT_BENCH,
  Large: { typing: 6000, merge: 400, nested: 100, gridRows: 80, gridCols: 15 },
};
const fmtBytes = (n: number) => (n > 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);

/** FR12: throughput benchmark of Synq against Yjs, run live in the browser. */
export function Benchmark() {
  const [preset, setPreset] = useState('Medium');
  const [rows, setRows] = useState<BenchRow[]>([]);
  const [running, setRunning] = useState(false);

  const run = async () => { setRows([]); setRunning(true); await runBenchmark(PRESETS[preset], (r) => setRows((x) => [...x, r])); setRunning(false); };

  return (
    <div className="space-y-5">
      <PageHeader title="Benchmark vs Yjs" />
      <Card reveal={false} title="Results" right={
        <div className="flex items-center gap-2">
          <select value={preset} onChange={(e) => setPreset(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs" disabled={running}>{Object.keys(PRESETS).map((p) => <option key={p}>{p}</option>)}</select>
          <Btn tone="primary" disabled={running} onClick={() => void run()}>{running ? 'Running…' : 'Run benchmark'}</Btn>
        </div>
      }>
        {rows.length === 0 ? <div className="text-sm text-slate-400">Press "Run benchmark". Four workloads run: typing, concurrent merge, nested lists and a filled table.</div> : (
          <div className="space-y-5">
            {rows.map((r, i) => {
              const max = Math.max(r.synqMs, r.yjsMs, 0.001);
              const ratio = r.yjsMs > 0 ? r.synqMs / r.yjsMs : 1;
              return (
                <motion.div key={r.workload} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="rounded border border-slate-100 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div><div className="text-sm font-medium text-slate-800">{r.workload}</div><div className="text-xs text-slate-400">{r.size}</div></div>
                    <span className={`rounded-sm px-2 py-0.5 text-xs font-medium ${ratio <= 1 ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-50 text-amber-800'}`}>
                      Synq is {ratio <= 1 ? `${(1 / Math.max(ratio, 0.001)).toFixed(1)}× faster` : `${ratio.toFixed(1)}× slower`}
                    </span>
                  </div>
                  <Bar label="Synq" ms={r.synqMs} max={max} gradient="bg-brand" bytes={fmtBytes(r.synqBytes)} />
                  <Bar label="Yjs" ms={r.yjsMs} max={max} gradient="bg-slate-400" bytes={fmtBytes(r.yjsBytes)} />
                </motion.div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

const Bar = ({ label, ms, max, gradient, bytes }: { label: string; ms: number; max: number; gradient: string; bytes: string }) => (
  <div className="mt-1.5 flex items-center gap-3 text-xs">
    <span className="w-8 text-slate-500">{label}</span>
    <div className="h-3 flex-1 overflow-hidden rounded-sm bg-slate-100">
      <motion.div className={`h-3 rounded-sm ${gradient}`} initial={{ width: 0 }} animate={{ width: `${Math.max((ms / max) * 100, 1.5)}%` }} transition={{ duration: 0.2, delay: 0.15 }} />
    </div>
    <span className="mono w-20 text-right">{ms.toFixed(1)} ms</span>
    <span className="mono w-16 text-right text-slate-400">{bytes}</span>
  </div>
);
