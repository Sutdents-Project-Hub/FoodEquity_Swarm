# Competition notes

**One line.** FoodEquity Swarm helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting.

**Track.** Healthcare & Environmental. Each project enters one track.

## Judging criteria

Each criterion counts for 25%. Technical Execution also asks how much the team built during the hackathon, so keep the commit history readable.

| Criterion | What we offer | Proof a judge can see |
| --- | --- | --- |
| Impact (25%) | Coordinators see who misses out before they approve a plan. Fewer meals expire in a late van. | Share of low-income requests met and meals discarded, by rule, over 200 simulated days. |
| Technical Execution (25%) | Live replanning in the browser with a separate reviewer, on real Toronto neighbourhood data. | Break any van and the plan is recalculated. Property tests, exhaustive check on small cases. |
| Creativity (25%) | The ethical choice is shown instead of hidden inside one best route. | Three maps, same meals, different people waiting. |
| Presentation (25%) | One picture explains it: plates on a map that fill or stay empty. | The status line changes from people waiting to people served. Video under three minutes. |

## Path for a judge opening the app

1. Watch the vans, then press **Simulate a setback** and break Van 2.
2. See which sites lose meals on the unchanged routes, then select **Replan delivery** to see how many meals can be recovered.
3. Compare the three rules and see who waits under each.
4. Choose **Greatest benefit**. Watch Review return the plan for exceeding the daily spending limit, compare the first and revised maps, then select **Approve revised dispatch**. The secondary action raises the demo limit just enough to review the first draft again.
5. Select **Open driver view**, then **Delivered** to confirm the first stop and fill its plate on the driver map.

The same five steps are the video. Record at normal speed, start on the problem and keep it under three minutes.

## Questions people ask

| Question | Answer |
| --- | --- |
| Is one rule correct? | That is the food bank's decision. The app shows the consequences. |
| Is the swarm better than one solver? | Read the measured answer on the Results screen, including where it loses. |
| Is the data real? | Neighbourhood shapes, population and low-income share are real. Sites, requests, costs and travel times are simulated. |
| Where is the AI? | Separate agents read reports, bid for stops, recalculate the plan and return it when it fails. With a key set, GPT-6 Luna reads free-text reports, and the coordinator confirms each one before it counts. Built-in rules do the reading without a key. |

## Event facts

Check the current rules on [Devpost](https://genhacks-open.devpost.com/rules) before submitting.

| Point | Detail |
| --- | --- |
| Deadline | 26 December 2026, 17:00 Eastern, which is 27 December, 06:00 in Taipei |
| Who can enter | Students aged 13 or older, any team size. Companies are excluded. |
| What to submit | Devpost page, one track, public code link, video of up to three minutes on YouTube or Vimeo with embedding on, every teammate added |
| AI coding tools | Allowed, confirmed by the team mentor on 24 December 2026. Say on the submission page how they were used. |

## Before submitting

- [ ] Say that AI coding tools wrote much of the code, interface and documentation, and describe what each student decided, built or tested
- [ ] Credit data, fonts, libraries and models
- [ ] Every number in the page and video matches `web/bench/results`
- [ ] Simulated content is called simulated
- [ ] The live link works in a private window and on a phone
- [ ] The text is in the students' own words
