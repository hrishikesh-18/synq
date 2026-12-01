import { io, type Socket } from 'socket.io-client';
import { Replica, type Op } from '@synq/crdt';
import type { PersistStore } from './persist';

export type Status = 'connecting' | 'online' | 'offline';

/** One line of the client-side activity feed. */
export interface FeedItem {
  at: number;
  kind: 'local' | 'remote' | 'acked' | 'buffered' | 'system' | 'error';
  text: string;
}

export interface SyncOptions {
  url: string;
  docId: string;
  replicaId: string;
  store: PersistStore;
  /** How often the client reports its state hash to the server (convergence dashboard). 0 = never. */
  reportEveryMs?: number;
  /** Login token. Required for documents that belong to accounts. */
  token?: string;
  /** Called when the server refuses the token (expired or invalid): the app signs the user out. */
  onAuthError?: () => void;
}

export type DocRole = 'owner' | 'editor' | 'viewer';
export interface Person { replicaId: string; userId: string | null; name: string; role: DocRole | null }
/** Something a user did, with how to take it back and do it again (undo/redo is per user: only your own actions). */
export interface UndoEntry { label: string; undo: (r: Replica) => Op[]; redo: (r: Replica) => Op[] }

interface AckResult { ok: boolean; seq?: number; duplicate?: boolean; error?: string; ops?: { seq: number; op: Op }[]; role?: DocRole }

/**
 * One collaborating client: a CRDT replica + a Socket.io connection + an offline outbox.
 *
 *  local edit  -> apply to replica at once -> save to outbox -> send to server when online -> server acks -> outbox cleared
 *  remote op   -> apply to replica (merge) -> persisted
 *  go offline  -> edits keep working and queue in the outbox (IndexedDB)
 *  reconnect   -> join with lastSeq (fetch missed ops), then flush the outbox   (FR8, FR9)
 */
export class SyncClient {
  readonly replica: Replica;
  status: Status = 'offline';
  presence = 0;
  peers: string[] = [];
  /** Everyone in the document right now (names come from their accounts). */
  people: Person[] = [];
  /** Your role in this document (viewers are read-only). Anonymous demo documents give 'editor'. */
  role: DocRole | null = null;
  /** Set when the server removed you from the document (access revoked, document deleted). */
  kickedReason: string | null = null;
  /** The last error the server gave for a join or an operation (e.g. read-only). */
  lastError: string | null = null;
  undoStack: UndoEntry[] = [];
  redoStack: UndoEntry[] = [];
  /** What the other users are editing right now: replicaId -> item or cell id. */
  cursors: Record<string, string | null> = {};
  lastSeq = 0;
  outbox: Op[] = [];
  feed: FeedItem[] = [];
  rtts: number[] = [];
  acked = 0;
  duplicatesIgnored = 0;
  /** Remote operations received (not counting duplicates). */
  received = 0;
  version = 0;

  private socket?: Socket;
  private listeners = new Set<() => void>();
  private flushing = false;
  private reportTimer?: ReturnType<typeof setInterval>;
  private wantOnline = true;
  private disposed = false;
  readonly key: string;

  constructor(public opts: SyncOptions) {
    this.replica = new Replica(opts.replicaId);
    this.key = `${opts.docId}::${opts.replicaId}`;
  }

  // ── React integration ──
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getVersion = () => this.version;
  private changed() { this.version++; for (const l of this.listeners) l(); }
  private log(kind: FeedItem['kind'], text: string) {
    this.feed.push({ at: Date.now(), kind, text });
    if (this.feed.length > 120) this.feed.shift();
  }

  get avgRtt(): number | null {
    return this.rtts.length ? this.rtts.reduce((a, b) => a + b, 0) / this.rtts.length : null;
  }
  get isOnline() { return this.status === 'online'; }
  /** True unless the user switched this client to offline mode. */
  get wantsOnline() { return this.wantOnline; }

  /** Restore persisted state (works offline after a reload), then connect. */
  async start(): Promise<void> {
    const s = this.opts.store;
    const ops = await s.loadOps(this.key);
    this.replica.applyAll(ops);
    this.outbox = await s.loadOutbox(this.key);
    this.lastSeq = await s.getLastSeq(this.key);
    if (ops.length) this.log('system', `restored ${ops.length} operation(s) from local storage (${this.outbox.length} waiting to be sent)`);
    this.changed();
    if (this.wantOnline) this.connect();
  }

  setOnline(on: boolean): void {
    this.wantOnline = on;
    if (on) this.connect();
    else {
      this.log('system', 'went offline: edits are kept in the outbox');
      this.socket?.disconnect();
      this.status = 'offline';
      this.peers = [];
      this.cursors = {};
      this.stopReports();
      this.changed();
    }
  }

