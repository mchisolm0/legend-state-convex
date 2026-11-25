// A test client in its own process, so tests can SIGKILL it mid-sync and start it
// again on the same SQLite file. Driven over IPC by `spawnClient`.
import { observable, syncState, when } from '@legendapp/state'
import { observablePersistSqlite } from '@legendapp/state/persist-plugins/expo-sqlite'
import { ConvexClient } from 'convex/browser'
import { api } from '../../convex/_generated/api'
import { syncedConvex } from '../../src/basic/syncedConvex'
import { sqliteKvStorage } from './kvStorage'

export type Item = { id: string; name: string; quantity: number; updatedAt: number; deleted: boolean }

const [url, storagePath] = process.argv.slice(2)
const client = new ConvexClient(url)

const storage = sqliteKvStorage(storagePath)
const items$ = observable(
  syncedConvex<Item>({
    client,
    generateId: () => crypto.randomUUID(),
    list: api.items.list,
    create: api.items.create,
    update: api.items.update,
    persist: { name: 'items', plugin: observablePersistSqlite(storage), retrySync: true },
  }),
)
const state$ = syncState(items$)

const pendingCount = () => Object.keys(state$.getPendingChanges() ?? {}).length

const stored = (id: string) => JSON.parse(storage.getItemSync('items') ?? '{}')[id] as Item | undefined

// Legend writes to storage a few microtasks after `set()`. Each write command waits
// until the row on disk matches memory, so a kill right after it can't race the save,
// and returns how long that took.
async function durable(id: string) {
  const start = performance.now()
  while (JSON.stringify(stored(id)) !== JSON.stringify(items$[id].peek()))
    await new Promise((resolve) => setTimeout(resolve, 1))
  return performance.now() - start
}

const commands = {
  create: ({ id, name, quantity }: { id: string; name: string; quantity: number }) => {
    items$[id].set({ id, name, quantity } as Item)
    return durable(id)
  },
  edit: ({ id, fields }: { id: string; fields: Partial<Pick<Item, 'name' | 'quantity'>> }) => {
    items$[id].assign(fields)
    return durable(id)
  },
  remove: ({ id }: { id: string }) => {
    items$[id].delete()
    return durable(id)
  },
  state: () => ({ items: items$.peek() ?? {}, pending: pendingCount() }),
  // Resolves once every local change has been confirmed by the server. Polls,
  // because `getPendingChanges()` isn't observable.
  idle: async () => {
    while (!(state$.isLoaded.peek() && pendingCount() === 0 && !state$.isSetting.peek()))
      await new Promise((resolve) => setTimeout(resolve, 20))
  },
}
export type Commands = typeof commands

async function main() {
  // Reading the observable activates it, which starts loading from storage.
  items$.get()
  await when(state$.isPersistLoaded)
  process.on('message', async ({ seq, cmd, args }: { seq: number; cmd: keyof Commands; args: never }) => {
    try {
      process.send!({ seq, result: await commands[cmd](args) })
    } catch (error) {
      process.send!({ seq, error: String(error) })
    }
  })
  process.send!({ ready: true })
}
void main()
