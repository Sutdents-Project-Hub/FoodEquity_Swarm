# Architecture

One Vite, React and TypeScript app under `web/`. The public demo is static files. Planning runs in a Web Worker. There is no database and no account. A day is kept in local storage.

```
web/
  src/engine/      pure logic, seeded random numbers, no React
    model.ts       types and Zod schemas
    world.ts       sites, vans, stock, travel times, disruptions
    policy.ts      equal shares, low-income areas first, weighted shares
    routing.ts     fixed, central, swarm bidding and reloads, as the experiment recorded them
    own-routing.ts the same three methods for a food bank's own day
    review.ts      independent recalculation and limits
    coordinator.ts board, events and approval
    forecast.ts    where the day stands, and the plan before a setback, unchanged and replanned
    hours.ts       when a day starts and ends
    numbers.ts     whole numbers and decimals as people type them
    own-day.ts     a food bank's own form, what is missing or impossible in it, and the day it makes
    own-csv.ts     site lists in and out
    own-report.ts  one-sentence reports for sites with any name
    metrics.ts
  src/data/        generated Toronto data with source and date
  src/main.tsx     application shell and routes
  api/             optional model proxy
  scripts/         data build, experiment runner
  bench/results/   committed experiment output
```

## Data

- Neighbourhood shapes, population and low-income share (LIM-AT) come from the City of Toronto, 158 neighbourhoods, 2021 census, under the [Open Government Licence – Toronto](https://www.toronto.ca/city-government/data-research-maps/open-data/open-data-licence/). Low-income rates use 2020 incomes, when pandemic benefits pushed the [national rate](https://www150.statcan.gc.ca/n1/daily-quotidien/220713/dq220713d-eng.htm) down to 11.1% from 14.4% in 2015. They likely understate need today. `scripts/build-data` downloads, simplifies and records the source, licence, date and row used.
- The demo's 24 delivery sites are **fictional** and placed inside real neighbourhoods. Their requests are simulated from population and census low-income share. The map carries a "Simulated sites" note. Never name a real organization.
- Travel time is straight-line distance times a detour factor and a speed. It is an assumption, shown as one.

## A food bank's own day

`/setup` holds a form of 1 to 40 sites, 1 to 8 vans and up to 12 batches of food. `ownWorld` turns a finished form into the same `World` the simulator uses, with one extra field, `own`. Everything that differs from the demo depends on that field, so the simulated days and the recorded experiment stay exactly as they were.

| | Demo day | Own day |
| --- | --- | --- |
| Hours | 8:00 to 14:00 | First van out to last van back |
| Low-income requests | Census rate times 1.65 | The share typed for each site. It starts at the census rate, without the 1.65. Extra guests count with the same share, never with the rounded number of a small site. |
| Spending limit after a setback | A low demo limit | None until a person sets one |
| Next day | New simulated requests | The same sites, vans and food, plus open requests and the rule last used. It starts a new saved session, so the app opens as fast after a month as on day one. |
| Time at each site, average speed | 4 minutes, 26 km/h | Typed under Vans. They start at 10 minutes, our guess, and 26 km/h. Loading stays at 5 minutes. |
| Planning the two loads | The second load is planned after the first is settled | Both loads of every van are planned together, so a van may come home early, wait for a later batch or save its second load for a site that opens late |
| Route search | 950 evaluations, one pass | Starts from the bids or the central planner, from full loads, from short trips and from the basic routes of the demo day. Then stops, loads and waiting times change while that brings more meals, or as many meals closer to the rule and for less. |
| Handing out the food | The rule shares the remaining food again for the second load | The rule names a site for each meal, and the meal counts only if a van can bring it. Meals already placed move to another van or batch to make room. When that is not enough, one drop gives up food so that two others gain, for example when a site should take half its meals early and the rest from a batch that is ready later. |
| A site split over two trips | Whatever is left | Each visit brings at least 10 meals where vans and food allow it, such as 291 and 10. This never holds food back: two visits of 10 and 9 are fine when that is all a van can carry. |
| Sites no van can reach | The rule sets food aside for them | Their share goes to the other sites |
| Fixed routes | The morning routes, with a rescue near the end | Vans keep their own sites in the usual order, but may leave one out or come home in between |
| Order of the rows | Not relevant | The same list gives the same routes in any order. Ties go by site name. |

The rows about routes came from trying real-looking lists. The basic routing fills the first load as far as it goes, so a van could miss a site that opens late, stay at the depot all day because the first batch would expire on the way, or bring one site two loads while its neighbour got nothing. [`scripts/own-day-check.ts`](../web/scripts/own-day-check.ts) compares the two on 1,080 plans: 120 made-up lists of 1 to 40 sites, under every rule and routing method. In total the own-day routes bring 8.0% more meals and cost 3.8% more, so a meal costs 3.9% less. 384 plans bring more meals, 695 bring as many and one brings 2 fewer. They are not always cheaper. Of the 695 plans with as many meals, 206 cost less and 340 cost more, together 4.0% more. 336 of those 340 follow the sharing rule more closely: over the 695 plans, meals that went to another site than the rule names fell from 110,119 to 38,306. [Result](../web/bench/results/own-day-check.json) The recorded experiment keeps the basic routing, so its results include none of this.

`findStops` lists what must be filled in or fixed before planning. `findWarnings` names what will leave people waiting: a site no van can reach while it is open, food that expires on the way, or too little food or space.

Site lists come in as comma, semicolon or tab separated text with English or Chinese column names. A row with a problem is left out and explained by row and column. The other rows go in. Nothing is guessed: `1,000` is a number of meals, but `1,5` and `10%` are not, and `08:01:99` is not a time. A row where a comma without quotes may have split a number in two, such as `1,200` with the `200` in a notes column, is refused, with how to write either meaning. Cells in quotes are taken as they are. A table with two columns for the same thing is refused too. A name that already exists updates that site. An unknown neighbourhood gets up to three close names to pick from. Cells are only ever shown as text, and an exported cell that starts like a formula gets a leading apostrophe.

| Key in local storage | Holds |
| --- | --- |
| `foodequity-session-v1` | The demo day |
| `foodequity-own-session-v1` | The own day in progress |
| `foodequity-own-setup-v1` | The form, saved on every change |
| `foodequity-day` | Which of the two days is open |
| `foodequity-own-reader` | Whether OpenAI may read reports on an own day |

The two days never write to each other's keys. Other tabs follow through storage events. A saved own day that cannot be read opens the demo with a message and leaves the form alone.

## Assumptions against real food banks

These describe the demo day.

| Assumption | What we checked |
| --- | --- |
| A small fleet: four vans and 24 fictional sites | Far smaller than Toronto's real networks |
| About 1,830 meals a day | Think of it as a prepared-meal run, not a full grocery delivery. Use-by times are simulated and temperature is not tracked. |
| Daily requests are 0.5% of residents | Toronto's food bank visits average about 0.4% of residents a day |
| 26 km/h | Slightly faster than [measured downtown traffic](https://globalnews.ca/news/11644993/toronto-traffic-report-2025), about 22.5 km/h |
| Unmet requests move to the next run | At a real site that may be a week away |
| Every trip starts from one depot | Pickups from donors are not modelled |
| Low-income requests are each neighbourhood's census rate times 1.65 | We assume the people who come to a food bank are more often low-income than residents. The 1.65 is our choice, not a measurement. The result is rounded to whole requests at each site and can never exceed the site's total. It lifts the low-income part from about 14% to about 23% of requests. |
| Low-income requests are counted separately | The group stands in for whichever group a food bank chooses to put first. In a [2022 survey](https://www.dailybread.ca/wp-content/uploads/2023/06/DB-WhosHungryReport-2022-Digital-1.pdf), 96% of Toronto food bank clients lived below the poverty line, so a real food bank would pick a narrower group, such as families with young children. |

## Browser interface

| URL | Presentation and input |
| --- | --- |
| `/` | SVG Toronto map, forecast plates, disruption reports, and equivalent site and van lists |
| `/compare` | Three reviewed forecasts for the same day and routing method, without a spending limit. The three sites that differ most are lettered on every map and list. |
| `/review` | Four illustrated stations that report their own figures, a moving plan document, draft maps, and two equal choices with their consequences |
| `/drive/:van` | Next approved stop, single-van route, and a full or partial meal receipt that fills its plate. The approved route can be copied as a message or printed, one sheet per van. When a van carries more than one batch, every stop says which one to unload. A van that was already on the road shows what is still on board instead of a new load. Nothing is sent. |
| `/setup` | A map to tap, a search box and lists for sites, vans and food, a picture of need against supply, and import and export |
| `/results` | One benchmark question at a time, with a chart and data table |

The UI worker computes the forecast before a setback, the same plan carried on unchanged, and the replanned forecast. **Replan delivery** issues the same `plan` command Review uses, so Review continues with the plan already on Today. Animation shows those forecasts and replays recorded handoffs. The review UI uses the in-memory snapshots of drafts produced by the coordinator. Session replay rebuilds that evidence from the same commands. Forecast playback fills plates and counts down the headline at scheduled arrival without advancing the engine clock. The site list follows the same clock, so its rows always add up to the headline. When motion is reduced, playback ends at once on the finished numbers. Receipt confirmation advances the simulation to the actual scheduled arrival when needed. The browser stores a replayable session and language preference locally. Changing language does not dispatch or reset any commands.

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
2. **Low-income areas first** (`low-income`). Fill the estimated low-income requests at every site first, then the rest. Equal rounds within each step.
3. **Weighted shares** (`welfare`). Give the next meal where its weighted benefit is highest. Low-income requests start with a higher weight, and weight falls as a group's needs are met. The starting weight is adjustable and visible.

A rule sets targets. Routing decides what can physically arrive, then left-over meals are shared again under the same rule.

## What "plan unchanged" means

`carry-on.ts` takes the plan in force just before the latest setback and carries it on. Vans keep their stops, order and loads. Only the setback's own losses apply, and a driver skips a stop that has closed, whose meals have expired or that would overrun the shift.

| Setback | What happens to the unchanged plan |
| --- | --- |
| Van breaks down | Nobody takes over its stops. With a repair time, it restarts late and skips what it can no longer make. |
| Van runs late | It drives the same route late |
| Road closes | The detour also delays later stops on the same van |
| More guests | Loads stay the same, so the extra guests wait |
| Extra meals arrive | No van collects them, so nobody receives them. Those that expire today are thrown away. |

A van reloads only once it is really back at the depot. If it breaks down on the way home, that means after the repair and the rest of the drive.

People and meals are both conserved in every state. On time plus waiting equals requests. On time plus late plus discarded plus undelivered equals stock. Meals count as discarded when they expire before the day ends, and as undelivered when they are still good. After several setbacks, the earlier ones count as already replanned. A report the engine refuses changes nothing, also not the clock, and never becomes the setback to compare with, live or after a refresh. This is not the same as the experiment's fixed morning routes, which start from a geographic sequence without optimization.

## A new plan while vans are on the road

A trip that has left the depot stays with its van. A new plan keeps its remaining stops and meals, and only its own setback changes it: a delay or a timed repair moves it later, though never before a drop already made has had its time, a road closure adds the detour, and a van that is out for the day loses it. New requests, extra food and problems of other vans only touch the trips that have not left. The planner counts the meals on the road as handed over, and that van as back at the depot when its trip ends. Review rejects a plan that changes such a trip, and drives the rest of it again with its own code.

Every van that is out has one trip, which ends when it is back at the depot. All that is on board and not dropped off is at the depot from that minute, and no other van can load it before. A van without a stop left still has to come home, so the last stop and the road back are part of the cost of every new plan, and its next load starts after that. `carryOn` works this out once, for the new plan and for the forecast of keeping the old one, which also loads only food that is at the depot by then. Review works out the return times again and rejects a load that comes too early.

A trip whose meals are still on another van has not left, whatever the clock says. This happens when nobody confirmed the drops of the van that brings them back. The Drive screen then asks for those drops first and accepts none for the waiting trip. When the loading time has passed, the trip needs a new plan, which loads it once the other van is back.

- **Never fewer meals than before.** The approved trips that have not left, including one that is being loaded, stay a candidate. When the search under the same rule finds fewer meals than they bring, they are proposed again. A setback of the van itself or a lower spending limit can still cost meals.
- **Sharing goes on, it does not start over.** The rule counts what each site already received today and what is on its way, so a site that was served early does not get a second equal share first.
- **A drop nobody confirmed has not been made**, as far as the app knows. The van can leave that site at the time of the report at the earliest. **Report something else** says so and suggests confirming finished drops first.
- **A spending limit cannot call vans back.** When the trips on the road already cost more than the limit, they finish and nothing else leaves. The app then shows the real cost and says so.

## Where the day stands

`forecastDay` names one stage, and every screen words itself from that stage.

| Stage | Meaning |
| --- | --- |
| `estimate` | Nothing is reviewed yet. The numbers are a forecast. |
| `reviewed` | A plan passed review and waits for approval |
| `returned` | No plan passed. Today offers the spending limit, a repair time or closing the day, and claims no improvement. When every van has made its two trips, only closing the day is left. |
| `approved` | Vans follow an approved plan. It stays in force, with its own rule, limit and figures, until another plan is approved, even if a later review is returned. |
| `lapsed` | A late receipt changed the remaining times, so the rest needs a new plan |
| `closed` | The day is over. Only confirmed drops count. |

Confirmed drops replace the planned figures of the approved plan, so a short delivery shows at once on Today and Review and in the "before" of the next setback. A van that has arrived but has not confirmed counts as on schedule while the drop can still be confirmed. Once the site has closed or the shift would overrun, that van's remaining stops count as missed, **Delivered** is disabled with the reason, and the app offers to plan the rest again. After a setback, replanning keeps the rule in force and any limit a person approved.

## Routing methods

| Method | How it works |
| --- | --- |
| Fixed routes | Keep the morning routes. Stops of an unavailable van are lost unless a remaining van passes them. |
| Central replanning | One solver rebuilds all routes with insertion and local search |
| Swarm replanning | Each van agent bids on open stops with its true added cost and lateness (contract net). The best bid wins, then vans may trade stops. |

Central and Swarm get the same deterministic search budget and the same limits. Each van can return to the depot and load once more within its shift. A load that has left counts for the whole shift, also after a new plan, and Review counts loads for itself. A breakdown takes a van out for the day unless Intake provides repair minutes. A repair time reported later brings it back. Food still on a broken van away from the depot stays unavailable until projected return. A day-long failure leaves that cargo out of available stock and the use-by clock still applies. Also measure how many stops change for drivers. Report the winner, even if it is not Swarm.

## Agents

| Agent | Does | Never |
| --- | --- | --- |
| Intake | Turns a tap or a message into a structured change, flags unmet requests, asks when unsure | Guesses a van or a number |
| Planning | Applies the rule, runs routing, returns a plan with reasons | Approves its own plan |
| Review | Recalculates quantities, arrival times, use-by, hours and the bank’s daily budget from raw data with separate code | Repairs the plan |
| Oversight | Compares the plan with the rule and the remaining needs, prepares the approval, follows receipts | Dispatches |
| Coordinator | Moves cards, sends failed reviews back with the reason, stops after three tries and asks a person | Invents results |

Every attempt uses the current disruption data. The first plan prioritizes feasible deliveries without a spending cap. If Review recalculates a larger cost than the bank’s daily budget, it records the amount over budget and returns the plan. The second search enforces the cap. A third attempt favors low-cost stops. An empty plan fails review whenever requests and usable meals remain, with or without a limit. It passes only when there is nothing left to do. When no draft passes, the coordinator asks a person. Unmet requests expose a reason code, requested and planned counts, the policy target, stock and opening times so the interface can translate the explanation.

## Coordinator and Hermes

The in-app board uses five of the [Hermes Agent](https://github.com/NousResearch/hermes-agent) Kanban states (MIT): ready, running, review, blocked, done. `pnpm hermes:sync <run.json>` copies a run onto a local Hermes installation through its command line. The app never claims to run Hermes in the browser.

## Reading a one-sentence report

`parseIntake` works in three steps. `intake-numbers.ts` finds vans, sites, times, clock times and counts, in English and Chinese, and swaps each for a mark. `intake-words.ts` lists what each phrase means: what happened, why it may not count, what a length of time measures, and words that add nothing. `intake.ts` then decides.

- A change is ready to apply only when every word was explained, the van or site was named and the number was exact. Anything else becomes one question about that part, in the language of the message, with one-tap answers when a complete change can be offered.
- These always lead to a question: denials, reports that are over, another day, plans, conditions, questions, requests, hearsay, estimates, ranges, corrections, two events in one message, a fault that is not the van itself, and text that looks like code or an order.
- A tow truck's arrival is not a repair time, a head count is not an increase, and "expires in 30 minutes" counts from now while the plan counts from pickup.
- "⅓ hour" is 20 minutes and "20 minutes plus 20 minutes" is 40. The same time twice without a word that adds them up leads to a question.
- A breakdown without a repair time is read as out for the rest of the day. The card says so before anyone applies it.

`own-report.ts` wraps these rules for site names of any kind. A name typed exactly as a site has it means that site. When two names differ only in simplified and traditional characters, capitals or spacing and the message fits neither exactly, it asks which one and shows the neighbourhood beside each. A report that corrects its own number offers both numbers, the latest one first. When only the first one can be read, it asks again without offering the number that was taken back. A number with a minus in front, also one after a colon or apart from its number, always leads to a question, and so does a number of guests after a dash that may be one. The dash after “sorry” or 更正 counts as a minus. A range such as 20-30 is no minus. What a message says of the food is kept apart from the van: food that went bad leads to a question and never offers a breakdown for it, and a breakdown with the food unharmed is still a breakdown. When the food of one van is fine and another van broke down, only the second one counts. The check of a model’s answer follows the same rules.

[Evaluation](evaluation.md#reading-a-one-sentence-report) records how often it reads correctly.

## Optional language model

`GET /api/intake` reports whether the server has enabled the optional OpenAI reader. The built-in rules always read first. The model helps in two ways.

**1. Only what happened is unknown.** The report names one van or one road and states one exact time, as in "Van 3 ran over a nail, 25 minutes".

`openChanges` in `own-report.ts` decides that with `intake-open.ts`. Everything around the unknown words must be explained. Doubt, a near miss, a wish, an order, another day, a second event, a part of a site name or a missing time leaves the list empty, and nothing is sent.

| Step | What it holds |
| --- | --- |
| Browser to server | The message as typed, and the kinds it can mean: late, broken down, road closed |
| Server to OpenAI | The same two, with our instructions |
| Answer | One kind or "none". There is no field for a number, a name or free text. |
| On the page | A question with our own reading of the van, the site and the time: "Will Van 3 be out for 25 minutes?" |

**2. The rules have no answer to offer, or guess past words they do not know.** "Dave's truck conked out, he drives number 3" or "a church just dropped off 90 lasagnas". `intake-suggest.ts` then sends the message alone, and the model returns what happened, the van number, the place in the words of the message, the minutes and the count. The browser checks each of them against the message:

- A number that the message does not hold, as digits, words or 中文, is dropped, and the page asks for it with a few answers to tap: "How late will Van 3 be?" 15, 30 or 60 minutes.
- A place has to be in the message, and it is matched with the list of sites here. The list is never sent.
- Food that went bad and a choice between two named vans stay with the rules' own question.

**A model's answer is never ready to apply.** No list of doubtful words can be complete, so the answer only leads to a question. Its pick is the first button, and the other possible answer stays beside it. A person taps one, checks the card and applies it. If the model answers "none", gives two answers, adds anything to its answer, fails or takes too long, the question from the rules stays.

The interface labels the reader and supports cancellation. On a food bank's own day only the built-in rules read, until a person ticks a box. The default model is `gpt-6-luna` with low reasoning effort. The 12-second call uses `store: false`. See [deployment](deployment.md) for privacy and spending controls, and [evaluation](evaluation.md#with-the-optional-model) for what it adds.

## Limits

On the demo day, requests and costs are simulated. On an own day, drive times and costs are still estimates: there are no road distances or live traffic. The rules express choices a food bank must own. They are not a measure of real need.
