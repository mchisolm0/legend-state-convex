import { observable, syncState } from '@legendapp/state'
import { observablePersistSqlite } from '@legendapp/state/persist-plugins/expo-sqlite'
import { ConvexClient } from 'convex/browser'
import Constants from 'expo-constants'
import { randomUUID } from 'expo-crypto'
import { Storage } from 'expo-sqlite/kv-store'
import { api } from '../../convex/_generated/api'
import { syncedConvex } from './syncedConvex'

export type Item = { id: string; name: string; quantity: number; updatedAt: number; deleted: boolean }

// A local backend URL points at this computer. A phone or emulator reaches the same
// machine through the host Expo Go loaded the app from.
function convexUrl() {
  const url = new URL(process.env.EXPO_PUBLIC_CONVEX_URL!)
  const devHost = Constants.expoConfig?.hostUri?.split(':')[0]
  if (devHost && ['127.0.0.1', 'localhost'].includes(url.hostname)) url.hostname = devHost
  return url.toString().replace(/\/$/, '')
}

export const client = new ConvexClient(convexUrl())

export const items$ = observable(
  syncedConvex<Item>({
    client,
    generateId: randomUUID,
    list: api.items.list,
    create: api.items.create,
    update: api.items.update,
    persist: { name: 'items', plugin: observablePersistSqlite(Storage), retrySync: true },
  }),
)

export const itemsSync$ = syncState(items$)
