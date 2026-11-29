import http from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import { Replica } from '@synq/crdt';
import type { OpStore } from './store';
import { ValidationError, opReplica, validateCursor, validateDocId, validateOp, validateReplicaId } from './validate';

export interface ServerOptions {
  store: OpStore;
  /** CORS origin for the browser client, e.g. http://localhost:5173. Default: allow all (dev). */
  corsOrigin?: string;
  /** Per-socket rate limit for incoming ops. Default 500/second. */
  maxOpsPerSecond?: number;
  /** Folder with the built web client (packages/client/dist). When it exists the server serves it too. */
  staticDir?: string;
}

interface SocketData {
  docId?: string;
  replicaId?: string;
  windowStart: number;
  windowCount: number;
}

/** One line of the live server activity feed (shown in the Server Inspector). */
export interface ServerEvent {
  id: number;
  at: number;
  kind: 'connect' | 'join' | 'leave' | 'op' | 'duplicate' | 'reject';
  docId?: string;
  replica?: string;
  opId?: string;
  opType?: string;
  seq?: number;
  reason?: string;
  detail?: string;
}

export interface ClientInfo {
  socketId: string;
  docId: string;
  replicaId: string;
  connectedAt: number;
  hash?: string;
  opCount?: number;
  pending?: number;
  rttMs?: number | null;
  reportedAt?: number;
}

type Ack = (res: unknown) => void;
const ackOf = (cb: unknown): Ack => (typeof cb === 'function' ? (cb as Ack) : () => {});
const roomOf = (docId: string) => `doc:${docId}`;
const MAX_EVENTS = 300;

function rejectReason(message: string): string {
  if (message.startsWith('rate limit')) return 'rate limit';
  if (message.includes('replicaId')) return 'spoofed sender';
  if (message.includes('join a document')) return 'not joined';
  return 'invalid operation';
}

