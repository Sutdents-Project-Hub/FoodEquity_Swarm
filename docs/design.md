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

Vans use four distinct colours that also work for colour-blind viewers, plus a number on the vehicle. Check every pair for 4.5:1, or 3:1 for graphics.

Type: Lato (SIL OFL), as in the slides. Chinese uses the system font. Tabular figures for counts and times. Body 16 px or larger. Lucide icons, no emoji. Radius 16, 8 px spacing.

## Signature visual: meals as people waiting

Each site is a small plate on the map. The plate fills as meals are allocated, and the empty part is who still waits. Ten tiny figures stand for ten requests in close-up. The same plate appears on the map, in lists, in the comparison and in results, so the meaning is learned once.

The map is drawn from the Toronto shapes in the app's own style: soft land, lake, shading by low-income share as an optional layer. No map tiles and no outside requests. Vans move along their routes. Old routes turn dashed when the plan changes.

## Screens

| Route | First thing you see | Main action |
| --- | --- | --- |
| `/` Today | Full map with moving vans and filling plates. One status line shows the projected wait count. Disruption buttons are picture cards. | **Simulate a setback** |
| `/compare` | Three maps with the same meals. A row of plates under each shows who waits. The differences are highlighted. | **Use this rule** |
| `/review` | Four illustrated workstations pass a map document. The first draft receives a budget stamp and goes back to Planning when needed. The summary follows each event. Two maps show the cost and wait trade-off when a plan changes. | **Approve revised dispatch** or raise the demo budget |
| `/drive/:van` | Next stop, crates, arrival time and a route map that fills plates after confirmation | **Delivered** |
| `/results` | One question at a time: Does replanning reach more people? What does it cost? Is one more van worth it? | Open the data |

Navigation: Today, Compare, Review, Drive, Results. Bottom bar on phones, slim side rail on wide screens. On phones the map stays on top with a draggable sheet that also has buttons.

## Words

- "38 people still waiting at Thistletown", not "demand shortfall 38".
- One heading and at most one supporting line above the fold. Explanations open on demand.
- Say why in one line: "Van 3 would arrive after the meals expire."

## Motion

Vans move while the day plays, with pause and speed control. Vans start in separate parking slots. A plate fills in 250 ms as a van arrives in the preview, or when a driver confirms delivery on their own route. Replanning draws the new route over the old one in 300 ms. With reduced motion, show the end state.

## Accessibility

Every map item is also in a list with the same actions. Skip link, visible focus ring, focus moved to the heading on route change, live region for plan results only, 44 px targets. State is never shown by colour alone.
