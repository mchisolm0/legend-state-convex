# legend-state-convex

A [Legend-State](https://legendapp.com/open-source/state/) sync plugin for [Convex](https://convex.dev), plus a test suite that tries to break it. The tests cut the network, hold back server replies, and SIGKILL clients mid-sync, then check what the server and each client end up with.

This repo exists to answer one question for [Scryve](https://github.com/HashingSeeds/scryve): can Legend-State sync replace Scryve's own outbox? It has two parts:

- **basic** (`src/basic/`): `syncedConvex`, a plugin built on `syncedCrud`. It syncs records where the latest value wins. Everything in the scenario table passes.
- **actions** (not built yet): the version Scryve would need to drop its outbox. It has to sync actions like "add one copy", not values. The gap tests below show why.

## Run the proof

```sh
pnpm install
pnpm test
```

`pnpm test` starts an anonymous local Convex backend (no account or login) and runs every scenario in about 12 seconds. Each test client is a separate Node process with its own SQLite file. It uses Legend's real `expo-sqlite` persist plugin over `node:sqlite`, so a killed client finds its data on the next launch the way a phone would.

| Scenario | Result |
| --- | --- |
| Create offline, kill the app, relaunch online. The server's list is still empty when the app starts. | Created once. The empty list doesn't erase the unsent create. |
| Edit and delete offline, kill, relaunch. The ids `deck` and `deck-delete` prefix each other. | Both land. Deleted stays deleted. |
| Create while the server's reply is held back. The server commits, the app is killed before it hears back, then relaunched. | One row, not two. |
| The same lost reply, on an edit. | The edit lands once. |
| Two devices create, edit and delete. | Each sees the other's changes live. |
| One device edits `name` offline while another edits `quantity`. | Both fields survive. |

### The gaps

Two tests assert behavior Scryve can't ship with. Each one checks today's result, so a change in that behavior fails the test.

- **Two devices each add a copy offline.** The count goes 3 to 4, not 5. Value sync sends "quantity is 4" from both devices, so one add is lost.
- **A stale offline rename beats a newer one.** The device that was offline overwrites the newer rename without warning. Scryve keeps the newer value and asks the user whether to keep theirs.

## Try it in Expo Go

```sh
pnpm backend   # local Convex on this machine; creates .env.local
pnpm start     # then open the project in Expo Go
```

The app shows a status line: connection, pending changes, rows on the phone, and rows on the server. A phone or emulator reaches the local backend through the host Expo Go loaded the app from. Running `pnpm test` while `pnpm backend` is up reuses that backend and clears its data.

To check offline durability by hand:

1. Stop `pnpm backend`. The status turns `offline`.
2. Add a deck. It shows `1 pending`.
3. Force-quit Expo Go.
4. Start `pnpm backend` again and reopen the app. It shows `0 pending` with the deck on the server once.

Airplane mode works on a real phone. In Expo Go it also cuts Metro, which keeps reopening the developer menu.

## What the backend has to do

`convex/items.ts` is the contract the plugin expects:

- The client creates ids. A row created offline has its id before the server sees it.
- `create` is idempotent. Replaying a create for an existing id returns that row.
- Deletes are soft (`deleted: true`), so a client that asks for changes since its last sync hears about them.
- `updatedAt` is a server sequence number, not a clock. Every write bumps one counter row, so Convex serializes the writes, and no row can commit behind a sequence a client already synced past. `Date.now()` in a mutation is the start time, so two overlapping writes can commit out of order.
- `list({ since })` returns live rows without `since`, and every changed row (deleted ones included) with it.

## Things we hit along the way

- **React Native has no `crypto.randomUUID`.** The plugin requires a `generateId`. The app passes `randomUUID` from `expo-crypto`.
- **Legend writes to storage a few microtasks after `set()`.** A kill in that window loses the change. The harness waits until the row on disk matches memory before it kills a client, which is the realistic case. A phone can't be killed within microseconds of a tap.
- **`syncState(obs$).getPendingChanges()` isn't observable**, so the app polls it.
- **`ObservablePersistSqlite` types its argument as the whole `SQLiteStorage` class**, though it only calls `getItemSync`, `setItemSync` and `removeItemSync`.
- **Convex's `subscribeToConnectionState` only reports changes.** The socket can connect between the first render and the effect that subscribes, so the app reads the state again after subscribing.
- **`3.0.0-beta.48` matched pending paths by bare prefix**, so `deck` and `deck-delete` collided. `3.0.0-next.1` fixed it, and the second scenario covers it.

## Related upstream

- Legend-State [#554](https://github.com/LegendApp/legend-state/issues/554) asks for Convex support.
- [#590](https://github.com/LegendApp/legend-state/pull/590) by Poggen is a read-only Convex plugin. It uses Convex's `_id`, which a client can't create offline.
- [#666](https://github.com/LegendApp/legend-state/issues/666) is the empty-list case in the first scenario, fixed in `3.0.0-next.1`.

## Not covered yet

Auth and switching accounts on one device. Web.

Built with Claude Code (Claude Opus 5.5).
