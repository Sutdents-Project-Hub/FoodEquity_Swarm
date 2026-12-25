# Evaluation

**Questions.** Which rule reaches the people most in need? Does bidding between vans plan as well as one central solver? What does each extra on-time meal cost if the food bank adds a backup van?

## Setup

Three rules × three routing methods × 200 seeded days, with every combination facing the same days. Each day has one or two disruptions. A second run adds one backup van.

## Measures

- Share of requests met on time: all, low-income, and the ten communities with the lowest coverage
- Meals on time, late, discarded and undelivered, which must add up to stock
- Cost per on-time meal. For the backup van, extra cost divided by extra on-time meals, shown as undefined when no meal is gained.
- Stops changed for drivers, planning time, review rejections

Report the mean, a 95% interval from paired bootstrap over days, and the days where a method lost. When the interval includes zero, the screen says there is no clear difference. On small cases with up to seven stops, compare with an exhaustive search and report the gap.

Fix all parameters before the 200-day run and record them with the results. If parameters change afterwards, say so and rerun everything. `scripts/experiment` writes `web/bench/results/*.json`, and the Results screen reads those files. No number is typed by hand. Keep the full run under about one minute per worker by splitting seeds.

## Protocol 2 and the historical comparison

Protocol 1 used one load per van and added 45 inspection minutes to a timed breakdown. On the recorded reference day, all three equal-share methods served 1,415 meals. Normal unmet demand exceeded 40%. Across the 200 four-van days, Swarm delivered 4.705, 9.00 and 6.59 fewer on-time meals per day than Central under equal shares, low-income areas first and weighted shares, respectively. The equal-shares gap was within noise. Under the equal rule, adding a backup van yielded 66.91 additional daily meals for Central and 84.315 for Swarm. The original parameters, daily outcomes, summary, exhaustive cases and timings remain in [protocol-1](../web/bench/protocol-1/).

Protocol 2 models a van with no repair estimate as out for the day, permits one depot reload per van, and keeps unavailable cargo out of dispatchable stock. Earlier opening and loading windows make a midday reload possible, while shorter first-batch lifetimes make delays consequential. Nominal batches total 1,830 meals and requests use 0.50% of the population before seeded variation. This puts the reference day near 10–20% unmet under normal operating conditions and makes lost fixed-route coverage visible. The models use the same search budget for Central and Swarm and the same stock and windows for all methods. The simulated daily budget is optional and left unset in the paired experiment to isolate routing and policy effects. Its rejection and retry behavior is tested separately.

Every seed and method was rerun. The [protocol 2 results](../web/bench/results/) include the same-day demonstration matrix. The exhaustive reference retains its controlled single-load fixture with up to seven sites, two vans and one batch. Both the engine and enumerator use that fixture’s single-load limit.

## What protocol 2 shows

Four vans, 200 days, differences in on-time meals per day with 95% intervals. A person not reached on time is still waiting, and a meal that misses its person is thrown away, so the same differences apply to people waiting and meals discarded.

| Rule | Van teamwork against fixed morning routes | Van teamwork against central planning |
| --- | --- | --- |
| Equal shares | +66.3 (48.5 to 86.0) | −14.1 (−25.7 to −1.9) |
| Low-income areas first | +65.7 (47.0 to 84.8) | −10.6 (−19.9 to −1.3) |
| Weighted shares | +115.2 (94.6 to 137.2) | −10.1 (−19.3 to −1.1) |

- **Replanning helps.** Under equal shares it cut thrown-away meals from about 136 to 70 a day. Central planning reached about 55. Fixed morning routes hardly react: a van only adds a missed stop close to its last one. A real dispatcher may move more stops by phone, which would make the gain smaller. We have not tested that.
- **Bidding does not beat one solver.** Averaged over 200 days, central planning delivers 10 to 14 more meals on time per day than van teamwork, depending on the rule. It does not win every day: van teamwork delivered more on 40, 52 and 38 of the 200 days under equal shares, low-income areas first and weighted shares.
- **The rule changes who waits more than how many.** Low-income areas first and equal shares deliver about the same total. The difference is within noise. Unmet low-income need is 3.1% against 16.3%.
- **There is room to improve.** In three small cases checked against every possible plan, van teamwork was 90, 4 and 0 meals short of the best. Central planning was 35, 0 and 25 short.
- **A fifth van is a costly way to add meals.** Each extra meal cost about $4.50 to $8.40, against about $0.41 for an average meal. It brought more meals on 73 to 101 of the 200 days and fewer on 10 to 15, because the route search is not exhaustive. Fixed morning routes give the extra van no stops, so it brings no more meals there, but keeping it ready still costs $42 a day, $8,400 over the 200 days.

