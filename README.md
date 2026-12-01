# Synq

Real-time collaborative editing for **structured and nested data** (nested lists and tables), built on a **from-scratch CRDT engine**.
Many users edit one document at once, online or offline, and everyone ends up with exactly the same document.

Requires Node.js 20 or newer (https://nodejs.org). Works on Windows, macOS and Linux.

## Run it (3 commands)

```bash
npm install          # once, in this folder (links all packages)
npm run start:all    # builds the web app and starts everything on http://localhost:4000
```

Open **http://localhost:4000** in your browser. Operations are kept in memory unless you configure MongoDB (below).

Development mode with live reload (server on :4000, web app on :5173):

```bash
npm run dev          # open http://localhost:5173
```

## What is in the web app

The app opens on the Live Editor. Every page is animated (Framer Motion), the page scrolls smoothly, a progress bar at the top follows your scroll position, and a back-to-top button appears on long pages.

| Tab | What it shows | Requirement |
|---|---|---|
| Live Editor | Alice and Bob editing one document through the real server. A live **network lane** shows glowing packets travelling Alice → Server → Bob; an **outbox queue** whose chips fly away when the server acknowledges them; nested lists, tables, Go offline / Go online, "who is editing this" cursors, equal-or-different fingerprint colour blocks | FR1-FR9 |
| Conflict Lab | You control the network: make both users edit, then deliver operations in any order (reversed, duplicated). Packets fly across the network, items animate into place, and a card explains **which Lamport ID won and why**. 10 scenarios | FR2, FR3, FR4 |
| Operation Journey | One edit followed step by step from keyboard to the other screen (edit, Lamport ID, apply locally, outbox, validate and log, broadcast, dependency check, merge, converge), with real data from the engine at every step; switch on out-of-order delivery to watch the pending buffer | FR1, FR3, FR5, FR7-FR9 |
| Server Inspector | A live pipeline (receive, validate, duplicate check, log, broadcast) where packets glide through and stop where the server rejects them; activity feed; operation log with a **time-travel slider** that replays the document | FR5, FR7 |
| Dashboard | Convergence ring (green check when identical, spinning amber arc while syncing), per-client SHA-256 fingerprints as colour blocks, ack times, throughput | FR11 |
| Adversarial Tests | Randomized runs; every pass pops in as a green square; all must reach the same state | FR10 |
| Benchmark vs Yjs | Four workloads timed on both engines, with growing bars and a faster/slower ratio | FR12 |

Tip for two real windows: open the app in two browser windows or tabs side by side (do not use "Duplicate tab"); each tab gets its own replica IDs, so you can edit in one window and watch the Server Inspector in the other.

## Project layout

```
packages/crdt      CRDT engine: Lamport IDs, RGA sequences, tombstones, nested lists, grids, LWW registers,
                   pending buffer, SHA-256 state hash, adversarial test runner
packages/server    Express 5 + Socket.IO server: validation, append-only operation log (memory or MongoDB),
                   broadcast, replay, presence and cursors, stats / events / dashboard endpoints
packages/client    React 19 + Tailwind CSS 4 + Framer Motion web app (Vite), IndexedDB offline outbox, tests
```

## How it works in one minute

* **IDs**: every operation and element gets a Lamport ID `counter@replica` (for example `17@alice`): unique and totally ordered.
* **Lists (RGA)**: an insert says "put me after item X". Items inserted after the same X are ordered by ID, highest first, so every replica shows the same order.
* **Nesting**: an item owns a child list; a table owns a row list and a column list; cells are last-writer-wins registers.
* **Deletes** are tombstones, so a concurrent insert that points at a deleted item still has an anchor.
* **Early operations** (child before parent, insert before its anchor) wait in a pending buffer; **duplicates** are ignored (idempotent).
* **Server** validates, appends to the log with a sequence number and forwards to the others; a joining client asks for everything after its `lastSeq`.
* **Offline**: edits apply locally at once and wait in the IndexedDB outbox (`synq_offline_db`); on reconnect the client fetches what it missed and flushes the outbox.
* **Convergence proof**: each client reports a SHA-256 fingerprint of its whole state; equal fingerprints mean identical replicas.

## MongoDB (optional)

```bash
docker compose up -d                 # local MongoDB (or use an Atlas connection string)
cp .env.example .env                 # then set MONGODB_URI=mongodb://localhost:27017
npm run start:all
```

On Windows without `cp`: copy `.env.example` to `.env` in Explorer. Collections: `operations` (unique index on `docId, opId`; index on `docId, serverSeq`) and `counters` (per-document sequence numbers).
To run the log tests against a real MongoDB: `TEST_MONGODB_URI="mongodb://localhost:27017" npm test -w @synq/server` (PowerShell: `$env:TEST_MONGODB_URI="mongodb://localhost:27017"; npm test -w @synq/server`).

## Tests

```bash
npm test                    # all packages
npm run test:consistency    # the 8 consistency suites (Lamport, RGA, tombstones, LWW, pending buffer, tie-breaker, idempotency, commutativity)
npm run typecheck
npm run demo                # two users edit concurrently; prints "Converged: true"
```

| Package | Tests |
|---|---|
| crdt | 95 (includes the 8 consistency suites and 60 randomized adversarial runs) |
| server | 18 (+3 MongoDB log tests that run only when `TEST_MONGODB_URI` is set) |
| client | 35 (offline outbox and reconnect against the real server, IndexedDB, conflict scenarios and explanations, UI tests for every tab including the Operation Journey) |

## Accounts, sharing and real-time collaboration

* **Sign up / sign in** (`#/`): passwords are hashed with scrypt, sessions are signed JWTs (HS256, 7 days). Sockets authenticate with the same token.
* **Documents** (`#/`): create, rename, delete. Each document has an owner and members with a role: **owner**, **editor**, **viewer**.
* **Sharing**: invite a registered user by email, or turn on a share link (`#/join/<doc>/<token>`) as viewer or editor. Changing a role or removing a person takes effect immediately on their open connection.
* **Real-time editing** (`#/d/<doc>`): one editor per person on any device; live presence avatars and per-item "who is editing" markers; viewers receive changes live but cannot send operations (enforced on the server).
* **Undo / redo** (Ctrl+Z, Ctrl+Shift+Z): per user, covers add, delete, text, cell and move. Deletes are a last-writer-wins flag, so "restore" is an ordinary operation that syncs and converges.
* **Move** (up, down, indent, outdent): copies the item with everything inside it to the new place and tombstones the old one, as one undoable group.
* **Log compaction** (owner, "Compact log"): removes operations that can no longer change the document (superseded text/cell writes, cancelled deletes) from the stored log. The server checks the state hash is identical before and after.
* **Research demos** (`#/demo`): the Alice and Bob simulation, Conflict Lab, Journey, Server Inspector, Dashboard, Adversarial tests and the Yjs benchmark. They use the open `demo` document and need no account.

MongoDB collections: `operations`, `counters`, `users`, `documents`, `metrics` (a snapshot of the server counters every 60 s, `GET /api/metrics/history`).

## Server API

Account endpoints use `Authorization: Bearer <token>`.

| Endpoint | Purpose |
|---|---|
| `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` | accounts |
| `GET/POST /api/documents`, `GET/PATCH/DELETE /api/documents/:id` | documents (rename and delete: owner) |
| `POST /api/documents/:id/members`, `DELETE /api/documents/:id/members/:userId` | share by email (owner) |
| `PUT /api/documents/:id/link`, `POST /api/documents/:id/join` | share link: turn on/off/regenerate (owner), use it (any signed-in user) |
| `POST /api/documents/:id/compact` | log compaction (owner) |
| Socket `join {docId, replicaId, lastSeq}` / `op` / `cursor` | real-time sync. The replica id of an account document must start with your user id. |

The older `/api/stats`, `/api/events`, `/api/docs...` endpoints describe the open demo documents only; account documents are hidden from them.

## Known limits (future work)

* Tombstoned elements are never physically removed (other operations may still use them as their insertion point); compaction only removes superseded writes. Removing tombstones safely needs every replica to confirm it has seen the delete.
* Cell and item text are whole-value last-writer-wins, not character-level rich text.
* A move is a copy plus a tombstone, so edits that another user makes to the old copy at the same moment are not carried over to the new one.
* Undo restores the value you replaced; if someone else changed the same cell in between, undo overwrites their value.
* Synchronization goes through the server (no peer-to-peer). Set `JWT_SECRET` in production.
* The MongoDB implementations of the new stores (`users`, `documents`, `metrics`) are covered by the memory-store tests; run the server with `MONGODB_URI` to use them.