  get readOnly() { return this.role === 'viewer' || this.kickedReason !== null; }
  get canUndo() { return this.undoStack.length > 0 && !this.readOnly; }
  get canRedo() { return this.redoStack.length > 0 && !this.readOnly; }

  /** Make a local edit. `fn` calls one of the replica's editing methods and returns the operation. */
  async mutate(fn: (r: Replica) => Op): Promise<Op> {
    return (await this.mutateMany((r) => [fn(r)]))[0];
  }

  /** Several operations that belong together (one user action). */
  async mutateMany(fn: (r: Replica) => Op[]): Promise<Op[]> {
    if (this.readOnly) throw new Error('read-only');
    const ops = fn(this.replica);
    for (const op of ops) {
      this.outbox.push(op);
      this.log('local', `${describe(op)}  [${op.id}]`);
    }
    this.changed();
    for (const op of ops) {
      await this.opts.store.saveOp(this.key, op);
      await this.opts.store.addOutbox(this.key, op);
    }
    void this.flush();
    return ops;
  }

  /** Make an edit that can be undone. `entry` says how to take it back and redo it. */
  async act(fn: (r: Replica) => Op[], entry: (ops: Op[]) => Omit<UndoEntry, 'redo'> & { redo?: UndoEntry['redo'] }): Promise<Op[]> {
    const ops = await this.mutateMany(fn);
    const e = entry(ops);
    this.undoStack.push({ label: e.label, undo: e.undo, redo: e.redo ?? ((r) => ops.map((o) => redoOf(r, o))) });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.changed();
    return ops;
  }

  async undo(): Promise<void> {
    const e = this.undoStack.pop();
    if (!e || this.readOnly) return;
    await this.mutateMany((r) => e.undo(r));
    this.redoStack.push(e);
    this.log('system', `undo: ${e.label}`);
    this.changed();
  }

  async redo(): Promise<void> {
    const e = this.redoStack.pop();
    if (!e || this.readOnly) return;
    await this.mutateMany((r) => e.redo(r));
    this.undoStack.push(e);
    this.log('system', `redo: ${e.label}`);
    this.changed();
  }

  /** Tell the other users which item or cell this user is editing (null = none). */
  setCursor(itemId: string | null): void {
    if (this.socket?.connected) this.socket.emit('cursor', { itemId });
  }

  dispose(): void {
    this.disposed = true;
    this.stopReports();
    this.socket?.disconnect();
    this.listeners.clear();
  }

  // ── networking ──
  private connect(): void {
    if (this.disposed || this.socket?.connected) return;
    this.status = 'connecting';
    this.changed();
    if (!this.socket) {
      const socket = io(this.opts.url, {
        transports: ['websocket'], reconnection: true, reconnectionDelay: 500, reconnectionDelayMax: 3000,
        auth: this.opts.token ? { token: this.opts.token } : undefined,
      });
      this.socket = socket;
      socket.on('connect', () => void this.onConnect());
      socket.on('disconnect', () => {
        if (this.disposed) return;
        this.status = this.wantOnline ? 'connecting' : 'offline';
        this.peers = [];
        this.cursors = {};
        this.stopReports();
        this.log('system', 'connection lost');
        this.changed();
      });
      socket.on('connect_error', (err: Error) => {
        if (err.message === 'invalid token') { this.opts.onAuthError?.(); socket.disconnect(); this.status = 'offline'; this.changed(); return; }
        if (this.status !== 'offline') { this.status = this.wantOnline ? 'connecting' : 'offline'; this.changed(); }
      });
      socket.on('kicked', (m: { reason?: string }) => {
        this.kickedReason = m.reason ?? 'you no longer have access';
        this.log('error', this.kickedReason);
        this.changed();
      });
      socket.on('presence', (p: { count: number; peers?: string[]; people?: Person[] }) => {
        this.people = p.people ?? [];
        const me = this.people.find((x) => x.replicaId === this.opts.replicaId);
        if (me?.role && me.role !== this.role) { this.role = me.role; this.log('system', `your role is now ${me.role}`); }
        this.presence = p.count;
        this.peers = (p.peers ?? []).filter((x) => x !== this.opts.replicaId);
        for (const id of Object.keys(this.cursors)) if (!this.peers.includes(id)) delete this.cursors[id];
        this.changed();
      });
      socket.on('cursor', (m: { replicaId: string; itemId: string | null }) => { this.cursors[m.replicaId] = m.itemId; this.changed(); });
      socket.on('op', (m: { op: Op; seq: number }) => void this.onRemote(m.op, m.seq));
    } else {
      this.socket.connect();
    }
  }

