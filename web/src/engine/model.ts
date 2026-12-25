import { z } from 'zod'

z.config({ jitless: true })

export const count = z.int().min(0).max(100_000_000)
const inputMeals = count.max(100_000)
export const minute = z.int().min(0).max(1440)
export const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
export const pointSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
const interval = z.tuple([minute, minute]).refine(([start, end]) => start < end)
export const demandSchema = z.object({ lowIncome: count, other: count }).strict()
export const siteSchema = z.object({
  id, name: z.string().min(1), neighbourhoodId: count, point: pointSchema,
  open: interval, requests: demandSchema, carriedOver: demandSchema, morningVan: id, morningOrder: count,
  /** Only on an own day: the place of its name in the alphabet, which settles ties, and the share a person typed. */
  rank: count.optional(), lowIncomePercent: z.number().min(0).max(100).optional(),
}).strict()
export const vanSchema = z.object({
  id, capacity: count.min(1), shift: interval, costPerKm: z.number().positive(),
  costPerHour: z.number().positive(), tripLimit: z.int().min(1).max(2).optional(),
}).strict()
export const batchSchema = z.object({ id, meals: count.min(1), readyAt: minute, useBy: minute })
  .strict().refine(batch => batch.readyAt < batch.useBy)
export const policySchema = z.enum(['equal', 'low-income', 'welfare'])
export const routingSchema = z.enum(['fixed', 'central', 'swarm'])
export const optionsSchema = z.object({
  policy: policySchema, routing: routingSchema, dailyBudget: z.number().nonnegative().max(100_000).optional(), welfareWeight: z.number().min(1).max(6).default(2.4),
}).strict()
const duration = z.int().min(1).max(480)
export const disruptionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delay'), vanId: id, minutes: duration }).strict(),
  z.object({ type: z.literal('breakdown'), vanId: id, minutes: duration.optional() }).strict(),
  z.object({ type: z.literal('surge'), siteId: id, added: inputMeals.min(1) }).strict(),
  z.object({ type: z.literal('closure'), siteId: id, minutes: duration }).strict(),
  z.object({ type: z.literal('donation'), meals: inputMeals.min(1), readyIn: minute.max(480), usableFor: duration }).strict(),
])
export const neighbourhoodSchema = z.object({
  id: count, name: z.string().min(1), population: count.min(1),
  lowIncomeShare: z.number().min(0).max(1), point: pointSchema,
}).strict()
export const worldSchema = z.object({
  seed: z.int().min(0).max(0xffff_ffff), day: z.int().min(1).max(365_000), now: minute,
  depot: z.object({ id, name: z.string(), point: pointSchema }).strict(),
  sites: z.array(siteSchema).min(1).max(158), vans: z.array(vanSchema).min(1).max(12),
  stock: z.array(batchSchema).max(100), backup: z.boolean(),
  /** Only on a day a food bank entered itself. The simulated days never have it. */
  own: z.object({
    hours: interval, rule: optionsSchema.optional(),
    /** Minutes a van stays at each site, and its average speed. */
    pace: z.object({ service: z.int().min(1).max(120), speedKph: z.number().min(5).max(100) }).strict().optional(),
  }).strict().optional(),
}).strict().superRefine((world, context) => {
  for (const key of ['sites', 'vans', 'stock'] as const) {
    const items = world[key]
    if (new Set(items.map(item => item.id)).size !== items.length) {
      context.addIssue({ code: 'custom', path: [key], message: 'IDs must be unique' })
    }
  }
  const vans = new Set(world.vans.map(van => van.id))
  if (world.sites.some(site => !vans.has(site.morningVan))) {
    context.addIssue({ code: 'custom', path: ['sites'], message: 'Unknown morning van' })
  }
})
export const anchorSchema = z.object({ point: pointSchema, until: minute }).strict()
export const effectSchema = z.object({ change: disruptionSchema, at: minute }).strict()
export const optionsDefault = { policy: 'equal', routing: 'swarm', welfareWeight: 2.4 } as const

