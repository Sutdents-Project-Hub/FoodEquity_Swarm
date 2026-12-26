# FoodEquity Swarm – See Who Waits Before You Decide

When a food bank van breaks down, someone decides who waits. FoodEquity Swarm replans the routes in seconds and shows who goes without under three sharing rules, before the dispatcher approves.

**GenHacks 2026** · Healthcare & Environmental

[Demo film · 2:06](genhacks/video/Demo.mp4) · [English captions](genhacks/video/Demo.srt) · [Narration](genhacks/video/Narration.m4a) · [Technical report](genhacks/Technical_Report.pdf)

## Inspiration

A dispatcher can find another van for a lost stop. The harder question is whose delivery gets pushed back to make room.

In October 2026, thieves put seven Second Harvest trucks out of service in Toronto (Global News, 11 October). In January, vandalism had already stopped four trucks and left about 20,000 pounds of food undelivered (CP24 and CBC, 7 January). We built FoodEquity Swarm so a dispatcher can see the people affected by a route change before approving it.

## What it does

**Take the dispatch desk.** The Toronto example starts with four vans, 24 sites and 2,150 meal requests. Each plate on the map fills as deliveries arrive.

1. **Break a van.** Choose *Simulate a setback*, then *Van 2 breaks down*. The number waiting rises from 240 to 960.
2. **Replan.** The other vans bid for the lost stops. 960 falls to 432, and the app shows who paid for it: 13 sites gain, 7 lose.
3. **Compare the rules.** Same meals, three maps. Equal shares leaves 422 people waiting, Low-income areas first 586, Weighted shares 432.
4. **Review and approve.** A separate reviewer returns the first plan for going over the demo's spending limit. The cheaper plan saves $176.67, and 313 more people wait. Two equal buttons show both outcomes. You choose.
5. **Deliver.** In the driver view, tap *Delivered* and the plate fills.

Messy reports work too. With the optional model on, type "Dave's truck conked out, he drives number 3" and the app asks "Is Van 3 out for the rest of the day?" before anything changes.

A food bank can also enter its own sites, vans and food, or paste a spreadsheet. English and Traditional Chinese.

## How we built it

One Vite, React and TypeScript app. No database, no account. A day is saved in the browser.

- **Engine.** Pure TypeScript in a Web Worker, seeded so a day always replays the same way. It has three sharing rules and three routing methods: fixed morning routes, one central solver, and van agents that bid on open stops.
- **Separate jobs.** Intake turns a tap or a message into a structured change. Planning proposes. Review recalculates meals, times and budget with separate code and never repairs a plan. No agent can dispatch.
- **Message handling.** Rules read reports first. With the optional reader enabled, unresolved messages go to OpenAI as typed, without the site or van list. Its reply can only prompt a question.
- **Checks.** Unit and property tests, comparisons against exhaustive search, Playwright flows and axe accessibility checks.

## Challenges we ran into

- **A report can refer to last year.** On 465 test sentences the first reader confirmed 14 reports that needed clarification. A later version still misread "Van 2 hit a deer last year, 20 minutes." Now a person confirms every suggested interpretation.
- **A benchmark that hid the problem.** Our first protocol gave each van one load, so more than 40% of requests went unmet on a normal day. We added a depot reload and reran every seed.

## Accomplishments that we're proud of

We replayed 200 generated delivery days with one or two setbacks each.

- **Replanning cut thrown-away meals by about two thirds**, from 168.9 to 53.6 a day under Weighted shares, compared with keeping the morning routes.
- **The rule changes who waits more than how many.** Low-income areas first left 3.1% of low-income need waiting, against 16.3% under Equal shares, with about the same number of meals delivered. We estimated this need at 1.65 times the census rate.

Separately, on 37 casual reports we wrote, the right answer was the first button 35 times with the model and 8 without. No wrong change was ready to apply.

**Where we lose.** Van bidding does not beat one central solver, which delivers 10 to 14 more meals on time per day. The Results screen shows this as large as the wins.

## What we learned

The map changed how we read our own results. Seeing the number waiting fall from 960 to 432 felt like a win until we saw seven sites lose meals. We put the three maps side by side so dispatchers can see that trade-off before choosing a rule.

We also checked small routes by trying every possible order. That independent check caught missed meals. Our comparison with unchanged morning routes still leaves an open question. How much would a dispatcher recover with a few phone calls?

## What's next

- **Field testing.** Compare replanning with a dispatcher's phone calls. We have yet to test with a food bank.
- **Public access.** Offer the local demo on the web.
- **Road distances and donor pickups.** Neither is modelled yet.

Toronto geography and census figures are public data. The sites, orders, costs and travel times are scenario inputs.

## Tools and sources

| Tool or source | What it was used for |
| --- | --- |
| Claude Code, OpenAI Codex | Development of much of the code, tests, interface and documentation. |
| OpenAI GPT-6 Luna (Responses API) | Optional report interpretation. Without a key, the built-in rules handle all messages. |
| React, Vite, TypeScript, Zod | App and planning engine |
| Lucide, Lato via Fontsource | Icons and font |
| Vitest, Playwright, axe-core, ESLint, Mapshaper | Tests, accessibility checks, data build |
| City of Toronto Neighbourhoods and Neighbourhood Profiles, 2021 census | Map shapes, population, low-income share. Contains information licensed under the Open Government Licence – Toronto |
| Hermes Agent (MIT) | The in-app task board uses five of its Kanban states |
| Templates | None |

**Team contributions.** Operations design defined the breakdown and approval flow. Engineering built report intake, van bidding and a separate budget check. Evaluation compared three sharing rules and three routing methods across the same 200 days.

## Demo video

**FoodEquity Swarm | Who waits when a delivery van breaks down?**

Follow one Toronto delivery scenario from a breakdown to dispatch approval. Compare three sharing rules and see how a tighter budget changes the number of people waiting.

https://github.com/Sutdents-Project-Hub/FoodEquity_Swarm

## Gallery

| Image | Caption |
| --- | --- |
| [Cover](genhacks/Thumbnail.png) | FoodEquity Swarm: when a food bank van breaks down, see who waits before you choose. |
| [01 Problem](genhacks/gallery/01_Problem.png) | One van breaks down and the number waiting rises from 240 to 960 of 2,150 in the example. |
| [02 Solution](genhacks/gallery/02_Solution.png) | The same meals under three sharing rules: 422, 586 or 432 people waiting in one scenario. |
| [03 Workflow](genhacks/gallery/03_Workflow.png) | Four steps from breakdown to dispatch: report, replan, compare, deliver. |
| [04 Feature A](genhacks/gallery/04_Feature_A.png) | The cheaper plan saves $176.67 and 313 more people wait. The app shows both. You decide. |
| [05 Feature B](genhacks/gallery/05_Feature_B.png) | Type what you heard. The app asks a question back and changes nothing until you confirm. |
| [06 Architecture](genhacks/gallery/06_Architecture.png) | A deterministic engine plans and reviews in the browser. A report can trigger a question. |
| [07 Results](genhacks/gallery/07_Results.png) | In 200 test days, replanning cut thrown-away meals from 168.9 to 53.6 a day (Weighted shares). |
| [08 Impact](genhacks/gallery/08_Impact.png) | For a food bank with a small fleet: what works today and what is still open. No real users yet. |