export function createSynqServer(options: ServerOptions) {
  const { store, corsOrigin = '*', maxOpsPerSecond = 500, staticDir } = options;

  // ── live statistics and activity feed (in memory) ──
  const stats = {
    startedAt: Date.now(),
    opsAccepted: 0,
    opsDuplicate: 0,
    opsRejected: 0,
    rejectReasons: {} as Record<string, number>,
    joins: 0,
    historyOpsSent: 0,
    broadcasts: 0,
  };
  const events: ServerEvent[] = [];
  let nextEventId = 1;
  const log = (e: Omit<ServerEvent, 'id' | 'at'>) => {
    events.push({ id: nextEventId++, at: Date.now(), ...e });
    if (events.length > MAX_EVENTS) events.shift();
  };
  const clients = new Map<string, ClientInfo>();

  const app = express();
  app.use(cors({ origin: corsOrigin }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/stats', (_req, res) => {
    res.json({ ...stats, uptimeSec: Math.round((Date.now() - stats.startedAt) / 1000), connectedClients: clients.size });
  });

  app.get('/api/events', (req, res) => {
    const after = Number(req.query.after ?? 0) || 0;
    res.json({ events: events.filter((e) => e.id > after), lastId: nextEventId - 1 });
  });

  app.get('/api/docs', async (_req, res) => {
    const docs = await store.listDocs();
    res.json({
      docs: docs
        .map((d) => ({ ...d, clients: [...clients.values()].filter((c) => c.docId === d.docId).length }))
        .sort((a, b) => b.lastSeq - a.lastSeq),
    });
  });

  app.get('/api/docs/:docId/clients', (req, res) => {
    try {
      const docId = validateDocId(req.params.docId);
      const list = [...clients.values()].filter((c) => c.docId === docId);
      const hashes = new Set(list.filter((c) => c.hash).map((c) => c.hash));
      res.json({ docId, clients: list, converged: list.filter((c) => c.hash).length < 2 ? null : hashes.size === 1 });
    } catch (e) {
      if (e instanceof ValidationError) return void res.status(400).json({ error: e.message });
      throw e;
    }
  });

  // Replay: raw operation log of a document.
  app.get('/api/docs/:docId/ops', async (req, res) => {
    try {
      const docId = validateDocId(req.params.docId);
      const after = Number(req.query.after ?? 0) || 0;
      res.json({ docId, ops: await store.loadSince(docId, after) });
    } catch (e) {
      if (e instanceof ValidationError) return void res.status(400).json({ error: e.message });
      throw e;
    }
  });

  // Rebuilds the document from the log (for the dashboard and for demos): rendered view plus a state hash.
  app.get('/api/docs/:docId/state', async (req, res) => {
    try {
      const docId = validateDocId(req.params.docId);
      const stored = await store.loadSince(docId, 0);
      const replica = new Replica('server');
      for (const s of stored) replica.apply(s.op);
      res.json({
        docId,
        opCount: stored.length,
        lastSeq: stored.length ? stored[stored.length - 1].seq : 0,
        stateHash: replica.stateHash(),
        view: replica.view(),
      });
    } catch (e) {
      if (e instanceof ValidationError) return void res.status(400).json({ error: e.message });
      throw e;
    }
  });

  // Optional: serve the built web client from the same server (one command for the whole app).
  if (staticDir && existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const io = new Server<Record<string, never>, Record<string, never>, Record<string, never>, SocketData>(httpServer, {
    cors: { origin: corsOrigin },
  });

  /** Tells everyone in a document who is connected (count and names). */
  async function broadcastPresence(docId: string) {
    const sockets = await io.in(roomOf(docId)).fetchSockets();
    const peers = sockets.map((s) => (s.data as SocketData).replicaId).filter((x): x is string => !!x);
    io.in(roomOf(docId)).emit('presence', { count: sockets.length, peers });
  }

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    data.windowStart = Date.now();
    data.windowCount = 0;
    log({ kind: 'connect', detail: `socket ${socket.id.slice(0, 6)}` });

    // join { docId, replicaId, lastSeq? } -> ack { ok, ops: StoredOp[], seq }
    socket.on('join', async (payload: unknown, cb: unknown) => {
      const ack = ackOf(cb);
      try {
        const p = (payload ?? {}) as Record<string, unknown>;
        const docId = validateDocId(p.docId);
        const replicaId = validateReplicaId(p.replicaId);
        const lastSeq = typeof p.lastSeq === 'number' && p.lastSeq >= 0 ? p.lastSeq : 0;

        if (data.docId && data.docId !== docId) {
          await socket.leave(roomOf(data.docId));
          void broadcastPresence(data.docId);
        }
        // Join the room BEFORE loading history so no op can fall into the gap.
        // A client may see an op twice (history + live); applying an op twice is a no-op.
        await socket.join(roomOf(docId));
        data.docId = docId;
        data.replicaId = replicaId;
        clients.set(socket.id, { socketId: socket.id, docId, replicaId, connectedAt: Date.now() });

        const ops = await store.loadSince(docId, lastSeq);
        stats.joins++;
        stats.historyOpsSent += ops.length;
        log({ kind: 'join', docId, replica: replicaId, detail: `replayed ${ops.length} op(s) after seq ${lastSeq}` });
        ack({ ok: true, ops, seq: ops.length ? ops[ops.length - 1].seq : lastSeq });
        void broadcastPresence(docId);
      } catch (e) {
        ack({ ok: false, error: e instanceof ValidationError ? e.message : 'join failed' });
      }
    });

    // op { op } -> ack { ok, seq, duplicate }
    socket.on('op', async (payload: unknown, cb: unknown) => {
      const ack = ackOf(cb);
      try {
        if (!data.docId || !data.replicaId) throw new ValidationError('join a document first');

        const now = Date.now();
        if (now - data.windowStart >= 1000) {
          data.windowStart = now;
          data.windowCount = 0;
        }
        if (++data.windowCount > maxOpsPerSecond) throw new ValidationError('rate limit exceeded');

        const op = validateOp((payload as { op?: unknown } | null)?.op);
        if (opReplica(op) !== data.replicaId) throw new ValidationError('op id does not match your replicaId');

        const { seq, duplicate } = await store.append(data.docId, op);
        if (duplicate) {
          stats.opsDuplicate++;
          log({ kind: 'duplicate', docId: data.docId, replica: data.replicaId, opId: op.id, opType: op.t, seq });
        } else {
          stats.opsAccepted++;
          stats.broadcasts++;
          log({ kind: 'op', docId: data.docId, replica: data.replicaId, opId: op.id, opType: op.t, seq });
          socket.to(roomOf(data.docId)).emit('op', { op, seq });
        }
        ack({ ok: true, seq, duplicate });
      } catch (e) {
        const message = e instanceof ValidationError ? e.message : 'op failed';
        const reason = rejectReason(message);
        stats.opsRejected++;
        stats.rejectReasons[reason] = (stats.rejectReasons[reason] ?? 0) + 1;
        log({ kind: 'reject', docId: data.docId, replica: data.replicaId, reason, detail: message });
        ack({ ok: false, error: message });
      }
    });

    // cursor { itemId | null } -> relayed to the other users of the document (live "who is editing what")
    socket.on('cursor', (payload: unknown) => {
      try {
        if (!data.docId || !data.replicaId) return;
        const itemId = validateCursor((payload as { itemId?: unknown } | null)?.itemId ?? null);
        socket.to(roomOf(data.docId)).emit('cursor', { replicaId: data.replicaId, itemId });
      } catch { /* ignore malformed cursor messages */ }
    });

    // report { hash, opCount, pending, rttMs } -> used by the convergence dashboard
    socket.on('report', (payload: unknown) => {
      const info = clients.get(socket.id);
      const p = payload as Record<string, unknown> | null;
      if (!info || !p || typeof p.hash !== 'string' || p.hash.length > 64) return;
      info.hash = p.hash;
      info.opCount = typeof p.opCount === 'number' ? p.opCount : undefined;
      info.pending = typeof p.pending === 'number' ? p.pending : undefined;
      info.rttMs = typeof p.rttMs === 'number' ? p.rttMs : null;
      info.reportedAt = Date.now();
    });

    socket.on('disconnecting', () => {
      const docId = data.docId;
      clients.delete(socket.id);
      log({ kind: 'leave', docId, replica: data.replicaId });
      if (docId) setTimeout(() => void broadcastPresence(docId), 0);
    });
  });

  return {
    app,
    httpServer,
    io,
    listen(port = 0): Promise<number> {
      return new Promise((resolve) => {
        httpServer.listen(port, () => resolve((httpServer.address() as { port: number }).port));
      });
    },
    async close() {
      await io.close();
      await store.close();
    },
  };
}
