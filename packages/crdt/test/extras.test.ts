import { describe, expect, it } from 'vitest';
import { Replica, ROOT, childrenSeq, hashString, runAdversarial, runAdversarialSeed, sha256Hex, shortHash } from '../src';
import { syncAll } from './helpers';

describe('fullView (tombstones + origins)', () => {
  it('keeps deleted items with a deleted flag and origin, while view() hides them', () => {
    const a = new Replica('a');
    const x = a.insertText(ROOT, 0, 'x');
    a.insertText(ROOT, 1, 'y');
    a.remove(x.id);
    expect(a.view().map((n) => n.text)).toEqual(['y']);
    expect(a.fullView().map((n) => [n.text, n.deleted, n.origin])).toEqual([['x', true, null], ['y', false, x.id]]);
  });
  it('shows nested children and tombstoned grid rows/columns', () => {
    const a = new Replica('a');
    const p = a.insertText(ROOT, 0, 'parent');
    a.insertText(childrenSeq(p.id), 0, 'child');
    const g = a.insertGrid(ROOT, 1);
    const r = a.addRow(g.id, 0);
    const c = a.addCol(g.id, 0);
    a.setCell(g.id, r.id, c.id, 'v');
    a.remove(r.id);
    const full = a.fullView();
    expect(full[0].children[0].text).toBe('child');
    expect(full[1].grid!.rows[0]).toMatchObject({ deleted: true, cells: ['v'] });
    expect(a.view()[1].grid!.rows).toHaveLength(0);
  });
});

describe('SHA-256 state hash', () => {
  it('matches the official SHA-256 test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(sha256Hex('é'.repeat(100))).toHaveLength(64);
  });
  it('is equal for converged replicas and different for diverged ones', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    a.insertText(ROOT, 0, 'one');
    expect(a.stateHash()).not.toBe(b.stateHash());
    syncAll([a, b]);
    expect(a.stateHash()).toBe(b.stateHash());
    expect(a.stateHash()).toHaveLength(64);
    expect(shortHash(a.stateHash())).toHaveLength(16);
    expect(hashString('abc')).toBe(sha256Hex('abc'));
  });
  it('exposes the Lamport clock', () => {
    const a = new Replica('a');
    a.insertText(ROOT, 0, 'x');
    a.insertText(ROOT, 1, 'y');
    expect(a.lamport).toBe(2);
  });
});

describe('adversarial runner (used by the UI)', () => {
  it('passes a single seed and reports counts', () => {
    const r = runAdversarialSeed(7);
    expect(r.ok).toBe(true);
    expect(r.ops).toBeGreaterThan(10);
  });
  it('passes 15 seeds', () => {
    expect(runAdversarial(15).every((r) => r.ok)).toBe(true);
  });
});