| Days out of 200 with a fifth van | More meals | Same meals | Fewer meals |
| --- | --- | --- | --- |
| Equal shares, central planning | 77 | 113 | 10 |
| Equal shares, van teamwork | 93 | 94 | 13 |
| Low-income areas first, central planning | 87 | 101 | 12 |
| Low-income areas first, van teamwork | 101 | 88 | 11 |
| Weighted shares, central planning | 73 | 115 | 12 |
| Weighted shares, van teamwork | 77 | 108 | 15 |

The extra van also costs $42 to keep ready on every one of these days, whatever the meals. Costs cover vehicle and driver time only. Food, warehouse and staff costs are not included.

## Routes for a food bank's own day

A day somebody enters has its own route planner, so the results above say nothing about it. [`scripts/own-day-best.ts`](../web/scripts/own-day-best.ts) checks it on 1,200 made-up small days: one van, one to four sites, up to three batches of food, with hours, food or room too tight to serve everyone on nearly all of them. On 696 of them food comes in late, keeps for an hour or less, and has to reach sites with narrow hours. A further 192 days came up where no route can bring a single meal, and they are left out.

For each day the check tries every order of stops, every pair of trips and every useful waiting time, and works out how many meals any route could bring at most. It uses none of the planner's code. The answer is an upper bound: a plan that reaches it brings the most meals possible, but a plan below it would not show how many more could have gone out.

| 7,200 plans, three rules, van teamwork and central planning | Reach the upper bound | Stay below it |
| --- | --- | --- |
| Routes of an own day | 7,200 | 0 |
| Basic routes of the simulated days, on the same lists | 4,468 | 2,732 |

