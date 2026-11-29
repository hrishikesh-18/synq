import { describe, expect, it } from 'vitest';
import { SCENARIOS, startScenario } from '../src/lib/lab';

describe('conflict lab scenarios', () => {
  for (const s of SCENARIOS) {
    it(`${s.id}: both users converge after delivery (fifo and reverse)`, () => {
      for (const order of ['fifo', 'reverse'] as const) {
        const lab = startScenario(s);
        expect(lab.converged).toBe(true); // shared starting state
        for (const step of s.steps) step.run(lab);
        lab.deliverAll(order);
        expect(lab.transit).toHaveLength(0);
        expect(lab.alice.pendingCount + lab.bob.pendingCount).toBe(0);
        expect(lab.converged).toBe(true);
      }
    });
  }

  const get = (id: string) => SCENARIOS.find((s) => s.id === id)!;

  it('same-position: both inserts survive', () => {
    const lab = startScenario(get('same-position'));
    get('same-position').steps.forEach((st) => st.run(lab));
    expect(lab.converged).toBe(false); // concurrent edits not delivered yet
    lab.deliverAll();
    expect(lab.alice.view().map((n) => n.text).sort()).toEqual(['Bread', 'Eggs', 'Milk']);
    expect(lab.alice.view().map((n) => n.text)).toEqual(lab.bob.view().map((n) => n.text));
  });

  it('delete-vs-edit: the item stays deleted but is kept as a tombstone', () => {
    const s = get('delete-vs-edit');
    const lab = startScenario(s);
    s.steps.forEach((st) => st.run(lab));
    lab.deliverAll();
    expect(lab.alice.view()).toHaveLength(0);
    expect(lab.alice.fullView()[0]).toMatchObject({ deleted: true, text: 'Call dentist at 5pm' });
  });

  it('child-of-deleted: the sub-task is kept under the tombstoned parent', () => {
    const s = get('child-of-deleted');
    const lab = startScenario(s);
    s.steps.forEach((st) => st.run(lab));
    lab.deliverAll();
    expect(lab.alice.view()).toHaveLength(0);
    expect(lab.bob.fullView()[0]).toMatchObject({ deleted: true });
    expect(lab.bob.fullView()[0].children[0].text).toBe('Write report');
  });

  it('out-of-order: the second operation waits as pending, then is applied', () => {
    const s = get('out-of-order');
    const lab = startScenario(s);
    s.steps.forEach((st) => st.run(lab));
    const [first, second] = lab.transit.map((t) => t.id);
    lab.deliver(second);
    expect(lab.bob.pendingCount).toBe(1);
    expect(lab.bob.view()).toHaveLength(0);
    lab.deliver(first);
    expect(lab.bob.pendingCount).toBe(0);
    expect(lab.bob.view().map((n) => n.text)).toEqual(['First', 'Second']);
  });

  it('duplicate: a repeated operation is ignored', () => {
    const s = get('duplicate');
    const lab = startScenario(s);
    s.steps.forEach((st) => st.run(lab));
    lab.duplicate(lab.transit[0].id);
    expect(lab.transit).toHaveLength(2);
    lab.deliverAll();
    expect(lab.bob.view().map((n) => n.text)).toEqual(['Once']);
    expect(lab.notes.some((n) => n.includes('duplicate'))).toBe(true);
  });

  it('cell-lww: both users end with the same single cell value', () => {
    const s = get('cell-lww');
    const lab = startScenario(s);
    s.steps.forEach((st) => st.run(lab));
    lab.deliverAll();
    const a = lab.alice.view()[0].grid!.rows[0].cells[0];
    expect(['10', '20']).toContain(a);
    expect(lab.bob.view()[0].grid!.rows[0].cells[0]).toBe(a);
  });
});

describe('scenario explanations (computed from the real operation IDs)', () => {
  const get = (id: string) => SCENARIOS.find((s) => s.id === id)!;
  for (const id of ['same-position', 'nested', 'cell-lww']) {
    it(`${id}: explains which ID wins and why`, () => {
      const s = get(id);
      const lab = startScenario(s);
      expect(s.explain!(lab)).toBeNull(); // nothing to explain before both users edited
      s.steps.forEach((st) => st.run(lab));
      lab.deliverAll();
      const text = s.explain!(lab)!;
      expect(text).toMatch(/beats/);
      expect(text).toMatch(/\d+@(alice|bob)/);
      expect(text).toMatch(/because (its counter|both counters)/);
    });
  }
});
