# Engine API

Import browser-safe logic from `src/engine/index.ts`. The default state from `createDay(seed?, backup?)` contains a fictional depot, 24 fictional sites within Toronto neighbourhoods, four vans, and perishable batches. The fifth van is enabled for the backup scenario. The same seed and commands reproduce the same state.

```ts
let day = createDay()
day = dispatch(day, { type: 'disrupt', change: { type: 'delay', vanId: 'van-2', minutes: 60 } })
day = dispatch(day, { type: 'plan', options: { policy: 'welfare', routing: 'swarm', welfareWeight: 2.4 } })
if (day.proposal) day = dispatch(day, { type: 'approve', taskId: day.proposal.taskId })
```

- `comparePolicies(day, routing, welfareWeight)` returns three reviewed proposals with per-site targets, trip schedules, unmet explanations and outcome metrics. `reviewPlan(snapshot, plan)` independently recomputes feasibility and costs.
- `forecastDay(day, previous)` in `forecast.ts` returns the plan in force before the latest setback, the same plan carried on unchanged, and the current plan. `carryOn` applies only the losses the setback itself causes. Its unmet codes add `vehicle` for stops lost with a van and `unplanned` for demand nobody loaded. `reviewOptions(day)` gives the options Review starts from.
- `parseIntake(text, { vans, sites })` returns a proposed structured disruption only when every word of the report is explained. Otherwise it returns a question about the unclear part, with `choices` when a complete change can be offered and `approximate` when the number is an estimate. Apply a change only after the coordinator confirms. `matchesMessage` checks a change from the optional model with the same reading. To teach the rules a phrase, add it to `intake-words.ts` and run `pnpm intake:check`.
- Advance integer Toronto-local minutes via `dispatch`. Read `vanPositions` for map locations, `nextStop` for the next unconfirmed stop, and `remainingDemand`, `deliveredBySite` and `liveMetrics` for actual state. Use `deliver` with the stop ID, van ID and count. The engine accepts a partial or zero receipt and rejects early, expired, duplicate, excess or out-of-order delivery. Open unmet requests roll into the next day and affect allocation.
- `exportSession` and `restoreSession` replay schema-valid commands for local persistence. `exportRun` exports the event stream for Hermes. `src/data/experiment.ts` exposes `loadExperimentSummary()` and `loadSmallCases()` for published benchmark results.

Each event has a monotonic `seq`, simulated `day` and `at`, `agent`, `taskId`, `status`, `type`, and structured `data`. Intake emits `disruption-applied`. Planning emits `planning-started` and `plan-proposed`. Review emits `review-passed` or `review-rejected`. Oversight emits `approval-requested` or `human-required`. The coordinator emits `card-ready`, `dispatch-approved`, `dispatch-suspended`, `action-rejected`, `time-advanced`, and day transitions. Drivers emit `receipt-recorded`. Rejections include check output and a numeric overage for budget failures. Set `options.dailyBudget` to let independent Review reject the first over-budget plan and ask Planning to search under the new cap. Read `unmet[].code` and `unmet[].details` for localization. Worker replies include all events appended during an operation, in order.

Routes use a distance multiplier, simulated travel speed and up to two depot loads per van per plan. Delays and timed repairs stack. A breakdown without a repair duration takes the van out for the rest of the day. A road closure adds a modeled detour. A van waits at its next unconfirmed stop. A changed dispatch reserves unconfirmed cargo until its calculated return, including vehicle unavailability. Straight lines, trip costs and receipts are simulated.

Central and Swarm share a deterministic 950-evaluation search budget and the same common packing pass. The reproducible experiment separates runtime observations in [timing.json](../../bench/results/timing.json). Default reviewed replans are below one second on the measured machine.
