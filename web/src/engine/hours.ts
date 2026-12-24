import type { World } from './model.ts'
import { parameters as p } from './parameters.ts'

/** The simulated days share fixed hours. A food bank's own day runs from its first van out to its last van back. */
export const dayEnd = ({ own }: World) => own?.hours[1] ?? p.end
/** Minutes at each site and average speed. The simulated days share fixed ones. */
export const paceOf = ({ own }: Pick<World, 'own'>) => own?.pace ?? p
export const firstLoad = ({ own }: World) => own?.hours[0] ?? p.morningLoadAt

/** The experiment keeps its fixed search limit. Own days get a limit that grows with the number of sites and vans. */
export const searchBudget = ({ own, sites, vans }: World) =>
  own ? Math.max(p.routingBudget, sites.length ** 2 * vans.length) : p.routingBudget

/** When a van can come back later, fewer meals than this do not get a stop of their own. */
export const smallDrop = 10
