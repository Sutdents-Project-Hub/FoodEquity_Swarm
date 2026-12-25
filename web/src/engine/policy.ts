import { asReceipts, groups, outstanding, received, total, zero } from './model'
import type { Demand, Group, Options, Site, Snapshot } from './model'

type Entry = { site: Site; need: Demand; had: Demand; given: Demand; limit: number }

/** The order that settles a tie. Own sites have a rank, so the order of the rows in a list never decides who eats. */
export const bySite = (a: Site, b: Site) => (a.rank ?? 0) - (b.rank ?? 0) || a.id.localeCompare(b.id, 'en')

/**
 * Hands out `budget` meals one at a time by the sharing rule. `deliver` is asked before each meal whether a van can bring it.
 * Once it says no, that site has had its last meal and the next one goes on by the same rule.
 * `had` is what each site already got today. The rule counts it, so a new plan does not start sharing from nothing again.
 */
export function allocate(sites: Site[], needs: Record<string, Demand>, budget: number, options: Options,
  limits: Record<string, number> = {}, deliver: (site: Site) => boolean = () => true, had: Record<string, Demand> = {}): Record<string, Demand> {
  const entries = sites.map(site => ({
    site, need: needs[site.id], had: had[site.id] ?? zero(), given: zero(), limit: limits[site.id] ?? total(needs[site.id]),
  })).sort((a, b) => total(b.site.carriedOver) - total(a.site.carriedOver) || bySite(a.site, b.site))
  const give = (entry: Entry, group: Group) => {
    if (deliver(entry.site)) {
      entry.given[group]++
      return true
    }
    entry.limit = 0
    return false
  }
  if (options.policy === 'welfare') {
    const eligible = entries.flatMap(entry => groups.map(group => ({ entry, group })))
    for (let served = 0; served < budget;) {
      let winner: typeof eligible[number] | undefined
      let best = -1
      for (const candidate of eligible) {
        const { entry, group } = candidate
        if (entry.given[group] >= entry.need[group] || total(entry.given) >= entry.limit) continue
        const weight = group === 'lowIncome' ? options.welfareWeight : 1
        const carry = Math.min(1, entry.site.carriedOver[group] / Math.max(1, entry.need[group]))
        const value = weight * (1 + carry * 0.25) * (1 - (entry.had[group] + entry.given[group]) / (entry.had[group] + entry.need[group]))
        if (value > best) {
          best = value
          winner = candidate
        }
      }
      if (!winner) break
      if (give(winner.entry, winner.group)) served++
    }
  } else {
    const tiers: (Group | undefined)[] = options.policy === 'low-income' ? [...groups] : [undefined]
    let remaining = budget
    for (const tier of tiers) {
      const count = ({ had, given }: Entry) => tier ? had[tier] + given[tier] : total(had) + total(given)
      const open = (entry: Entry) => entry.given[tier ?? equalGroup(entry)] < entry.need[tier ?? equalGroup(entry)] && total(entry.given) < entry.limit
      while (remaining) {
        // One meal each, starting with the sites that had the least.
        const waiting = entries.filter(open)
        if (!waiting.length) break
        const least = waiting.reduce((low, entry) => Math.min(low, count(entry)), Infinity)
        for (const entry of waiting) {
          if (count(entry) > least || !give(entry, tier ?? equalGroup(entry))) continue
          remaining--
          if (!remaining) break
        }
      }
    }
  }
  return Object.fromEntries(entries.map(({ site, given }) => [site.id, given]))
}

function equalGroup({ given, need }: Entry): Group {
  if (!need.lowIncome || given.lowIncome === need.lowIncome) return 'other'
  if (!need.other || given.other === need.other) return 'lowIncome'
  const ideal = (total(given) + 1) * need.lowIncome / total(need)
  return ideal - given.lowIncome >= 0.5 ? 'lowIncome' : 'other'
}

/** What the rule means for each site from now on: the meals already on their way, and a share of the others. */
export function targetsFor({ world, receipts, underway }: Snapshot, supply: number, options: Options) {
  const coming = asReceipts(underway)
  const given = received(coming)
  const needs = Object.fromEntries(world.sites.map(site => [site.id, outstanding(site, [...receipts, ...coming])]))
  const loaded = Object.values(given).reduce((sum, demand) => sum + total(demand), 0)
  const shares = allocate(world.sites, needs, supply - loaded, options, {}, undefined, received([...receipts, ...coming]))
  return Object.fromEntries(Object.entries(shares).map(([id, share]) => [id, {
    lowIncome: share.lowIncome + (given[id]?.lowIncome ?? 0), other: share.other + (given[id]?.other ?? 0),
  }]))
}
