import { v } from 'convex/values'
import type { Doc } from './_generated/dataModel'
import { mutation, query, type MutationCtx } from './_generated/server'

const item = v.object({
  id: v.string(),
  name: v.string(),
  quantity: v.number(),
  updatedAt: v.number(),
  deleted: v.boolean(),
})

// Strip Convex system fields so clients store exactly the synced shape.
const toItem = ({ id, name, quantity, updatedAt, deleted }: Doc<'items'>) => ({
  id,
  name,
  quantity,
  updatedAt,
  deleted,
})

// Hands out strictly increasing sequence numbers. Every write reads and bumps the same
// row, so Convex serializes them and a sequence number never lands behind one a client
// already synced past. Wall-clock time can't promise that.
async function nextSeq(ctx: MutationCtx) {
  const counter = await ctx.db.query('counters').first()
  const seq = (counter?.seq ?? 0) + 1
  if (counter) await ctx.db.patch(counter._id, { seq })
  else await ctx.db.insert('counters', { seq })
  return seq
}

const byId = (ctx: MutationCtx, id: string) =>
  ctx.db
    .query('items')
    .withIndex('by_item_id', (q) => q.eq('id', id))
    .unique()

// Full list on first load, then only rows changed since the client's last sync,
// deleted ones included.
export const list = query({
  args: { since: v.optional(v.number()) },
  returns: v.array(item),
  handler: async (ctx, { since }) => {
    const rows =
      since === undefined
        ? (await ctx.db.query('items').collect()).filter((row) => !row.deleted)
        : await ctx.db
            .query('items')
            .withIndex('by_updatedAt', (q) => q.gt('updatedAt', since))
            .collect()
    return rows.map(toItem)
  },
})

// Idempotent: replaying a create whose answer was lost returns the existing row.
export const create = mutation({
  args: {
    id: v.string(),
    name: v.string(),
    quantity: v.number(),
    updatedAt: v.optional(v.number()),
    deleted: v.optional(v.boolean()),
  },
  returns: item,
  handler: async (ctx, { id, name, quantity }) => {
    const existing = await byId(ctx, id)
    if (existing) return toItem(existing)
    const updatedAt = await nextSeq(ctx)
    const _id = await ctx.db.insert('items', { id, name, quantity, updatedAt, deleted: false })
    return toItem((await ctx.db.get(_id))!)
  },
})

// Last write wins per field. Legend sends only the changed fields.
// Deletes arrive here too, as `{ id, deleted: true }`.
export const update = mutation({
  args: {
    id: v.string(),
    name: v.optional(v.string()),
    quantity: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    deleted: v.optional(v.boolean()),
  },
  returns: v.union(item, v.null()),
  handler: async (ctx, { id, name, quantity, deleted }) => {
    const existing = await byId(ctx, id)
    if (!existing) return null
    const updatedAt = await nextSeq(ctx)
    await ctx.db.patch(existing._id, {
      ...(name !== undefined && { name }),
      ...(quantity !== undefined && { quantity }),
      ...(deleted !== undefined && { deleted }),
      updatedAt,
    })
    return toItem((await ctx.db.get(existing._id))!)
  },
})
