import { MongoClient, type Collection } from 'mongodb';
import type { Op } from '@synq/crdt';
import type { OpStore, StoredOp } from './store';
import type { DocMeta, DocStore, MetricSnapshot, MetricStore, User, UserStore } from './accounts';

interface OpDoc {
  docId: string;
  opId: string;
  serverSeq: number;
  op: Op;
  receivedAt: Date;
}

/**
 * MongoDB-backed append-only operation log.
 *
 *  operations: { docId, opId, serverSeq, op, receivedAt }
 *     unique index (docId, opId)      -> storing the same op twice is impossible (idempotent persistence)
 *     index        (docId, serverSeq) -> replay in order
 *  counters:   { _id: docId, seq }     -> atomic per-document sequence numbers
 */
export class MongoOpStore implements OpStore {
  private constructor(
    private client: MongoClient,
    private ops: Collection<OpDoc>,
    private counters: Collection<{ _id: string; seq: number }>,
  ) {}

  static async connect(uri: string, dbName = 'synq'): Promise<MongoOpStore> {
    const client = new MongoClient(uri);
    await client.connect();
    return MongoOpStore.fromClient(client, dbName);
  }

  static async fromClient(client: MongoClient, dbName = 'synq'): Promise<MongoOpStore> {
    const db = client.db(dbName);
    const ops = db.collection<OpDoc>('operations');
    const counters = db.collection<{ _id: string; seq: number }>('counters');
    await ops.createIndex({ docId: 1, opId: 1 }, { unique: true });
    await ops.createIndex({ docId: 1, serverSeq: 1 });
    return new MongoOpStore(client, ops, counters);
  }

  async append(docId: string, op: Op) {
    const existing = await this.ops.findOne({ docId, opId: op.id }, { projection: { serverSeq: 1 } });
    if (existing) return { seq: existing.serverSeq, duplicate: true };

    const counter = await this.counters.findOneAndUpdate(
      { _id: docId },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    );
    const seq = counter!.seq;
    try {
      await this.ops.insertOne({ docId, opId: op.id, serverSeq: seq, op, receivedAt: new Date() });
      return { seq, duplicate: false };
    } catch (err) {
      // Lost a race with another writer inserting the same op: the unique index protected us.
      if ((err as { code?: number }).code === 11000) {
        const winner = await this.ops.findOne({ docId, opId: op.id }, { projection: { serverSeq: 1 } });
        return { seq: winner!.serverSeq, duplicate: true };
      }
      throw err;
    }
  }

  async loadSince(docId: string, afterSeq: number): Promise<StoredOp[]> {
    const docs = await this.ops.find({ docId, serverSeq: { $gt: afterSeq } }).sort({ serverSeq: 1 }).toArray();
    return docs.map((d) => ({ seq: d.serverSeq, op: d.op, receivedAt: d.receivedAt.getTime() }));
  }

  async listDocs() {
    const rows = await this.counters.find().toArray();
    return rows.map((r) => ({ docId: r._id, lastSeq: r.seq }));
  }

  async deleteOps(docId: string, opIds: string[]) {
    if (!opIds.length) return 0;
    const res = await this.ops.deleteMany({ docId, opId: { $in: opIds } });
    return res.deletedCount;
  }

  async deleteDoc(docId: string) {
    await this.ops.deleteMany({ docId });
    await this.counters.deleteOne({ _id: docId });
  }

  async close() {
    await this.client.close();
  }
}

/** Everything the server keeps in MongoDB: operations + counters + users + documents + metrics. */
export async function connectMongoStores(uri: string, dbName = 'synq') {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);

  const userCol = db.collection<User & { _id: string }>('users');
  await userCol.createIndex({ email: 1 }, { unique: true });
  const users: UserStore = {
    async create(u) {
      try { await userCol.insertOne({ ...u, _id: u.id }); return true; }
      catch (e) { if ((e as { code?: number }).code === 11000) return false; throw e; }
    },
    async byEmail(email) { const d = await userCol.findOne({ email }); return d ? strip(d) : null; },
    async byId(id) { const d = await userCol.findOne({ _id: id }); return d ? strip(d) : null; },
    async byIds(ids) { return (await userCol.find({ _id: { $in: ids } }).toArray()).map(strip); },
  };

  const docCol = db.collection<DocMeta & { _id: string }>('documents');
  await docCol.createIndex({ ownerId: 1 });
  await docCol.createIndex({ 'members.userId': 1 });
  const docs: DocStore = {
    async create(d) { await docCol.insertOne({ ...d, _id: d.id }); },
    async get(id) { const d = await docCol.findOne({ _id: id }); return d ? strip(d) : null; },
    async listForUser(userId) {
      return (await docCol.find({ $or: [{ ownerId: userId }, { 'members.userId': userId }] }).sort({ updatedAt: -1 }).toArray()).map(strip);
    },
    async update(id, patch) { await docCol.updateOne({ _id: id }, { $set: patch }); },
    async delete(id) { await docCol.deleteOne({ _id: id }); },
    async allIds() { return (await docCol.find({}, { projection: { _id: 1 } }).toArray()).map((d) => d._id); },
  };

  const metricCol = db.collection<MetricSnapshot>('metrics');
  await metricCol.createIndex({ at: -1 });
  const metrics: MetricStore = {
    async save(s) { await metricCol.insertOne({ ...s }); },
    async recent(limit) { return (await metricCol.find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(limit).toArray()).reverse(); },
  };

  const ops = await MongoOpStore.fromClient(client, dbName);
  return { ops, users, docs, metrics };
}

function strip<T extends { _id: string }>(d: T): Omit<T, '_id'> {
  const { _id: _unused, ...rest } = d;
  return rest;
}