export const commandSchema = z.discriminatedUnion('type', [
  /** `at` is when it happened. The clock and the change move together, or not at all. */
  z.object({ type: z.literal('disrupt'), change: disruptionSchema, at: minute.optional() }).strict(),
  z.object({ type: z.literal('plan'), options: optionsSchema }).strict(),
  z.object({ type: z.literal('approve'), taskId: id }).strict(),
  z.object({ type: z.literal('advance'), minutes: minute.min(1) }).strict(),
  z.object({ type: z.literal('deliver'), stopId: id, vanId: id, meals: count }).strict(),
  z.object({ type: z.literal('next-day') }).strict(),
])
export type Point = z.infer<typeof pointSchema>
export type Demand = z.infer<typeof demandSchema>
export type Site = z.infer<typeof siteSchema>
export type Van = z.infer<typeof vanSchema>
export type Batch = z.infer<typeof batchSchema>
export type World = z.infer<typeof worldSchema>
export type Disruption = z.infer<typeof disruptionSchema>
export type Effect = z.infer<typeof effectSchema>
export type Options = z.output<typeof optionsSchema>
export type Policy = Options['policy']
export type Routing = Options['routing']
export type Anchor = z.infer<typeof anchorSchema>
export const groups = ['lowIncome', 'other'] as const
export type Group = typeof groups[number]

export const portionSchema = z.object({ batchId: id, group: z.enum(groups), meals: count.min(1) }).strict()
export const stopSchema = z.object({
  id, siteId: id, arrive: minute, ready: minute, portions: z.array(portionSchema).min(1),
}).strict()
export const legSchema = z.object({
  from: pointSchema, to: pointSchema, depart: minute, arrive: minute,
}).strict()
export const tripSchema = z.object({
  vanId: id, anchor: pointSchema, start: minute, loadAt: minute, depart: minute,
  stops: z.array(stopSchema).min(1), returnAt: minute, km: z.number().nonnegative(),
  cost: z.number().nonnegative(), legs: z.array(legSchema),
}).strict()
export const unmetSchema = z.object({
  siteId: id, lowIncome: count, other: count,
  code: z.enum(['supply', 'share', 'window', 'expiry', 'capacity', 'stock-timing', 'fixed', 'budget', 'trips', 'vehicle', 'unplanned',
    'short', 'unconfirmed', 'unsent']),
  reason: z.string().min(1),
  details: z.object({ requested: count, planned: count, target: count, opensAt: minute, closesAt: minute,
    availableMeals: count, dailyBudget: z.number().nonnegative().optional() }).strict(),
}).strict()
export const metricsSchema = z.object({
  requested: count, stock: count, onTime: count, lowIncomeOnTime: count, late: count,
  discarded: count, undelivered: count, coverage: z.number(), lowIncomeCoverage: z.number(),
  lowestTenCoverage: z.number(), cost: z.number().nonnegative(),
  costPerOnTimeMeal: z.number().nonnegative().nullable(), stopsChanged: count,
}).strict()
export const planSchema = z.object({
  options: optionsSchema, trips: z.array(tripSchema), unmet: z.array(unmetSchema),
  metrics: metricsSchema, targets: z.record(id, demandSchema),
  operations: count, trades: count, bids: count,
}).strict()
export const receiptSchema = z.object({
  taskId: id, stopId: id, siteId: id, vanId: id, at: minute, portions: z.array(portionSchema),
}).strict()
export type Portion = z.infer<typeof portionSchema>
export type Stop = z.infer<typeof stopSchema>
export type Leg = z.infer<typeof legSchema>
export type Trip = z.infer<typeof tripSchema>
export type Unmet = z.infer<typeof unmetSchema>
export type Metrics = z.infer<typeof metricsSchema>
export type Plan = z.infer<typeof planSchema>
export type Receipt = z.infer<typeof receiptSchema>

/** Meals on board a van. */
export type Cargo = { vanId: string; batchId: string; meals: number }

export type Snapshot = {
  world: World
  effects: Effect[]
  anchors: Record<string, Anchor>
  receipts: Receipt[]
  /** Meals on board that no stop is waiting for. They are at the depot again once the van is, all at the same time. */
  holds: (Cargo & { until: number })[]
  accruedCost: number
  /** Loads each van has already left the depot with today, whichever plan they belonged to. */
  departed: Record<string, number>
  /** Trips that have left and still have stops to make, as they look from now. A new plan has to keep them. */
  underway: Trip[]
  /**
   * The way home of vans that have no stop left. It has to be driven and paid for whatever the next plan is. A van that is
   * out for the day stands still, and its trip ends after midnight.
   */
  homeward: Trip[]
  /** The other trips of the last approved plan. A new plan may change them, but never brings fewer meals than they would. */
  planned?: { options: Options; trips: Trip[] }
  baseline: Record<string, { vanId: string; order: number }>
}

export const zero = (): Demand => ({ lowIncome: 0, other: 0 })
export { asReceipts, outstanding, received, total } from './demand.ts'