  private emit(ev: string, payload: unknown, timeoutMs = 5000): Promise<AckResult> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) return resolve({ ok: false, error: 'offline' });
      this.socket.timeout(timeoutMs).emit(ev, payload, (err: Error | null, res: AckResult) => resolve(err ? { ok: false, error: 'timeout' } : res));
    });
  }

  private async onConnect(): Promise<void> {
    const res = await this.emit('join', { docId: this.opts.docId, replicaId: this.opts.replicaId, lastSeq: this.lastSeq });
    if (!res.ok) { this.lastError = res.error ?? 'join failed'; this.log('error', `join failed: ${res.error}`); this.changed(); return; }
    this.lastError = null;
    this.kickedReason = null;
    this.role = res.role ?? 'editor';
    let merged = 0;
    for (const s of res.ops ?? []) {
      const before = this.replica.log.length;
      this.replica.apply(s.op);
      if (this.replica.log.length > before) merged++;
      await this.opts.store.saveOp(this.key, s.op);
      this.lastSeq = Math.max(this.lastSeq, s.seq);
    }
    await this.opts.store.setLastSeq(this.key, this.lastSeq);
    this.status = 'online';
    this.log('system', `joined "${this.opts.docId}": replayed ${res.ops?.length ?? 0} operation(s) from the server log (${merged} new)`);
    this.changed();
    this.startReports();
    void this.flush();
  }

  private async onRemote(op: Op, seq: number): Promise<void> {
    const before = this.replica.log.length;
    const result = this.replica.apply(op);
    if (result === 'duplicate') this.duplicatesIgnored++;
    else this.received++;
    this.lastSeq = Math.max(this.lastSeq, seq);
    const released = this.replica.log.length - before > 1 ? '  (+ buffered ops released)' : '';
    this.log(result === 'pending' ? 'buffered' : 'remote', `${describe(op)}  [${op.id}]${result === 'pending' ? '  (waiting for a dependency)' : released}`);
    this.changed();
    await this.opts.store.saveOp(this.key, op);
    await this.opts.store.setLastSeq(this.key, this.lastSeq);
  }

  private async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.outbox.length && this.status === 'online') {
        const op = this.outbox[0];
        const t0 = performance.now();
        const res = await this.emit('op', { op });
        if (!res.ok && (res.error === 'offline' || res.error === 'timeout')) break; // retry after reconnect
        if (res.ok) {
          this.rtts.push(performance.now() - t0);
          if (this.rtts.length > 30) this.rtts.shift();
          this.acked++;
          this.lastSeq = Math.max(this.lastSeq, res.seq ?? 0);
          this.log('acked', `server accepted ${op.id} as #${res.seq}${res.duplicate ? ' (duplicate)' : ''}`);
        } else {
          this.lastError = res.error ?? null;
          this.log('error', `server rejected ${op.id}: ${res.error}`);
        }
        this.outbox.shift();
        await this.opts.store.removeOutbox(this.key, op.id);
        await this.opts.store.setLastSeq(this.key, this.lastSeq);
        this.changed();
      }
    } finally {
      this.flushing = false;
    }
  }

  private startReports(): void {
    this.stopReports();
    const every = this.opts.reportEveryMs ?? 1500;
    if (!every) return;
    const send = () => { if (this.socket?.connected) this.socket.emit('report', { hash: this.replica.stateHash(), opCount: this.replica.log.length, pending: this.outbox.length, rttMs: this.avgRtt }); };
    send();
    this.reportTimer = setInterval(send, every);
  }
  private stopReports(): void { if (this.reportTimer) clearInterval(this.reportTimer); this.reportTimer = undefined; }
}

/** Short human description of an operation. */
export function describe(op: Op): string {
  switch (op.t) {
    case 'ins': return `insert ${op.kind}${op.text ? ` "${op.text}"` : ''} after ${op.origin ?? 'start'}`;
    case 'del': return `delete ${op.target}`;
    case 'res': return `restore ${op.target}`;
    case 'txt': return `set text of ${op.target} to "${op.text}"`;
    case 'cell': return `set cell (${op.row}, ${op.col}) = "${op.value}"`;
  }
}

/** "alice-x7k2" -> "alice" (display name of a replica). */
export const displayName = (replicaId: string) => replicaId.replace(/-[a-z0-9]{4}$/, '');

/** Redo of an op that was already created once: re-do its effect with a fresh id (a new, later operation). */
function redoOf(r: Replica, op: Op): Op {
  switch (op.t) {
    case 'del': return r.remove(op.target);
    case 'res': return r.restore(op.target);
    case 'txt': return r.setText(op.target, op.text);
    case 'cell': return r.setCell(op.grid, op.row, op.col, op.value);
    case 'ins': return r.restore(op.id);
  }
}
