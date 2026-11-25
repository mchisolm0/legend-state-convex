import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export default defineSchema({
  items: defineTable({
    // Client-generated id, so a record created offline has its id before the server sees it.
    id: v.string(),
    name: v.string(),
    quantity: v.number(),
    // Server-assigned change sequence. Legend uses the highest one it has seen as `lastSync`.
    updatedAt: v.number(),
    // Soft delete, so clients that sync with `since` learn about deletions.
    deleted: v.boolean(),
  })
    .index('by_item_id', ['id'])
    .index('by_updatedAt', ['updatedAt']),
  // One row holding the last sequence number handed out.
  counters: defineTable({ seq: v.number() }),
})
