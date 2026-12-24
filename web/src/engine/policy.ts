import { groups, total, zero } from './model'
import type { Demand, Group, Options, Site } from './model'

type Entry = { site: Site; need: Demand; given: Demand; limit: number }

export function allocate(sites: Site[], needs: Record<string, Demand>, budget: number,
  options: Options, limits: Record<string, number> = {}): Record<string, Demand> {
  const entries = sites.map(site => ({
    site, need: needs[site.id], given: zero(), limit: limits[site.id] ?? total(needs[site.id]),
  })).sort((a, b) => total(b.site.carriedOver) - total(a.site.carriedOver) ||
    a.site.id.localeCompare(b.site.id, 'en'))
  if (options.policy === 'welfare') {
    const eligible = entries.flatMap(entry => groups.map(group => ({ entry, group })))
    for (let served = 0; served < budget; served++) {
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
      winner.entry.given[winner.group]++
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
          if (entry.given[group] >= entry.need[group] || total(entry.given) >= entry.limit) continue
          entry.given[group]++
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
