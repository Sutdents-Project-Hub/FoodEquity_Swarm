/** The rule Today opens with, and a spending limit set low on purpose so people can watch Review return a plan. */
export const demoRule = { policy: 'welfare', routing: 'swarm', welfareWeight: 2.4 } as const
export const demoBudget = 450

/**
 * Simulation assumption: people at food banks are more often low-income than residents, so each site's census rate
 * is raised by this factor. The factor is our choice, not a measured figure.
 */
export const lowIncomeFactor = 1.65

export const parameters = {
  defaultSeed: 20261224,
  start: 480,
  end: 840,
  speedKph: 26,
  detour: 1.28,
  loading: 5,
  service: 4,
  rescueKm: 1.2,
  routingBudget: 950,
  welfareWeight: 2.4,
  depot: [-79.407, 43.704],
  siteCount: 24,
  demandPerPopulation: 0.005,
  siteOpening: 510,
  siteOpeningSpread: 50,
  siteWindowMinimum: 175,
  siteWindowSpread: 55,
  morningLoadAt: 500,
  vans: [350, 360, 340, 365],
  backupCapacity: 270,
  backupFixedCost: 42,
  batches: [
    { meals: 420, readyAt: 480, useBy: 600 },
    { meals: 430, readyAt: 480, useBy: 645 },
    { meals: 440, readyAt: 495, useBy: 735 },
    { meals: 540, readyAt: 515, useBy: 800 },
  ],
} as const
