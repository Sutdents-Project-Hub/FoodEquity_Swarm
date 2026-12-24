# FoodEquity Swarm

**FoodEquity Swarm helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting.**

The GenHacks 2026 demo follows one Toronto food-bank delivery day. Break a van, see the change in the map's plates, compare how three sharing rules distribute the same meals, review and approve the routes, and confirm a drop-off from the driver view. English and Traditional Chinese are available throughout.

![FoodEquity Swarm's Toronto delivery map and site list](docs/images/today.jpg)

[Rule comparison](docs/images/compare.jpg) · [Plan review](docs/images/review.jpg) · [Budget return](docs/images/review-return.jpg) · [Mobile driver view](docs/images/drive.jpg)

## Run

Use Node 22.12 or 24 LTS and pnpm 10.34.9.

```sh
cd web
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://localhost:5182>. The demo runs in the browser without accounts or API keys. The delivery day is saved on this device.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

## Limits and evidence

Toronto neighbourhood boundaries and profiles inform the map. Sites, demand, routes, cost, timing and delivery receipts are simulated. The demo does not dispatch real vehicles or store information about individual guests. Results charts read the recorded benchmark in `web/bench/results` and include cases where central planning serves more meals on time than van teamwork.

[Web setup](web/README.md) · [Architecture](docs/architecture.md) · [Design](docs/design.md) · [Evaluation](docs/evaluation.md) · [Competition notes](docs/competition.md) · [Data and credits](docs/integrations.md)
