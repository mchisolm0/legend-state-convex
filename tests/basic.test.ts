import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConvexHttpClient } from 'convex/browser'
import { afterEach, beforeEach, expect, inject, test } from 'vitest'
import { api } from '../convex/_generated/api'
import { startProxy } from './harness/proxy'
import { spawnClient } from './harness/spawnClient'

const backend = new ConvexHttpClient(inject('convexUrl'))
const serverRows = () => backend.query(api.testing.allRows, {})
let proxy: Awaited<ReturnType<typeof startProxy>>
const kills: (() => Promise<void>)[] = []

// A client with its own SQLite file. Calling `launch` again on the same device
// simulates reopening the app after it was killed.
function device() {
  const storage = join(mkdtempSync(join(tmpdir(), 'lsc-')), 'kv.db')
  return {
    storage,
    launch: async () => {
      const client = await spawnClient(proxy.url, storage)
      kills.push(client.kill)
      return client
    },
  }
}

beforeEach(async () => {
  await backend.mutation(api.testing.reset, {})
  proxy = await startProxy(new URL(inject('convexUrl')))
})

afterEach(async () => {
  await Promise.all(kills.splice(0).map((kill) => kill()))
  await proxy.close()
})

const row = (id: string, name: string, quantity: number, deleted = false) => ({ id, name, quantity, deleted })
const sorted = async () => (await serverRows()).sort((a, b) => a.id.localeCompare(b.id))

test('a create made offline survives a kill and reaches the server once', async () => {
  const phone = device()
  let app = await phone.launch()
  await app.call('idle')
  proxy.setOnline(false)
  await app.call('create', { id: 'deck', name: 'Elves', quantity: 1 })
  await app.kill()
  expect(await serverRows()).toEqual([])

  // The server's list is still empty on relaunch. That must not erase the unsent create.
  proxy.setOnline(true)
  app = await phone.launch()
  await app.call('idle')
  expect(await serverRows()).toEqual([row('deck', 'Elves', 1)])
  expect((await app.call('state')).pending).toBe(0)
})

test('offline edits and deletes survive a kill, including ids that prefix each other', async () => {
  const phone = device()
  let app = await phone.launch()
  await app.call('create', { id: 'deck', name: 'Elves', quantity: 1 })
  await app.call('create', { id: 'deck-delete', name: 'Goblins', quantity: 1 })
  await app.call('idle')

  proxy.setOnline(false)
  await app.call('edit', { id: 'deck', fields: { name: 'Elves v2' } })
  await app.call('remove', { id: 'deck-delete' })
  await app.kill()

  proxy.setOnline(true)
  app = await phone.launch()
  await app.call('idle')
  expect(await sorted()).toEqual([row('deck', 'Elves v2', 1), row('deck-delete', 'Goblins', 1, true)])
  const { items, pending } = await app.call('state')
  expect(Object.keys(items)).toEqual(['deck'])
  expect(pending).toBe(0)
})

test('a create whose reply was lost is replayed after a kill without duplicating', async () => {
  const phone = device()
  let app = await phone.launch()
  await app.call('idle')

  proxy.holdReplies(true)
  await app.call('create', { id: 'deck', name: 'Elves', quantity: 1 })
  await expect.poll(serverRows).toEqual([row('deck', 'Elves', 1)])
  await app.kill()
  proxy.holdReplies(false)

  app = await phone.launch()
  await app.call('idle')
  expect(await serverRows()).toEqual([row('deck', 'Elves', 1)])
  expect((await app.call('state')).pending).toBe(0)
})

test('an edit whose reply was lost is replayed after a kill and lands once', async () => {
  const phone = device()
  let app = await phone.launch()
  await app.call('create', { id: 'deck', name: 'Elves', quantity: 1 })
  await app.call('idle')

  proxy.holdReplies(true)
  await app.call('edit', { id: 'deck', fields: { quantity: 4 } })
  await expect.poll(serverRows).toEqual([row('deck', 'Elves', 4)])
  await app.kill()
  proxy.holdReplies(false)

  app = await phone.launch()
  await app.call('idle')
  expect(await serverRows()).toEqual([row('deck', 'Elves', 4)])
  expect((await app.call('state')).items.deck).toMatchObject({ name: 'Elves', quantity: 4 })
})

test('two devices see each other’s creates, edits and deletes live', async () => {
  const a = await device().launch()
  const b = await device().launch()
  await a.call('create', { id: 'deck', name: 'Elves', quantity: 1 })
  await expect.poll(async () => (await b.call('state')).items.deck?.name).toBe('Elves')

  await b.call('edit', { id: 'deck', fields: { name: 'Elves v2' } })
  await expect.poll(async () => (await a.call('state')).items.deck?.name).toBe('Elves v2')

  await a.call('remove', { id: 'deck' })
  await expect.poll(async () => Object.keys((await b.call('state')).items)).toEqual([])
})

test('an offline edit to one field keeps another device’s edit to a different field', async () => {
  const a = await device().launch()
  const b = await device().launch()
  await a.call('create', { id: 'deck', name: 'Elves', quantity: 1 })
  await expect.poll(async () => (await b.call('state')).items.deck?.name).toBe('Elves')

  proxy.setOnline(false)
  await a.call('edit', { id: 'deck', fields: { name: 'Elves v2' } })
  proxy.setOnline(true)
  // B was offline too (same proxy), so its edit goes out after reconnecting.
  await b.call('edit', { id: 'deck', fields: { quantity: 3 } })
  await a.call('idle')
  await b.call('idle')

  await expect.poll(serverRows).toEqual([row('deck', 'Elves v2', 3)])
  await expect.poll(async () => (await a.call('state')).items.deck).toMatchObject({ name: 'Elves v2', quantity: 3 })
  await expect.poll(async () => (await b.call('state')).items.deck).toMatchObject({ name: 'Elves v2', quantity: 3 })
})

// The gaps: what Scryve needs that value sync can't do. These assert today's
// behavior, so a change in it shows up as a failure. The actions version
// asserts the behavior Scryve needs.

test('GAP: two offline +1s to the same count lose one of them', async () => {
  const a = await device().launch()
  const b = await device().launch()
  await a.call('create', { id: 'deck', name: 'Elves', quantity: 3 })
  await expect.poll(async () => (await b.call('state')).items.deck?.quantity).toBe(3)

  proxy.setOnline(false)
  // Each device adds one copy. Value sync sends "quantity is now 4" from both.
  await a.call('edit', { id: 'deck', fields: { quantity: 4 } })
  await b.call('edit', { id: 'deck', fields: { quantity: 4 } })
  proxy.setOnline(true)
  await a.call('idle')
  await b.call('idle')

  // Scryve needs 5.
  expect(await serverRows()).toEqual([row('deck', 'Elves', 4)])
})

test('GAP: a stale offline edit silently overwrites a newer one', async () => {
  const a = await device().launch()
  const b = await device().launch()
  await a.call('create', { id: 'deck', name: 'Elves', quantity: 1 })
  await expect.poll(async () => (await b.call('state')).items.deck?.name).toBe('Elves')

  const phone = device()
  const offline = await phone.launch()
  await offline.call('idle')
  proxy.setOnline(false)
  await offline.call('edit', { id: 'deck', fields: { name: 'Stale rename' } })
  await offline.kill()
  proxy.setOnline(true)
  await b.call('edit', { id: 'deck', fields: { name: 'Newer rename' } })
  await b.call('idle')

  const back = await phone.launch()
  await back.call('idle')
  // Scryve keeps "Newer rename" and asks the user whether to keep theirs.
  expect(await serverRows()).toEqual([row('deck', 'Stale rename', 1)])
})
