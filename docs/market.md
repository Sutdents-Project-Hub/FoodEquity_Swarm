# Why this matters

Checked on 24 December 2026.

| Finding | Source | Limit |
| --- | --- | --- |
| In October 2026, thieves put seven Second Harvest trucks out of service in one weekend. The charity delivers food to more than 300 non-profits across Toronto. | [Global News, 11 October 2026](https://globalnews.ca/news/12099225/second-harvest-truck-vandalism/) | A real event. Everything in our app is simulated and does not model that fleet. |
| Toronto's food banks recorded 4.06 million visits in the year to March 2026, up 333% since 2019 | [Daily Bread and North York Harvest, Who's Hungry 2026](https://www.dailybread.ca/wp-content/uploads/2026/11/WhosHungry_Report_2026_Digital-Final.pdf) | Visits and not people |
| One in eight Toronto children now lives in a household that relies on a food bank, up from one in 15 in 2022 | [Daily Bread, Who's Hungry report](https://www.dailybread.ca/research-and-advocacy/research/whos-hungry-report/) | Toronto only |
| Food banks in Canada recorded 2.35 million visits in March 2026, up 8.7% from March 2025 | [Food Banks Canada, HungerCount 2026](https://foodbankscanada.ca/hunger-in-canada/hungercount/) | One month, visits and not people |
| Food Banks Canada already uses population and poverty data to share food between regions. We bring that question down to one delivery day. | [Food Banks Canada](https://foodbankscanada.ca/near-or-far-the-national-food-sharing-system-gets-nourishment-to-where-its-needed/) | We found no published formula for how Toronto food banks share food between their members |
| Research on food bank allocation defines equity mostly by county or area. One study notes that demographic equity has had little attention. | [Zoha, Hasnain and Ivy, North Carolina State University](https://par.nsf.gov/servlets/purl/10359074) | One Los Angeles County case. It compares racial and ethnic groups, not income. |

## Existing approaches

| Approach | What it already does | What we add |
| --- | --- | --- |
| Route software, such as [Wise Systems](https://www.wisesystems.com/resources/foodbanks/) and [Routific](https://www.routific.com/blog/regina-food-bank-delivery-operations) | Plans routes for food banks. Wise Systems also moves stops when a driver calls out. | Compares sharing rules before the plan is approved |
| Food rescue platforms, such as [Food Rescue Hero](https://foodrescuehero.org/) and the [Second Harvest app](https://www.secondharvest.ca/get-involved/get-food) | Connect donors with volunteers or non-profits. Some report on fair distribution. | Shows who still waits today, stop by stop |
| Research, such as [NC State's 2026 routing app](https://news.ncsu.edu/2026/04/new-tool-helps-food-banks/) and [WeBuildAI with 412 Food Rescue](https://www.cs.cmu.edu/~cpsomas/WeBuildAI.pdf) | Replans during the day, or lets a community vote on who should receive food | Puts both questions on one screen: the new routes and who goes without |

We did not invent food bank routing or fair allocation. We have not found a public tool that shows the same disrupted day under several sharing rules, side by side, before a person approves it. Our search was short, so tell us if one exists.
