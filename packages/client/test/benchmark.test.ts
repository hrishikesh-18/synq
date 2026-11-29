import { describe, expect, it } from 'vitest';
import { runBenchmark } from '../src/lib/benchmark';

describe('benchmark vs Yjs', () => {
  it('runs all four workloads and reports time and size for both engines', async () => {
    const seen: string[] = [];
    const rows = await runBenchmark({ typing: 200, merge: 20, nested: 5, gridRows: 5, gridCols: 3 }, (r) => seen.push(r.workload));
    expect(rows).toHaveLength(4);
    expect(seen).toHaveLength(4);
    for (const r of rows) {
      expect(r.synqMs).toBeGreaterThanOrEqual(0);
      expect(r.yjsMs).toBeGreaterThanOrEqual(0);
      expect(r.synqBytes).toBeGreaterThan(0);
      expect(r.yjsBytes).toBeGreaterThan(0);
    }
  });
});
