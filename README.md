# FoodEquity Swarm

**FoodEquity Swarm helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting.**

[Watch the demo · 2:06](docs/genhacks/video/Demo.mp4) · [Read the story](docs/devpost.md) · [Technical report](docs/genhacks/Technical_Report.pdf) · [English captions](docs/genhacks/video/Demo.srt)

![FoodEquity Swarm's Toronto delivery map and site list](docs/images/today.jpg)

## Overview

You are this morning's dispatcher at a food bank. A van breaks down and there is not enough to go round. The app replans the routes in seconds, puts three ways of sharing the same meals side by side, and waits for you to approve one. It never picks for you.

Built for GenHacks 2026, track Healthcare & Environmental. The demo follows one simulated delivery day in Toronto, in English and Traditional Chinese. A food bank can also plan its own day with its own sites, vans and food.

## Problem

In October 2026, thieves put seven of Second Harvest's food trucks out of service in Toronto. In January 2026, vandalism had already stopped four of its trucks, and about 20,000 pounds of food did not reach its charities. Sources are under [References](#references).

On a morning like that, every quick fix also decides who goes without. We put that choice on the screen before anyone approves a plan. [Why this matters](docs/market.md) has the numbers, the existing tools and what counts against us.

## Solution

Show the consequences before anyone approves. On the demo day, 240 of 2,150 people are waiting before Van 2 breaks down. If nobody takes over its stops, 960 wait. Replanning brings that down to 432, and the app names the 13 sites that gain and the 7 that lose.

![The same meals under three sharing rules, with the people left waiting](docs/images/compare.jpg)

## Key features

| Feature | What you see |
| --- | --- |
| Live map | Each site is a plate that fills as meals arrive. The empty part is who still waits. |
| Five setbacks | A breakdown, a late van, more guests, a closed road, extra meals. Pick a card or type one sentence. |
| Three sharing rules | Equal shares, Low-income areas first and Weighted shares, on three maps of the same day. [Screenshot](docs/images/compare.jpg) |
| Review before approval | A separate reviewer recalculates every plan. Over the spending limit, it returns the plan and shows the cheaper one with its cost in people waiting. [Review](docs/images/review.jpg) · [Budget return](docs/images/review-return.jpg) |
| Driver view | Next stop, arrival time and a **Delivered** button on a phone. Routes can be copied or printed. [Screenshot](docs/images/drive.jpg) |
| Your own day | Enter sites, vans and food on the map or from a spreadsheet, then plan, approve and hand over routes. |
| Results | 200 simulated days of evidence, with our losses shown as large as our wins. |

![Setting up your own sites, vans and food on the map](docs/images/setup.jpg)

## System architecture

One static web app. Planning runs in a Web Worker in the browser. There is no database and no account, and a day is saved on this device only.

```mermaid
flowchart LR
  P([Dispatcher]) -->|tap or one sentence| I[Intake<br>built-in rules]
  I -.->|only if the rules have no answer| M[(Optional model<br>returns a question)]
  M -.-> I
  I -->|structured change| PL[Planning<br>sharing rule + routing]
  PL --> R[Review<br>separate recalculation]
  R -->|fails a limit| PL
  R -->|passes| O[Oversight<br>prepares approval]
  O --> A([Dispatcher approves])
  A --> D[Driver view<br>confirms each drop]
```

- **Deterministic core.** The engine in `web/src/engine` is pure TypeScript with seeded random numbers. The same day and commands give the same plan.
- **Three routing methods.** Fixed morning routes, one central solver, and van agents that bid for open stops and trade them.
- **A model that can only ask.** Built-in rules read every report. The optional model helps only when they have no answer, and its answer becomes a question a person must tap and confirm.

[Architecture](docs/architecture.md) explains the rules, the agents and the limits each plan must keep.

## Tech stack

| Part | Tools |
| --- | --- |
| App | TypeScript, React, Vite, Web Worker, SVG map, Zod |
| Look | Lato via Fontsource, Lucide icons, project artwork |
| Optional model | OpenAI Responses API, `gpt-6-luna`, through `web/api/intake.ts` |
| Tests | Vitest, Playwright, axe-core |
| Data build | Python 3, curl, Mapshaper |

## Installation

Use Node 22.12 or 24 LTS and pnpm 10.34.9.

```sh
cd web
pnpm install --frozen-lockfile
```

## Environment variables

None are needed. The app runs in the browser without accounts or API keys.

| Server variable | Needed | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | Optional | Lets the model help with reports the built-in rules leave open |
| `OPENAI_MODEL` | Optional | Overrides `gpt-6-luna` |

For a local test, copy `web/.env.example` to `web/.env.local`. Keys stay on the server. [Deployment and privacy](docs/deployment.md)

## How to run

```sh
pnpm dev
```

Open <http://localhost:5182>. The demo day and your own day are saved separately, on this device only.

## Usage

1. Watch the count fall as the vans arrive. Press **Simulate a setback** and choose **Van 2 breaks down**.
2. Press **Replan delivery**, then see which sites gain and which lose.
3. Press **Compare the rules** and see who waits under each.
4. Choose **Weighted shares**. Review returns the first draft for going over the demo's spending limit. Decide between the two buttons, then approve.
5. Press **Open driver view**, then **Delivered**.

For a real day, press **Use your own sites**. [Web guide](web/README.md) covers the spreadsheet columns and every command.

## Testing and results

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Results charts read the recorded benchmark in `web/bench/results`: three rules, three routing methods and 200 simulated days, each with one or two setbacks.

| Finding | Number |
| --- | --- |
| Replanning against keeping the morning routes, Equal shares | Thrown-away meals fall from about 136 to 70 a day |
| Low-income areas first against Equal shares | Unmet low-income need 3.1% against 16.3%, with about the same meals delivered |
| Central planning against van teamwork | Central delivers 10 to 14 more meals on time per day, depending on the rule |
| Own-day route planner | As many meals as any route could bring on all 1,200 small days we checked [against every route](docs/evaluation.md#routes-for-a-food-banks-own-day) |
| Casual reports, 37 messages | Right answer on the first button 35 times with the model, 8 with the rules alone, and no wrong change ready to apply |

[Evaluation](docs/evaluation.md) has the method, the intervals and what the numbers cannot show.

## AI and third-party tools

- **In development.** AI coding assistants, Claude Code and OpenAI Codex, wrote much of the code, tests, interface and documentation under the team's direction and review.
- **In the product.** Optional: OpenAI `gpt-6-luna` suggests a reading of a typed report that the built-in rules leave open. The list of sites and vans is never sent, and a person confirms every change. Without a key, the built-in rules do all the reading.
- **Data.** City of Toronto Neighbourhoods and Neighbourhood Profiles, 158 neighbourhoods, 2021 census. Contains information licensed under the [Open Government Licence – Toronto](https://www.toronto.ca/city-government/data-research-maps/open-data/open-data-licence/).
- **Libraries, font and icons.** Listed with their licences in [Data and credits](docs/integrations.md). No template was used.

## Limitations

- No food bank has used the app yet, and we have not interviewed a dispatcher.
- On the demo day, sites, demand, routes, cost, timing and delivery receipts are simulated. Neighbourhood boundaries and profiles are real.
- On your own day, drive times and costs are still estimates. There are no road distances or live traffic.
- The low-income group is simulated from census rates. It stands in for whichever group a food bank chooses to put first.
- A real dispatcher may move stops by phone, which could make the gain from replanning smaller. We have not tested that.
- The app does not dispatch vehicles, track them live, or store information about individual guests.

## Future development

- Try it with a first food bank, starting with a dispatcher interview.
- Deploy the public demo. [Plan](docs/deployment.md)
- Use road distances instead of straight lines times a detour factor.
- Model pickups from donors.
- Share one day between the dispatcher's and the drivers' devices.

## Team

FoodEquity Swarm team — GenHacks 2026

## References

- Global News, 11 October 2026: [seven Second Harvest trucks out of service](https://globalnews.ca/news/12099225/second-harvest-truck-vandalism/)
- CP24, 7 January 2026: [four Second Harvest trucks vandalized](https://www.cp24.com/local/toronto/2026/01/07/4-trucks-belonging-to-toronto-food-charity-vandalized-on-new-years-day-police-investigating/)
- CBC, 7 January 2026: [Second Harvest trucks vandalized](https://www.cbc.ca/news/canada/toronto/second-harvest-four-trucks-vandalized-9.7037182)
- City of Toronto Open Data: Neighbourhoods and Neighbourhood Profiles, 2021 census

More sources, with their limits, are in [Why this matters](docs/market.md).

[Project overview](docs/project-overview.md) · [Architecture](docs/architecture.md) · [Design](docs/design.md) · [Evaluation](docs/evaluation.md) · [Competition notes](docs/competition.md) · [Data and credits](docs/integrations.md) · [Web setup](web/README.md)

## License

[MIT](LICENSE). Data, fonts and packages keep their own licenses, listed in [credits](docs/integrations.md).
