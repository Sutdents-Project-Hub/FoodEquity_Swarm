# Design

Pictures first, then pictures with a few words, then text. It should feel like a delivery app people already know.

## Look

Matches the proposal slides: warm paper, deep teal, amber, rust for trouble.

| Token | Value | Use |
| --- | --- | --- |
| `bg` | `#FFF8EA` | Page |
| `surface` | `#FFFFFF` | Panels |
| `ink` | `#1F3640` | Text, dark bar |
| `primary` | `#336B62` | Actions, delivered |
| `mint` | `#DDECE5` | Quiet fills |
| `amber` | `#F2B85F` | Waiting. Dark text only. |
| `rust` | `#A8432E` | Late, broken, rejected |

Vans use eight distinct colours, four of them on the demo day. Each van also carries a number, so colour is never the only cue. Check every pair for 4.5:1, or 3:1 for graphics.

Type: Lato (SIL OFL), as in the slides. Chinese uses the system font. Tabular figures for counts and times. Body 16 px or larger. Lucide icons, no emoji. Radius 16, 8 px spacing.

## Signature visual: meals as people waiting

Each site is a small plate on the map. The plate fills as meals are allocated, and the empty part is who still waits. Ten tiny figures stand for ten requests in close-up. The same plate appears on the map, in lists, in the comparison and in results, so the meaning is learned once.

The map is drawn from the Toronto shapes in the app's own style: soft land, lake, shading by low-income share as an optional layer. No map tiles and no outside requests. A quiet note marks the sites as simulated, or the drive times as estimates on a food bank's own day. Vans move along their routes and wait in one depot yard. Old routes turn dashed and fade when the plan changes.

## Screens

| Route | First thing you see | Main action |
| --- | --- | --- |
| `/` Today | How many of today's people still wait, counting down as vans fill plates on the map. Disruption buttons are picture cards beside a one-sentence report with examples to tap. After a setback: before, plan unchanged and replanned, with meals thrown away. When no plan passes review: **No plan to approve** and what to do next. Once the day is over: how many got a meal and how many went without. | **Simulate a setback**, then **Replan delivery**, then **Compare the rules** |
| `/compare` | One sentence on today's result, then three cards led by the number waiting. Sites that differ most are A, B and C on every map and list. Phones start with a three-line summary. A note links to the 200-day averages because one day can hinge on the route search. | **Use this rule** |
| `/review` | Four illustrated workstations pass a map document. Each reports its own figures, such as bids and stop trades. The first draft receives a budget stamp and goes back to Planning when needed. Two maps show the trade-off in cost, waiting and waste. A plan already on the road sits in its own box with its own rule, limit and figures, so a returned draft never looks approved. | Two equal buttons with their consequences: **Approve the revised plan** or **Raise the limit** |
| `/drive/:van` | Next stop, arrival time, one box per ten meals and a route map that fills plates after confirmation. A drop that can no longer be confirmed keeps the button, disabled, with the reason under it. | **Delivered** |
| `/results` | One question at a time: Who does each rule reach? How many people still wait? How much food is thrown away? What does a meal cost? Is a fifth van worth it, and on how many days did it bring more, the same or fewer meals? How close is it to the best possible plan? Gains and shortfalls get the same size. | Open the data |
| `/setup` Your day | A map to tap. Each tap puts down an empty plate and asks for the number of meals. Beside it: sites, vans as picture cards with the time a stop takes, and food as boxes. Below: need, meals and van space as three bars, with whatever is missing or impossible. | **Plan this day** |

Setup is reached from **Use your own sites** on Today and from the **Your data** badge, not from the navigation. It is visited once a day at most.

On an own day, Today leads with **Review today's plan**, and reports ask when it happened and which van or site. Drive also offers the route as a message to copy or a black-and-white sheet to print.

Navigation: Today, Compare, Review, Drive, Results. Bottom bar on phones, slim side rail on wide screens. On phones the map stays on top with a draggable sheet that also has buttons.

## Words

- "38 people still waiting at Thistletown", not "demand shortfall 38".
- Rules are **Equal shares**, **Low-income areas first** and **Weighted shares** (平均分配, 低收入社區優先, 加權分配). Say on screen that low-income need is simulated from census rates times 1.65.
- On a food bank's own day, never say simulated or fictional about its data. Drive times and costs stay labelled as estimates.
- When a 95% interval includes zero, say there is no clear difference.
- One heading and at most one supporting line above the fold. Explanations open on demand.
- Say why in one line: "Van 3 would arrive after the meals expire."

## Motion

Vans move while the day plays, with pause and speed control. Vans start in separate parking slots. A plate fills in 250 ms as a van arrives in the preview, or when a driver confirms delivery on their own route. Replanning draws the new route over the old one in 300 ms. The headline, site list and clock follow the vans. Screen readers hear the final number once. With reduced motion, show the end state, even when the setting changes partway through a run.

## Accessibility

Every map item is also in a list with the same actions. Skip link, visible focus ring, focus moved to the heading on route change, live region for plan results only, 44 px targets. State is never shown by colour alone: a dashed ring marks a site with more people waiting, a diamond one with fewer.
