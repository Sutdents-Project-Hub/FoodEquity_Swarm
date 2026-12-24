# Evaluation

**Questions.** Which rule reaches the people most in need? Does bidding between vans plan as well as one central solver? What does each extra on-time meal cost if the food bank adds a backup van?

## Setup

Three rules × three routing methods × 200 seeded days, with every combination facing the same days. Each day has one or two disruptions. A second run adds one backup van.

## Measures

- Share of requests met on time: all, low-income, and the ten communities with the lowest coverage
- Meals on time, late, discarded and undelivered, which must add up to stock
- Cost per on-time meal. For the backup van, extra cost divided by extra on-time meals, shown as undefined when no meal is gained.
- Stops changed for drivers, planning time, review rejections

Report the mean, a 95% interval from paired bootstrap over days, and the days where a method lost. On small cases with up to seven stops, compare with an exhaustive search and report the gap.

Fix all parameters before the 200-day run and record them with the results. If parameters change afterwards, say so and rerun everything. `scripts/experiment` writes `web/bench/results/*.json`, and the Results screen reads those files. No number is typed by hand. Keep the full run under about one minute per worker by splitting seeds.

## Protocol 2 and the historical comparison

Protocol 1 used one load per van and added 45 inspection minutes to a timed breakdown. On the reference seed, even a 60-minute breakdown left all three equal-share methods serving 1,415 meals. Normal unmet demand exceeded 40%. Across the 200 four-van days, Swarm delivered 4.705, 9.00 and 6.59 fewer on-time meals per day than Central under equal, low-income and welfare allocation, respectively. Under the equal rule, adding a backup van yielded 66.91 additional daily meals for Central and 84.315 for Swarm. The original parameters, daily outcomes, summary, exhaustive cases and timings remain in [protocol-1](../web/bench/protocol-1/).

Protocol 2 models a van with no repair estimate as out for the day, permits one depot reload per van, and keeps unavailable cargo out of dispatchable stock. Earlier opening and loading windows make a midday reload possible, while shorter first-batch lifetimes make delays consequential. Nominal batches total 1,830 meals and requests use 0.50% of the population before seeded variation. This puts the reference day near 10–20% unmet under normal operating conditions and makes lost fixed-route coverage visible. The models use the same search budget for Central and Swarm and the same stock and windows for all methods. The simulated daily budget is optional and left unset in the paired experiment to isolate routing and policy effects. Its rejection and retry behavior is tested separately.

Every seed and method was rerun. The [protocol 2 results](../web/bench/results/) include the same-day demonstration matrix. The exhaustive reference retains its controlled single-load fixture with up to seven sites, two vans and one batch. Both the engine and enumerator use that fixture’s single-load limit.

## What this cannot show

Requests, costs and travel times are simulated. Results compare methods under these assumptions and do not predict impact in Toronto.
