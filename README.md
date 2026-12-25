# FoodEquity Swarm

**FoodEquity Swarm helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting.**

The GenHacks 2026 demo follows one Toronto food-bank delivery day. Break a van, see the change in the map's plates, compare how three sharing rules distribute the same meals, review and approve the routes, and confirm a drop-off from the driver view. On the demo day, 240 of 2,150 people are waiting before Van 2 breaks down. If nobody takes over its stops, 960 wait. Replanning brings that down to 432. English and Traditional Chinese are available throughout.

![FoodEquity Swarm's Toronto delivery map and site list](docs/images/today.jpg)

A food bank can also put in its own sites, vans and food, on the map or from a spreadsheet, then plan, approve and hand each driver a route to copy or print.

![Setting up your own sites, vans and food on the map](docs/images/setup.jpg)

[Rule comparison](docs/images/compare.jpg) · [Plan review](docs/images/review.jpg) · [Budget return](docs/images/review-return.jpg) · [Mobile driver view](docs/images/drive.jpg)

## Run

Use Node 22.12 or 24 LTS and pnpm 10.34.9.

```sh
cd web
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://localhost:5182>. The app runs in the browser without accounts or API keys. The demo day and your own day are saved separately, on this device only.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

## Limits and evidence

Toronto neighbourhood boundaries and profiles inform the map ([Open Government Licence – Toronto](https://www.toronto.ca/city-government/data-research-maps/open-data/open-data-licence/)). On the demo day, sites, demand, routes, cost, timing and delivery receipts are simulated. On your own day, drive times and costs are still estimates. Its route planner brought as many meals as any route could on all 1,200 small days we checked [against every route](docs/evaluation.md#routes-for-a-food-banks-own-day). The app does not dispatch vehicles or store information about individual guests. Results charts read the recorded benchmark in `web/bench/results`. Averaged over 200 days, central planning delivers 10 to 14 more meals on time per day than van teamwork, depending on the rule.

[Web setup](web/README.md) · [Architecture](docs/architecture.md) · [Design](docs/design.md) · [Evaluation](docs/evaluation.md) · [Competition notes](docs/competition.md) · [Data and credits](docs/integrations.md)

## License

[MIT](LICENSE). Data, fonts and packages keep their own licenses, listed in [credits](docs/integrations.md).
