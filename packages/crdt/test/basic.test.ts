import { describe, expect, it } from 'vitest';
import { Replica, ROOT, childrenSeq } from '../src';
import { sync, syncAll } from './helpers';

const texts = (r: Replica) => r.view().map((n) => n.text);

describe('unique ids', () => {
  it('assigns globally unique, increasing Lamport ids', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const o1 = a.insertText(ROOT, 0, 'one');
    sync(a, b);
    const o2 = b.insertText(ROOT, 1, 'two');
    expect(o1.id).toBe('1@a');
    expect(o2.id).toBe('2@b'); // b advanced its clock after seeing a's op
    expect(new Set([o1.id, o2.id]).size).toBe(2);
  });
  it('rejects invalid replica ids', () => {
    expect(() => new Replica('bad@id')).toThrow();
  });
});

describe('sequential editing', () => {
  it('inserts in order, in the middle, and at the head', () => {
    const a = new Replica('a');
    a.insertText(ROOT, 0, 'b');
    a.insertText(ROOT, 1, 'd');
    a.insertText(ROOT, 1, 'c');
    a.insertText(ROOT, 0, 'a');
    expect(texts(a)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('handles a long typing chain without overflowing the stack', () => {
    const a = new Replica('a');
    for (let i = 0; i < 5000; i++) a.insertText(ROOT, i, 'k');
    expect(a.view()).toHaveLength(5000);
  });
});

describe('concurrent edits', () => {
  it('two users insert at the same position: both kept, same order everywhere', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const base = a.insertText(ROOT, 0, 'base');
    b.apply(base);
    a.insertText(ROOT, 1, 'from-a');
    b.insertText(ROOT, 1, 'from-b');
    syncAll([a, b]);
    expect(texts(a)).toEqual(texts(b));
    expect(texts(a)).toHaveLength(3);
    expect(a.debugState()).toBe(b.debugState());
  });
  it('concurrent setText converges to the highest-stamped write (last writer wins)', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const it = a.insertText(ROOT, 0, 'x');
    b.apply(it);
    a.setText(it.id, 'A');
    b.setText(it.id, 'B');
    syncAll([a, b]);
    expect(a.view()[0].text).toBe(b.view()[0].text);
  });
});

describe('nested lists', () => {
  it('builds a nested list and keeps it consistent under concurrent restructuring', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const parent = a.insertText(ROOT, 0, 'parent');
    b.apply(parent);
    a.insertText(childrenSeq(parent.id), 0, 'child-a');
    b.insertText(childrenSeq(parent.id), 0, 'child-b');
    a.insertText(ROOT, 1, 'sibling');
    syncAll([a, b]);
    expect(a.debugState()).toBe(b.debugState());
    expect(a.view()[0].children).toHaveLength(2);
    expect(a.view()).toHaveLength(2);
  });
});

describe('tombstone deletion', () => {
  it('delete hides the item but keeps a tombstone', () => {
    const a = new Replica('a');
    const op = a.insertText(ROOT, 0, 'gone');
    a.remove(op.id);
    expect(a.view()).toHaveLength(0);
    expect(a.elements().find((e) => e.id === op.id)?.deleted).toBe(true);
  });
  it('concurrent insert after a deleted item still lands correctly (origin tombstone is retained)', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const x = a.insertText(ROOT, 0, 'x');
    b.apply(x);
    a.remove(x.id);
    b.insertText(ROOT, 1, 'after-x'); // b still sees x
    syncAll([a, b]);
    expect(texts(a)).toEqual(['after-x']);
    expect(a.debugState()).toBe(b.debugState());
  });
  it('concurrent delete and edit of the same item: item stays deleted on both', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const x = a.insertText(ROOT, 0, 'x');
    b.apply(x);
    a.remove(x.id);
    b.setText(x.id, 'edited');
    syncAll([a, b]);
    expect(a.view()).toHaveLength(0);
    expect(a.debugState()).toBe(b.debugState());
  });
});

describe('delivery robustness', () => {
  it('buffers an op until its dependency arrives, then integrates it', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const first = a.insertText(ROOT, 0, 'first');
    const second = a.insertText(ROOT, 1, 'second');
    expect(b.apply(second)).toBe('pending'); // origin unknown yet
    expect(b.pendingCount).toBe(1);
    expect(b.apply(first)).toBe('applied');
    expect(b.pendingCount).toBe(0);
    expect(texts(b)).toEqual(['first', 'second']);
  });
  it('is idempotent: duplicate delivery changes nothing', () => {
    const a = new Replica('a');
    const b = new Replica('b');
    const op = a.insertText(ROOT, 0, 'once');
    expect(b.apply(op)).toBe('applied');
    expect(b.apply(op)).toBe('duplicate');
    expect(b.view()).toHaveLength(1);
  });
});
