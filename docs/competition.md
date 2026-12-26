# Competition notes

**One line.** FoodEquity Swarm helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting.

**Track.** Healthcare & Environmental. Each project enters one track.

## Judging criteria

Each criterion counts for 25%. Technical Execution also asks how much the team built during the hackathon, so keep the commit history readable.

| Criterion | What we offer | Proof a judge can see |
| --- | --- | --- |
| Impact (25%) | Coordinators see who misses out before they approve a plan. In 200 simulated days, replanning cut thrown-away meals from about 136 to 70 a day under equal shares. | Results shows people waiting, meals thrown away and low-income need met, by rule, over 200 simulated days. |
| Technical Execution (25%) | Live replanning in the browser with a separate reviewer, on real Toronto neighbourhood data. | Break any van and the plan is recalculated. Property tests, and checks against every possible route. On 1,200 small days somebody could enter, all 7,200 plans brought as many meals as any route could. |
| Creativity (25%) | Many route tools let you set priorities, but the choice sits in the settings. Here each choice is shown side by side before anyone approves. | Three maps, same meals, different people waiting. |
| Presentation (25%) | One picture explains it: plates on a map that fill or stay empty. | The headline counts down from everyone waiting to those left out as the vans arrive. Video under three minutes. |

## Path for a judge opening the app

1. Watch the count fall as the vans arrive, then press **Simulate a setback** and choose **Van 2 breaks down**. Typing "Van 2 broke down and is not coming back today" and then **Read message** and **Apply change** does the same. The example messages under the box describe a 40-minute repair, so their numbers differ.
2. See who loses a meal if nobody takes over the stops: 240 people waiting becomes 960. Select **Replan delivery** to bring it down to 432, and see which sites gain and which lose.
3. Select **Compare the rules** and see who waits under each.
4. Choose **Weighted shares**. Watch Review return the first draft for going over the $450 spending limit, which is set low for the demo and applies only after a setback. Then decide between two equal buttons, each saying how many people wait, how many meals are thrown away and what it costs. **Approve the revised plan** sends the vans out. **Raise the limit** checks the first draft again, and you still press **Approve dispatch** after that.
5. Select **Open driver view**, then **Delivered** to confirm the first stop and fill its plate on the driver map.

The [video](genhacks/video/Demo.mp4) highlights key decisions in this workflow. Some waits are shortened.

## Questions people ask

| Question | Answer |
| --- | --- |
| Is one rule correct? | That is the food bank's decision. The app shows the consequences. |
| Is the swarm better than one solver? | Not in our tests. Averaged over 200 days, central planning delivers 10 to 14 more meals on time per day, depending on the rule. Van teamwork still did better on 38 to 52 of those days. In three small cases checked against every possible plan, van teamwork was 90, 4 and 0 meals short of the best. Results shows both. |
| Aren't almost all food bank clients low income? | Yes. In a 2022 survey, 96% of Toronto food bank clients lived below the poverty line. Our low-income group is simulated: each neighbourhood's census rate times 1.65, about 23% of requests. The factor is our assumption that food banks serve more low-income people than live nearby on average. The group stands in for whichever group a food bank chooses to put first. |
| What does "plan unchanged" mean? | The morning plan carries on and only the setback's own losses apply. For a breakdown, nobody takes over that van's stops. A real dispatcher may move some by phone, which would make the gain from replanning smaller. We have not tested that. |
| Is the data real? | Neighbourhood shapes, population and low-income share are real. Sites, requests, costs and travel times are simulated. |
| Where is the AI? | Separate agents read reports, bid for stops, recalculate the plan and return it when it fails. Built-in rules read the free-text reports. With a key set, GPT-6 Luna helps with the ones they leave open: "Dave's truck conked out, he drives number 3" becomes "Is Van 3 out for the rest of the day?" Every van, site and number has to be in the message. On 37 new reports in casual words the right answer was the first button 35 times instead of 8, and nothing the model says can be applied without a tap and a confirmation. |

## Event facts

Check the current rules on [Devpost](https://genhacks-open.devpost.com/rules) before submitting.

| Point | Detail |
| --- | --- |
| Deadline | 26 December 2026, 17:00 Eastern, which is 27 December, 06:00 in Taipei |
| Who can enter | Students aged 13 or older, any team size. Companies are excluded. |
| What to submit | Devpost page, one track, public code link, video of up to three minutes on YouTube or Vimeo with embedding on, every teammate added |
| AI coding tools | Allowed, confirmed by the team mentor on 24 December 2026. Say on the submission page how they were used. |

## GenHacks 2026 materials

The [project story](devpost.md) includes the track, methods, results, limitations, team roles, tool credits and gallery. The [technical report](genhacks/Technical_Report.pdf) gives the supporting evidence.

The [demo film](genhacks/video/Demo.mp4) runs 2:06 at 1080p. [English captions](genhacks/video/Demo.srt) and the [edited narration](genhacks/video/Narration.m4a) follow the same timeline.

The project description distinguishes recorded tests from example data. Devpost handles individual team membership and the embedded video link. The repository contains the source and the downloadable film.
