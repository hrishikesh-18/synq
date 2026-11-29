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
import { MongoOpStore } from './mongoStore';
import { MemoryOpStore, type OpStore } from './store';

const port = Number(process.env.PORT ?? 4000);
const uri = process.env.MONGODB_URI || undefined;

let store: OpStore;
if (uri) {
  store = await MongoOpStore.connect(uri, process.env.MONGODB_DB ?? 'synq');
  console.log('[synq] op log: MongoDB');
} else {
  store = new MemoryOpStore();
  console.log('[synq] op log: in-memory (set MONGODB_URI to persist)');
}

const staticDir = path.resolve(process.cwd(), process.env.CLIENT_DIST ?? '../client/dist');
const server = createSynqServer({ store, corsOrigin: process.env.CORS_ORIGIN ?? '*', staticDir });
await server.listen(port);
console.log(`[synq] server listening on http://localhost:${port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void server.close().then(() => process.exit(0)));
}
