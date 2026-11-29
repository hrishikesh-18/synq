import { MongoClient, type Collection } from 'mongodb';
import type { Op } from '@synq/crdt';
import type { OpStore, StoredOp } from './store';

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

  async close() {
    await this.client.close();
  }
}
