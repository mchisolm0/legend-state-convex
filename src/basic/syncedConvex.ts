import { syncedCrud, type SyncedCrudPropsBase } from '@legendapp/state/sync-plugins/crud'
import type { ConvexClient } from 'convex/browser'
import type { FunctionReference } from 'convex/server'

/** Fields every synced row needs. `updatedAt` must come from the server and only increase. */
export type ConvexRow = { id: string; updatedAt: number; deleted: boolean }

/** A new row as the client sends it: no server fields yet. */
export type CreateArgs<T extends ConvexRow> = Omit<T, 'updatedAt' | 'deleted'> & Partial<Pick<T, 'updatedAt' | 'deleted'>>

/** The changed fields of a row, plus its id. Deletes arrive as `{ id, deleted: true }`. */
export type UpdateArgs<T extends ConvexRow> = Pick<T, 'id'> & Partial<Omit<T, 'id'>>

export interface SyncedConvexProps<T extends ConvexRow>
  extends Omit<
    SyncedCrudPropsBase<T>,
    | 'create'
    | 'update'
    | 'delete'
    | 'subscribe'
    | 'fieldId'
    | 'fieldUpdatedAt'
    | 'fieldDeleted'
    | 'changesSince'
    | 'updatePartial'
    | 'generateId'
  > {
  client: ConvexClient
  /** Makes ids for new rows. React Native has no `crypto.randomUUID`, so pass one in (e.g. from `expo-crypto`). */
  generateId: () => string
  /** Returns every live row without `since`, and every row changed after `since` (deleted ones too) with it. */
  list: FunctionReference<'query', 'public', { since?: number }, T[]>
  /** Must be idempotent: replaying a create for an existing id returns that row. */
  create?: FunctionReference<'mutation', 'public', CreateArgs<T>, T>
  update?: FunctionReference<'mutation', 'public', UpdateArgs<T>, T | null>
  /** Subscribe to changes (default true). */
  realtime?: boolean
}

/**
 * Syncs a Convex table into a Legend observable keyed by `id`, using `syncedCrud`.
 * Rows are soft deleted and carry a server sequence in `updatedAt`, so clients
 * load only what changed since their last sync and learn about deletions.
 */
export function syncedConvex<T extends ConvexRow>({
  client,
  generateId,
  list,
  create,
  update,
  realtime = true,
  ...rest
}: SyncedConvexProps<T>) {
  return syncedCrud<T>({
    ...rest,
    fieldId: 'id',
    fieldUpdatedAt: 'updatedAt',
    fieldDeleted: 'deleted',
    changesSince: 'last-sync',
    updatePartial: true,
    generateId,
    list: ({ lastSync }) => client.query(list, lastSync ? { since: lastSync } : {}),
    create: create && ((input) => client.mutation(create, input)),
    update: update && ((input) => client.mutation(update, input as UpdateArgs<T>)),
    // `since` is always set so deletions after the subscription starts still arrive.
    subscribe: realtime
      ? ({ lastSync, update: apply }) => client.onUpdate(list, { since: lastSync ?? 0 }, (rows) => apply({ value: rows }))
      : undefined,
  })
}
