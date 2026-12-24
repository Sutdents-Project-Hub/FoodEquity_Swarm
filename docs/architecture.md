# Architecture

One Vite, React and TypeScript app under `web/`. The public demo is static files. Planning runs in a Web Worker. There is no database and no account. A day is kept in local storage.

```
web/
  src/engine/      pure logic, seeded random numbers, no React
    model.ts       types and Zod schemas
    world.ts       sites, vans, stock, travel times, disruptions
    policy.ts      equal shares, low income first, welfare weights
    routing.ts     fixed, central, swarm bidding and reloads
    review.ts      independent recalculation and limits
    coordinator.ts board, events and approval
    metrics.ts
  src/data/        generated Toronto data with source and date
  src/main.tsx     application shell and routes
  api/             optional model proxy
  scripts/         data build, experiment runner
  bench/results/   committed experiment output
```

## Data

- Neighbourhood shapes, population and low-income share (LIM-AT) come from the City of Toronto, 158 neighbourhoods, 2021 census, under the Open Government Licence – Toronto. `scripts/build-data` downloads, simplifies and records the source, licence, date and row used.
- 24 delivery sites are **fictional** and placed inside real neighbourhoods. Their requests are simulated from population and low-income share. Never name a real organization.
- Travel time is straight-line distance times a detour factor and a speed. It is an assumption, shown as one.

## Browser interface

| URL | Presentation and input |
| --- | --- |
| `/` | SVG Toronto map, forecast plates, disruption reports, and equivalent site and van lists |
| `/compare` | Three reviewed forecasts for the same day and routing method, with rings where wait counts differ |
| `/review` | Four illustrated stations, a moving plan document, a sequenced summary, draft maps and approval controls |
| `/drive/:van` | Next approved stop, single-van route, and a full or partial meal receipt that fills its plate |
| `/results` | One benchmark question at a time, with a chart and data table |

The UI worker computes normal, unchanged-route and replanned forecasts through the existing planner and reviewer. Animation shows those forecasts and replays recorded handoffs. The review UI uses the in-memory snapshots of drafts produced by the coordinator. Session replay rebuilds that evidence from the same commands. Forecast playback fills plates at scheduled arrival without advancing the engine clock. Receipt confirmation advances the simulation to the actual scheduled arrival when needed. The browser stores a replayable session and language preference locally. Changing language does not dispatch or reset any commands.

The app uses same-origin static assets, including the SVG geometry input and Lato. The map, secondary screens and benchmark summary load on demand. The public demo does not request either optional integration.

## Core model

```ts
type Site  = { id; neighbourhoodId; open: [min, min]; requests: { lowIncome: number; other: number }; carriedOver }
type Van   = { id; capacity; shift: [start, end]; costPerKm; costPerHour; tripLimit? }
type Batch = { id; meals; readyAt; useBy }
type Plan  = { options; trips: { vanId; loadAt; returnAt; stops }[]; unmet: { siteId; lowIncome; other; code; details }[]; metrics }
type Event = { seq; at; agent; type; taskId; data }   // append only, the UI renders from this
```

## Sharing rules

1. **Equal shares.** One meal per site per round, skipping sites that have enough.
2. **Low-income households first.** Fill low-income requests first, then the rest. Equal rounds within each step.
3. **Welfare weights.** Give the next meal where its weighted benefit is highest. Low-income requests start with a higher weight, and weight falls as a group's needs are met. The starting weight is adjustable and visible.

A rule sets targets. Routing decides what can physically arrive, then left-over meals are shared again under the same rule.

## Routing methods

| Method | How it works |
| --- | --- |
| Fixed routes | Keep the morning routes. Stops of an unavailable van are lost unless a remaining van passes them. |
| Central replanning | One solver rebuilds all routes with insertion and local search |
| Swarm replanning | Each van agent bids on open stops with its true added cost and lateness (contract net). The best bid wins, then vans may trade stops. |

Central and Swarm get the same deterministic search budget and the same limits. Each van can return to the depot and load once more within its shift. A breakdown takes it out for the day unless Intake provides repair minutes. Food still on a broken van away from the depot stays unavailable until projected return. A day-long failure leaves that cargo out of available stock and the use-by clock still applies. Also measure how many stops change for drivers. Report the winner, even if it is not Swarm.

## Agents

| Agent | Does | Never |
| --- | --- | --- |
| Intake | Turns a tap or a message into a structured change, flags unmet requests, asks when unsure | Guesses a van or a number |
| Planning | Applies the rule, runs routing, returns a plan with reasons | Approves its own plan |
| Review | Recalculates quantities, arrival times, use-by, hours and the bank’s daily budget from raw data with separate code | Repairs the plan |
| Oversight | Compares the plan with the rule and the remaining needs, prepares the approval, follows receipts | Dispatches |
| Coordinator | Moves cards, sends failed reviews back with the reason, stops after three tries and asks a person | Invents results |

Every attempt uses the current disruption data. The first plan prioritizes feasible deliveries without a spending cap. If Review recalculates a larger cost than the bank’s daily budget, it records the amount over budget and returns the plan. The second search enforces the cap. A third attempt favors low-cost stops. When none produces a reviewable plan with service, the coordinator asks a person. Unmet requests expose a reason code, requested and planned counts, the policy target, stock and opening times so the interface can translate the explanation.

## Coordinator and Hermes

The in-app board uses the same states as the [Hermes Agent](https://github.com/NousResearch/hermes-agent) Kanban (MIT): ready, running, review, blocked, done. `pnpm hermes:sync <run.json>` copies a run onto a local Hermes installation through its command line. The app never claims to run Hermes in the browser.

## Optional language model

`GET /api/intake` reports whether the server has enabled the optional OpenAI reader. `POST` sends the coordinator’s message and the permitted van and site context to the Responses API. The server validates the strict schema, known IDs and stated quantities, then returns a proposed change or a question in the report’s language. The interface labels the reader, supports cancellation and always requires explicit confirmation. Built-in rules take over if the service is disabled or fails.

The default model is `gpt-6-luna` with low reasoning effort. The 12-second call uses `store: false`. See [deployment](deployment.md) for privacy, spending controls and the live model check.

## Limits

Requests and costs are simulated. The rules express choices a food bank must own. They are not a measure of real need.
