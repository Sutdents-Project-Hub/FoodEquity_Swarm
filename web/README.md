# FoodEquity Swarm web

A delivery planner that runs in the browser, with a simulated demo day and a place for your own. The Toronto map, comparison, review, driver view and recorded results each have a URL. Start by reporting that Van 2 broke down for the day, by picture or in one sentence such as "Van 2 broke down and is not coming back today". Replan, compare the three sharing rules, review the plan and approve it, then confirm the driver's first drop-off. The English and Traditional Chinese interfaces share the same locally saved delivery day.

## Run locally

Use Node 22.12 or 24 LTS and pnpm 10.34.9. From this directory:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://localhost:5182>. The comparison shows all three rules under the selected routing method, without a spending limit. After a setback, **Replan delivery** and picking a rule both start review with a $450 spending limit. The limit is set low for the demo so that Review returns a plan. It is not a real budget. Before any setback there is no limit, and a limit you changed or approved is kept. Review shows the two draft maps and their trade-off. Approve the revised plan, raise the limit to the first draft’s cost rounded up to the cent, or edit the limit manually. After raising it, press **Approve dispatch** to send the first draft out. The driver can confirm all or part of the reserved meals and see the route plate fill. If the simulation is before the arrival time, confirmation advances it to that arrival first.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
pnpm intake:check
```

The build writes static assets to `dist/`. `dist/licenses.txt` holds the licences of the bundled packages and `dist/LICENSE.txt` this project's own licence. Playwright manages its own preview server on port 5194 and injects a fake Responses upstream. `e2e/demo.ts` computes the figures the tests expect from the engine and the recorded results, and prepares saved days that `e2e/states.spec.ts` opens. `tests/support.ts` holds the people and meals check that runs in every state. For an alternate local dev port, use `pnpm dev --port 5195`.

## Your own day

**Use your own sites** on Today opens `/setup`. Tap a neighbourhood or search for one, then type the meals each site needs. Add vans and food, set how long a van stays at each site, and press **Plan this day**. From then on every screen uses your data, and the badge says so. The form saves itself in this browser. **Back to the demo day** switches back without losing it.

To bring sites from a spreadsheet, choose **Import a list** and paste the rows or pick a CSV file:

| Column | Also accepted | Needed |
| --- | --- | --- |
| `name` | site, 站名 | Yes |
| `neighbourhood` | area, 社區 | Yes, unless `lat` and `lng` are filled in |
| `lat`, `lng` | latitude, longitude, 緯度, 經度 | Instead of a neighbourhood |
| `meals` | people, 份數 | Yes. Whole numbers up to 1,000. In a CSV file, a number with a comma needs quotes: `"1,000"`. |
| `opens`, `closes` | from, to, 開始, 結束 | No. Blank means 9:00 to 12:00. Write times like 9:00 or 1:30 PM. |
| `low_income_percent` | 低收入比例 | No. Blank uses the city's figure. |

**Files and starting over** exports the whole form, opens it again on another computer, or clears it. [How an own day differs from the demo](../docs/architecture.md#a-food-banks-own-day)

## Data and experiment

```sh
pnpm build:data
pnpm experiment
```

The data build needs Python 3 and curl. It downloads both official Toronto files into a temporary directory and writes the joined profiles, simplified GeoJSON, and source audit to `src/data/`. The source audit records the workbook rows, checks all 158 identifiers, and compares three original workbook cells per field with the generated data. Contains information licensed under the [Open Government Licence – Toronto](https://www.toronto.ca/city-government/data-research-maps/open-data/open-data-licence/). [Source audit](src/data/sources.json)

The fixed experiment contract is in `bench/parameters.json`. The experiment runs all 18 configurations on the same 200 days. `bench/results/` contains paired confidence intervals, individual days, small exhaustive comparisons and measured timings. To verify deterministic content in a separate directory run `pnpm experiment --output /path/to/a/scratch/directory`. Timing depends on the machine and workload. [Experiment details](bench/README.md)

`node --import tsx scripts/own-day-check.ts` plans 120 made-up own days with the current and the basic routes and writes `bench/results/own-day-check.json` in about a minute. Add a number for more or fewer days. `node --import tsx scripts/own-day-best.ts` checks 1,200 small days against every possible route and writes `bench/results/own-day-best.json` in about five minutes.

## Optional integrations

`GET /api/intake` reports capability and `POST` reads a report through the OpenAI Responses API when `OPENAI_API_KEY` is set in the server environment. The default is `gpt-6-luna` with low reasoning effort. Set `OPENAI_MODEL` for an override. Both Vite dev and preview read the optional `web/.env.local` file on the server. The built-in rules read every report first. The model helps when they have no answer to offer, and their question stays when it is disabled, fails or finds nothing. Its suggestion is a question. Both readers require a coordinator to confirm the result. `pnpm intake:check` scores the built-in rules on recorded sentences without calling a model. [How it is measured](../docs/evaluation.md#reading-a-one-sentence-report)

When enabled, the interface says that a message the rules cannot settle goes to OpenAI. `POST` takes the words as typed with either the kinds of change they can mean (`{ message, kinds }`) or a request for a full suggestion (`{ message, suggest: true }`). The sites and vans stay in the browser. The server requests `store: false`. See [deployment and privacy](../docs/deployment.md) for retention and spending controls.

`pnpm model:check` compares reading with and without the real model on recorded sentences. It needs a key, makes 50 calls and costs about US$0.003. Add `--answers` to list the wrong ones and `--record` to save the result. `--casual` reads the 56 reports in casual words instead, for about US$0.006. All other tests use a fake upstream. [What the model adds](../docs/evaluation.md#with-the-optional-model)

`pnpm hermes:sync run.json --board board-slug` imports simulated task histories to a named, existing local Hermes board. Omit `--board` to use the local CLI's selected board. Imports are idempotent for the same task history. A changed history is a new archival card. The adapter uses documented Kanban commands without assigning tasks or starting an agent. It has been tested with a fake `hermes` executable. [Hermes Kanban](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/kanban.md)

## Implementation notes and credits

See the [engine interface](src/engine/README.md) for event semantics and simulation assumptions. The worker computes all plans and the interface replays completed events. Results fetch the bundled benchmark summary only when opened. Geographic outlines are loaded on the map routes. Browser storage contains the starting world and replayable commands of the demo day and of your own day, the setup form and the language preference.

`vercel.json` configures the static output, deep links and security headers. The optional intake API is independent of the rest of the app. No hosted environment is configured in this repository.

See [integrations and credits](../docs/integrations.md) for licenses.
