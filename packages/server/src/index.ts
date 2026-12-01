import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Minimal .env loader (KEY=value per line). Looks in the server folder and the project root.
for (const f of ['.env', '../../.env']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

import { createSynqServer } from './app';
import { connectMongoStores } from './mongoStore';
import type { DocStore, MetricStore, UserStore } from './accounts';
import { MemoryOpStore, type OpStore } from './store';

const port = Number(process.env.PORT ?? 4000);
const uri = process.env.MONGODB_URI || undefined;

let store: OpStore;
let users: UserStore | undefined;
let docs: DocStore | undefined;
let metrics: MetricStore | undefined;
if (uri) {
  ({ ops: store, users, docs, metrics } = await connectMongoStores(uri, process.env.MONGODB_DB ?? 'synq'));
  console.log('[synq] storage: MongoDB (operations, counters, users, documents, metrics)');
} else {
  store = new MemoryOpStore();
  console.log('[synq] storage: in-memory (set MONGODB_URI to persist accounts, documents and the op log)');
}

const staticDir = path.resolve(process.cwd(), process.env.CLIENT_DIST ?? '../client/dist');
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) console.warn('[synq] JWT_SECRET is not set: using a random secret, so everyone is signed out whenever the server restarts. Set JWT_SECRET (32+ random characters) in production.');
const server = createSynqServer({ store, users, docs, metrics, jwtSecret, corsOrigin: process.env.CORS_ORIGIN ?? '*', staticDir });
await server.listen(port);
console.log(`[synq] server listening on http://localhost:${port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void server.close().then(() => process.exit(0)));
}
