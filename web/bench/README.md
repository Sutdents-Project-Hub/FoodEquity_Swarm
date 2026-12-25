# Experiment protocol

The paired comparison runs 200 distinct seeds and nine routing-policy combinations, once with four vans and once with an additional standby van. For a seed, population-derived initial demand, stock, and disruptions are identical in both cases. An additional van incurs CAD 42 even if it does not depart. Under fixed routes it has no stops, so on all 200 days it brings the same number of meals for CAD 42 more. Fixed routes begin with predefined geographic morning sequences and allow a rescue only near the end of an existing route.

`parameters.json` fixes the generator, seed range, stock assumptions, search budget, disruption distributions and bootstrap seed. Protocol 2 introduces a second depot load, revised receiving windows and stock lifetimes, and day-long breakdowns. Protocol 1 is preserved in `protocol-1/`.

- On-time coverage uses requested meals as its denominator. Low-income coverage uses only that group's requests. Worst-ten coverage is the mean of the ten lowest community coverage rates on each day.
- Plans cannot dispatch late meals. The formal evaluation reports late, discarded and undelivered meals separately. Leftover stock is discarded if its use-by time precedes the modeled day close.
- Stops changed counts changes in driver or index from the shared morning sequence, including dropped stops. Cost includes simulated distance, shift time and standby cost where applicable.
- The 95% percentile bootstrap uses the same resampled seed indices for all policy, method and backup comparisons. The incremental backup cost is total paired cost change divided by total paired on-time meals gained. It is undefined when the denominator is zero or negative.
- Small cases cover three, five and seven sites with two vans and one batch. The controlled cases enforce one load per van in both the enumerator and the engine. The independent enumerator evaluates feasible subset permutations, comparing the greatest on-time meal count and then cost among equal counts. In the three recorded cases, van teamwork was 90, 4 and 0 meals short of the best. Central planning was 35, 0 and 25 short.
- Review rejects an actual constraint discrepancy. All attempts use current traffic. An independent budget check can return an over-budget plan when a coordinator sets a daily cap. The paired experiment leaves that cap unset.

`summary.json` contains means, paired intervals and seeds for each losing comparison. `days.json` contains the inputs and outcomes for every day. `small-cases.json` records exact and heuristic outcomes. `demo-scenarios.json` records entry-state outcomes for normal operation and the five disruption types. `timing.json` records host-dependent observations. These describe the simulator and are insufficient to estimate Toronto outcomes.

## A food bank's own day

`node --import tsx scripts/own-day-check.ts` compares the routes of an own day with the basic routes above, on made-up lists of sites. It writes `results/own-day-check.json`. It is separate from the recorded experiment and has no part in its results. [What it shows](../../docs/architecture.md#a-food-banks-own-day)

`node --import tsx scripts/own-day-best.ts` compares the routes of 1,200 small own days with every route there is and writes `results/own-day-best.json`. [What it shows](../../docs/evaluation.md#routes-for-a-food-banks-own-day)

## Report reading

`intake/tuned.json` holds the sentences the reading rules were written with, and `intake/held-out.json` holds sentences written after the rules were frozen. `pnpm intake:check` writes `results/intake-reading.json`. Its `heldOut.firstRun` is stored once and never replaced. `heldOut.current` appears when the rules have changed since then, and is no longer independent. The script stops if the held-out sentences are edited. To test new rules fairly, write a new set.

`intake/new-words.json` describes setbacks in words the rules do not know, with as many traps, and was used to write the instructions for the optional model. `intake/new-words-held-out.json` was written at the same time. It has been seen since. `intake/open-reports-held-out.json` was written before the current design of the model reading and read once after it was final. In all sets, `card` is the right change when a sentence is marked "ask" only because it gives an estimate.

`intake/casual-reports-held-out.json` holds 56 messages in the words people use on the phone, written before the wider help was tried on more than twelve sentences. `about` marks a report that leaves a number out. `pnpm model:check --casual --record` writes `casual` in `results/model-reading.json` and never replaces its `firstRun`.

`pnpm model:check --record` writes `seen` in `results/model-reading.json` and makes paid calls. `--held-out` writes `heldOut`, runs once and refuses a second time. Both count where the right change is: `ready` to apply, on the `firstButton` or a `laterButton` of a question, or nowhere, so that the person has to `writeMore`. `question` is the right outcome for a sentence without a change. `answers` has one row for every sentence that was sent. `firstDesign` and `secondDesign` are earlier versions, counted in another way.
