# Why this matters

Checked on 24 December 2026. The demo and every result here run on simulated sites, vans and requests. A food bank can enter its own, but none has yet. The app does not model any organization named here.

## When the trucks stop

| Finding | Source | Limit |
| --- | --- | --- |
| In January 2026, vandalism took out four Second Harvest trucks in Toronto, almost a quarter of the fleet. About 20,000 pounds of food did not reach 27 or 29 charities. Staff rerouted other trucks but could not make up the loss. | [CP24](https://www.cp24.com/local/toronto/2026/01/07/4-trucks-belonging-to-toronto-food-charity-vandalized-on-new-years-day-police-investigating/) and [CBC](https://www.cbc.ca/news/canada/toronto/second-harvest-four-trucks-vandalized-9.7037182), 7 January 2026 | CP24 reports 27 charities and CBC 29. Rented trucks filled in afterwards. |
| In October 2026, thieves put seven of its trucks out of service. Staff drew new routes and reached most charities, but could not pick up food. | [Global News](https://globalnews.ca/news/12099225/second-harvest-truck-vandalism/), 11 October, and [CP24](https://www.cp24.com/local/toronto/2026/10/14/toronto-based-charity-that-had-7-trucks-vandalized-over-thanksgiving-weekend-receives-60k-donation-as-police-investigation-continues/), 14 October 2026 | Our app does not model pickups |
| Of 18 Toronto Meals on Wheels programs, 28% had cut deliveries because drivers were short, and 67% had used staff to deliver | [Volunteer Toronto, 2023](https://cdn.ymaws.com/www.volunteertoronto.ca/resource/resmgr/news_items/2024/2023_MoW_Report.pdf) | Small survey from 2022 to 2023. Home meals, not food bank deliveries. |

## Who goes without

| Finding | Source | Limit |
| --- | --- | --- |
| In 2025, 52% of Canadian food banks gave out less food than usual and 23% ran out before meeting demand | [HungerCount 2025](https://content.foodbankscanada.ca/wordpress/2025/10/FBC_HungerCount_EN_2025.pdf) | Survey of 373 food banks. Routing cannot fix a lack of food. |
| Toronto's food banks recorded 4.06 million visits in the year to March 2026, up 333% since 2019 | [Who's Hungry 2026](https://www.dailybread.ca/wp-content/uploads/2026/11/WhosHungry_Report_2026_Digital-Final.pdf) | Visits and not people |
| One in eight Toronto children lives in a household that relies on a food bank, up from one in 15 in 2022 | [Daily Bread](https://www.dailybread.ca/research-and-advocacy/research/whos-hungry-report/) | Toronto only |
| Food banks in Canada recorded 2.35 million visits in March 2026, up 8.7% from March 2025 | [HungerCount 2026](https://foodbankscanada.ca/hunger-in-canada/hungercount/) | One month, visits and not people |
| Food Banks Canada uses population and poverty data to share food between regions | [Food Banks Canada](https://foodbankscanada.ca/near-or-far-the-national-food-sharing-system-gets-nourishment-to-where-its-needed/) | Regions, not one delivery day |
| Feed Ontario built a tool that shares food by people served, capacity, need and past allocations | [Feed Ontario, 2022](https://feedontario.ca/story/30-years-of-impact-feeding-communities/) | It shares food between food banks. We found no published weights. |
| A North Carolina food bank said equity came first. A model fitted to its 2017 shipments suggested cost came first. | [Hasnain, Sengul Orgut and Ivy, 2021](https://par.nsf.gov/servlets/purl/10309850) | One food bank and about two months of data. One of the three results was close to a tie. |
| Research on food bank allocation defines equity mostly by county or area. Demographic equity has had little attention. | [Zoha, Hasnain and Ivy](https://par.nsf.gov/servlets/purl/10359074) | One Los Angeles County case. It compares racial and ethnic groups, not income. |

## Existing approaches

| Approach | What it already does | What we add |
| --- | --- | --- |
| A dispatcher with a phone, as [studied at 412 Food Rescue](https://par.nsf.gov/servlets/purl/10215658) | Chooses recipients by experience and calls drivers directly | Shows who waits under each choice |
| [Wise Systems](https://www.wisesystems.com/resources/foodbanks/) | Moves stops between drivers live, and already serves food banks. Price on request. | Compares sharing rules before approval |
| [Routific](https://www.routific.com/pricing), [OptimoRoute](https://optimoroute.com/pricing/) and [Onfleet](https://onfleet.com/pricing) | Plan, change and track routes | The same |
| [Food Rescue Hero](https://foodrescuehero.org/), [MealConnect](https://feedingamerica.org/about-us/press-room/mealconnect-5-billion-pounds-rescued) and the [Second Harvest app](https://www.secondharvest.ca/get-involved/get-food) | Connect donors with volunteers or non-profits. Some report on fair distribution. | Stop-by-stop view of who still waits today |
| [NC State's SoFreh](https://www.wunc.org/term/news/2026-05-04/nc-state-researchers-create-a-tool-that-helps-nonprofits-deliver-food-more-efficiently) | Plans volunteer deliveries and changes routes. A Durham group serving about 200 families uses it. | Rule comparison. Unlike SoFreh, our app has no real users yet. |
| [WeBuildAI](https://www.cs.cmu.edu/~cpsomas/WeBuildAI.pdf) | Learns from a community's votes who should receive a donation | Shows the outcome of each rule, without a vote |
| [FairLoad](https://github.com/huzaifaguru/fairload), DataNova hackathon, November 2026 | Closest to ours. Tests a truck breakdown, sets a fairness target and shows which areas give up most, over eight weeks. | One delivery day, routes for each van, three rules side by side, and approval |
| [RescueRoute](https://github.com/TanujaGare/rescueroute) and [Perishable Rescue](https://github.com/Mossab28/perishable-rescue), 2026 hackathons | Agents plan food rescue. RescueRoute asks a person to approve each dispatch. Perishable Rescue compares its plan with a manual one. | Rule comparison on the same day |

## Who would use it

| Question | Answer |
| --- | --- |
| First user | The dispatcher at a food bank with a small fleet. [Regina Food Bank](https://www.routific.com/blog/regina-food-bank-delivery-operations) runs seven vehicles and about 130 deliveries a day. One [US job description](https://feedoc.org/wp-content/uploads/2026/05/Routing-Dispatch-Coordinator-2026.pdf) lists "redistributing stops among available drivers" as a duty. |
| Who decides | We expect the head of transport or operations. We have not interviewed one. |
| What they must supply | Sites, opening hours, van sizes and daily requests. They can tap them in on a map or paste them from a spreadsheet. There is no live link to other systems yet. |
| Route software for 24 stops, 22 days a month | 528 orders. [Routific](https://www.routific.com/pricing) lists $150 a month for up to 1,000. [Onfleet](https://onfleet.com/pricing) starts at $619. Neither page states the currency. |

## What counts against us

- Cost may matter more to a real food bank than any sharing rule. None of our rules puts cost first.
- Researchers at [412 Food Rescue](https://par.nsf.gov/servlets/purl/10215658) judged that automating its matching would not help without wider changes to how it works.
- Our stops take four minutes. We found no published figure, and real unloading is probably slower.
- In our own tests, one central solver delivers more meals on average than vans that bid for stops. See [evaluation.md](evaluation.md).

We did not invent food bank routing, fair allocation or breakdown testing. In a short search we did not find a public tool that puts several sharing rules side by side for one disrupted day, with a route for each van, before a person approves the plan. Tell us if one exists.
