import { v } from 'convex/values'
import { mutation, query } from './_generated/server'

// Test-only helpers for the scenario suite. Not something a real app would expose.

export const allRows = query({
  args: {},
  returns: v.array(v.object({ id: v.string(), name: v.string(), quantity: v.number(), deleted: v.boolean() })),
  handler: async (ctx) =>
    (await ctx.db.query('items').collect()).map(({ id, name, quantity, deleted }) => ({ id, name, quantity, deleted })),
})

export const reset = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const row of await ctx.db.query('items').collect()) await ctx.db.delete(row._id)
    for (const row of await ctx.db.query('counters').collect()) await ctx.db.delete(row._id)
    return null
  },
})
