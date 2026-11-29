import { compareIds, type Op } from '@synq/crdt';

/**
 * Local persistence used for offline editing (FR8):
 *  - every operation this replica has seen (so a page reload rebuilds the document offline),
 *  - the outbox: local operations the server has not acknowledged yet,
 *  - the last server sequence number seen (so reconnecting only fetches what was missed).
 */
export interface PersistStore {
  loadOps(key: string): Promise<Op[]>;
  saveOp(key: string, op: Op): Promise<void>;
  loadOutbox(key: string): Promise<Op[]>;
  addOutbox(key: string, op: Op): Promise<void>;
  removeOutbox(key: string, opId: string): Promise<void>;
  getLastSeq(key: string): Promise<number>;
  setLastSeq(key: string, seq: number): Promise<void>;
  clear(key: string): Promise<void>;
}

const byLamport = (a: Op, b: Op) => compareIds(a.id, b.id);

/** In-memory fallback (tests, private browsing). */
export class MemoryPersist implements PersistStore {
  private ops = new Map<string, Map<string, Op>>();
  private outbox = new Map<string, Map<string, Op>>();
  private seq = new Map<string, number>();
  private m(map: Map<string, Map<string, Op>>, key: string) {
    let x = map.get(key);
    if (!x) map.set(key, (x = new Map()));
    return x;
  }
  async loadOps(key: string) { return [...this.m(this.ops, key).values()]; }
  async saveOp(key: string, op: Op) { this.m(this.ops, key).set(op.id, op); }
  async loadOutbox(key: string) { return [...this.m(this.outbox, key).values()].sort(byLamport); }
  async addOutbox(key: string, op: Op) { this.m(this.outbox, key).set(op.id, op); }
  async removeOutbox(key: string, opId: string) { this.m(this.outbox, key).delete(opId); }
  async getLastSeq(key: string) { return this.seq.get(key) ?? 0; }
  async setLastSeq(key: string, seq: number) { this.seq.set(key, seq); }
  async clear(key: string) { this.ops.delete(key); this.outbox.delete(key); this.seq.delete(key); }
}

const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

/** IndexedDB-backed persistence (browser). Database "synq_offline_db" with the object stores ops, outbox and meta. */
export class IndexedDbPersist implements PersistStore {
  private db?: Promise<IDBDatabase>;
  constructor(private name = 'synq_offline_db', private factory: IDBFactory = indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        const r = this.factory.open(this.name, 1);
        r.onupgradeneeded = () => {
          const db = r.result;
          db.createObjectStore('ops', { keyPath: ['key', 'id'] });
          db.createObjectStore('outbox', { keyPath: ['key', 'id'] });
          db.createObjectStore('meta', { keyPath: 'key' });
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return this.db;
  }
  private range(key: string) { return IDBKeyRange.bound([key, ''], [key, '\uffff']); }

  async loadOps(key: string) {
    const db = await this.open();
    const rows = await req(db.transaction('ops').objectStore('ops').getAll(this.range(key)));
    return rows.map((r) => r.op as Op);
  }
  async saveOp(key: string, op: Op) {
    const db = await this.open(); const tx = db.transaction('ops', 'readwrite');
    tx.objectStore('ops').put({ key, id: op.id, op }); await done(tx);
  }
  async loadOutbox(key: string) {
    const db = await this.open();
    const rows = await req(db.transaction('outbox').objectStore('outbox').getAll(this.range(key)));
    return rows.map((r) => r.op as Op).sort(byLamport);
  }
  async addOutbox(key: string, op: Op) {
    const db = await this.open(); const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put({ key, id: op.id, op }); await done(tx);
  }
  async removeOutbox(key: string, opId: string) {
    const db = await this.open(); const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').delete([key, opId]); await done(tx);
  }
  async getLastSeq(key: string) {
    const db = await this.open();
    const row = await req(db.transaction('meta').objectStore('meta').get(key));
    return (row?.lastSeq as number | undefined) ?? 0;
  }
  async setLastSeq(key: string, seq: number) {
    const db = await this.open(); const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key, lastSeq: seq }); await done(tx);
  }
  async clear(key: string) {
    const db = await this.open(); const tx = db.transaction(['ops', 'outbox', 'meta'], 'readwrite');
    tx.objectStore('ops').delete(this.range(key)); tx.objectStore('outbox').delete(this.range(key)); tx.objectStore('meta').delete(key);
    await done(tx);
  }
}

/** IndexedDB when available, otherwise memory. */
export function defaultPersist(): PersistStore {
  try { if (typeof indexedDB !== 'undefined') return new IndexedDbPersist(); } catch { /* fall through */ }
  return new MemoryPersist();
}