No plan broke a limit on opening hours, fresh food, stock, room on board, working hours or meals asked for. This proves the number of meals on small days only. It does not cover cost, the sharing rule, or days with more sites and vans, where trying every route is out of reach. An earlier planner missed meals on some of these days, and we used them to improve it, so they are no longer an independent test. With more than five sites or several vans the search is shorter, and it can miss a plan where several drops have to give up food for each other at once. Larger lists are compared with the basic routes in [architecture](architecture.md#a-food-banks-own-day).

## Reading a one-sentence report

`pnpm intake:check` compares the built-in rules with answers written in advance: either one change, or "ask" when a careful person would check first. [The result](../web/bench/results/intake-reading.json) counts correct readings, questions that were not needed, and wrong changes offered as ready to apply. The last one matters most, and a test keeps it at zero for the sentences the rules were written with.

After the rules were frozen, 64 new sentences, half English and half Chinese, were read once. That first run is kept and never overwritten.

| First run on new sentences | Count |
| --- | --- |
| Correct | 32 of 64 |
| Asked although the report was clear | 32 of 64. In 24 of them the right change was a one-tap answer. |
| Wrong and ready to apply | 0 of 64 |

- **The rules ask too much.** Of the 35 clear reports, only 3 got a card straight away. Causes such as a burst water main were unknown words, so the rules asked.
- **Zero is not a guarantee.** The same author wrote the sentences and the rules. Sentences written later to trick the rules did get wrong cards, for example a Chinese report that the meals in Van 2 had gone bad, read as a broken van. Those were fixed and moved to the tuned set, and real messages will be harder still. A person always confirms the change before it counts.

### With the optional model

**Casual words.** On the phone people say "truck one is toast". We wrote 56 such messages in English and Chinese, 37 reports and 19 that report nothing, after the wider help was built and tried on twelve other sentences, and read them once with `gpt-6-luna` on 2026-12-25.

| 37 reports, first run | Rules alone | With the model |
| --- | ---: | ---: |
| Right answer on the first button | 8 | **35** |
| Right answer on a later button | 3 | 0 |
| No answer to tap, so the person has to write more | 24 | 0 |
| Only wrong answers | 2 | 2 |
| Wrong change ready to apply | 0 | 0 |

Of the 19 messages without a report, 17 were left alone and two were asked about, the same as with the rules alone. The two misses are a van stuck on a ramp, read as broken down, and a broken tour bus that brought 35 guests, where the model found nothing. A report without a time counts as right when the page asks for exactly that. Half of the answers came within 0.9 seconds, the slowest took 2.3, and the run cost US$0.006. After this run we changed three questions: how long a road stays closed, a report that states two times, and a space in a Chinese sentence. One author wrote the messages, the rules and the instructions, so real ones will be harder.

The held-out reports below, read again in this way, have the right answer on the first button 48 times out of 54, against 18 for the rules alone. The four that only give an estimate are not counted here. The model also asks about 8 more of the messages that report nothing clear, for example "25 minutes or 3 hours".

**Only what happened is unknown.** The rest of this section measures the narrower help on its own, as it was before.

The model never makes a change ready to apply. It turns an open question into a suggestion. So `pnpm model:check` counts where the right change is after one message: ready, on the first button of the question, on a later button, or not offered at all. It ran on 2026-12-25 with `gpt-6-luna` at low reasoning effort. [The result](../web/bench/results/model-reading.json) holds every answer the model gave.

| Sentences | With a right change | Sent to the model | On the first button: rules, with model | Not offered: rules, with model |
| --- | --- | --- | --- | --- |
| Open reports, held out, run once | 58 of 116 | 39 | 20, **42** | 15, **9** |
| New words, seen before | 50 of 104 | 16 | 21, 31 | 11, 8 |
| New words, used to write the instructions | 50 of 100 | 24 | 22, 34 | 9, 5 |
| Earlier held-out sentences, seen before | 35 of 64 | 0 | 6, 6 | 1, 1 |
| Sentences the rules were written with | 200 of 465 | 0 | 8, 8 | 0, 0 |

No sentence in any set led to a wrong change that was ready to apply, with or without the model.

- **It saves reading, not a decision.** On the held-out sentences the rules already had the right change on some button in 43 of 58 reports. The model raises that to 49 and puts it first more often. The person still taps and confirms.
- **It can be wrong.** On the held-out sentences it suggested the right change 31 times and a wrong one once: a van that drives around a park for fun, read as late. It missed one closed road. The other half of the sentences are traps, and most never reach the model.
- **The new sentences were written before** the rules for what to send and the instructions were changed, and read once after both were final. Later the rules learned to ask about a breakdown that is still to come. With the recorded answers, every number in this table stayed the same.
- **Two earlier designs were unsafe.** First the model wrote the whole change. On the 465 sentences it got 115 of the 193 clear reports right and confirmed 14 it should have asked about. Then it only named what happened, and that became a card ready to apply. We recorded 84 of 104 correct and no wrong card, but an independent review found sentences such as "Van 2 hit a deer last year, 20 minutes" that could give a wrong card, and a flaw in how we counted estimates. [`tests/intake-model.test.ts`](../web/tests/intake-model.test.ts) keeps all of them, and mixes doubt, other times and second events with unknown words at random.
- **Limits.** One author wrote the sentences, the rules and the instructions. The samples are small, an answer can change between runs, and OpenAI can change the model.

## What this cannot show

The low-income group is simulated: each neighbourhood's census rate times 1.65, about 23% of requests. The factor assumes that people who come to a food bank are more often low-income than residents. It is our choice, not a measurement. See [assumptions](architecture.md#assumptions-against-real-food-banks). The group stands in for whichever group a food bank chooses to put first. In a [2022 survey](https://www.dailybread.ca/wp-content/uploads/2023/06/DB-WhosHungryReport-2022-Digital-1.pdf), 96% of Toronto food bank clients lived below the poverty line, so a real food bank would pick a narrower group, such as families with young children.

Requests, costs and travel times are simulated. Results compare methods under these assumptions and do not predict impact in Toronto.
