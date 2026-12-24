import { groups, total, zero } from './model'
import type { Demand, Group, Options, Site } from './model'

type Entry = { site: Site; need: Demand; given: Demand; limit: number }

/** The order that settles a tie. Own sites have a rank, so the order of the rows in a list never decides who eats. */
export const bySite = (a: Site, b: Site) => (a.rank ?? 0) - (b.rank ?? 0) || a.id.localeCompare(b.id, 'en')

/**
 * Hands out `budget` meals one at a time by the sharing rule. `deliver` is asked before each meal whether a van can bring it.
 * Once it says no, that site has had its last meal and the next one goes on by the same rule.
 */
export function allocate(sites: Site[], needs: Record<string, Demand>, budget: number, options: Options,
  limits: Record<string, number> = {}, deliver: (site: Site) => boolean = () => true): Record<string, Demand> {
  const entries = sites.map(site => ({
    site, need: needs[site.id], given: zero(), limit: limits[site.id] ?? total(needs[site.id]),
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
        const value = weight * (1 + carry * 0.25) * (1 - entry.given[group] / entry.need[group])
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
      let changed = true
      while (remaining && changed) {
        changed = false
        for (const entry of entries) {
          const group = tier ?? equalGroup(entry)
          if (entry.given[group] >= entry.need[group] || total(entry.given) >= entry.limit || !give(entry, group)) continue
          remaining--
          changed = true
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
