/**
 * Demo: connects two replicas (alice, bob) to a running Synq server and shows them converging.
 *   npm run demo                      (starts its own temporary server)
 *   SYNQ_URL=http://localhost:4000 npm run demo   (use an already running server)
 */
import { io, type Socket } from 'socket.io-client';
import { Replica, ROOT, type Op } from '@synq/crdt';
import { createSynqServer } from '../src/app';
import { MemoryOpStore } from '../src/store';

// No SYNQ_URL given -> start a temporary in-process server, so `npm run demo` works on its own.
let local: ReturnType<typeof createSynqServer> | undefined;
let URL = process.env.SYNQ_URL;
if (!URL) {
  local = createSynqServer({ store: new MemoryOpStore() });
  URL = `http://localhost:${await local.listen(0)}`;
}
const docId = 'demo-' + Math.random().toString(36).slice(2, 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const emit = (s: Socket, ev: string, payload: unknown) => new Promise<any>((res) => s.emit(ev, payload, res));

async function user(name: string) {
  const replica = new Replica(name);
  const socket = io(URL, { transports: ['websocket'], forceNew: true });
  socket.on('op', ({ op }: { op: Op }) => replica.apply(op)); // remote ops -> local replica
  await new Promise<void>((res) => socket.on('connect', () => res()));
  const hist = await emit(socket, 'join', { docId, replicaId: name });
  for (const s of hist.ops) replica.apply(s.op);
  const send = (op: Op) => emit(socket, 'op', { op }); // local op -> server
  return { replica, socket, send };
}

const alice = await user('alice');
const bob = await user('bob');
console.log(`Document: ${docId}\n`);

const todo = alice.replica.insertText(ROOT, 0, 'Shopping list');
await alice.send(todo);
await sleep(150);

// concurrent edits: both users change the document at the same moment
const ops: Promise<unknown>[] = [];
ops.push(alice.send(alice.replica.insertText(todo.id, 0, 'milk')));     // nested item by alice
ops.push(bob.send(bob.replica.insertText(todo.id, 0, 'bread')));        // nested item by bob (same position!)
const grid = alice.replica.insertGrid(ROOT, 1);
ops.push(alice.send(grid));
await Promise.all(ops);
await sleep(200);
const row = bob.replica.addRow(grid.id, 0);
const col = bob.replica.addCol(grid.id, 0);
await bob.send(row); await bob.send(col);
await sleep(200);
await alice.send(alice.replica.setCell(grid.id, row.id, col.id, 'qty: 2'));
await sleep(300);

const show = (n: string, r: Replica) => console.log(`${n}:`, JSON.stringify(r.view().map((x) => ({ text: x.text, children: x.children.map((c) => c.text), grid: x.grid?.rows.map((r) => r.cells) }))));
show('alice', alice.replica);
show('bob  ', bob.replica);
console.log('\nConverged:', alice.replica.debugState() === bob.replica.debugState());

const state = await (await fetch(`${URL}/api/docs/${docId}/state`)).json();
console.log(`Rebuilt from server log: ${state.opCount} ops, state hash ${state.stateHash.slice(0, 12)}...`);
alice.socket.disconnect();
bob.socket.disconnect();
await local?.close();
