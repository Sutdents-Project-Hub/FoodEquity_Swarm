# Project overview

**FoodEquity Swarm helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting.**

## Problem

A van runs late. A coordinator must find out which sites still need food, who can carry it and whether it arrives before it has to be thrown away. Every quick fix also decides who goes without, and nobody sees that choice. [market.md](market.md) has the numbers and sources.

## People

| Who | What they need |
| --- | --- |
| Food bank coordinator | One plan they can trust in minutes, and a clear view of who misses out |
| Driver | The next stop and what changed, on a phone |
| Site host | Say how many people came, see when food arrives |

People who receive food are never recorded. Agents work only with totals per site.

## What the product does

1. **See the day.** A map of Toronto with vans, sites and meals.
2. **Something goes wrong.** Pick a disruption, or type a message such as "Van 2 broke down, 40 minutes".
3. **Compare who waits.** The same meals under three rules: equal shares, low-income areas first, weighted shares. Three small maps show the unmet requests of each, with the same three sites lettered on every map.
4. **Approve.** The coordinator chooses the rule and approves the dispatch. Agents never dispatch by themselves.
5. **Deliver.** The coordinator copies or prints a route for each van. Drivers confirm drops on a phone view. Unmet requests stay open for the next run and count in its priorities.

The demo day is simulated. Under **Use your own sites**, a food bank enters its own sites, vans and food and gets the same five steps for a real day.

## The idea that sets it apart

Many route tools let you set priorities, but the choice sits in the settings. FoodEquity Swarm shows what each choice does, side by side, before anyone approves. It uses the same meals, vans and day, and says how many people wait, how many meals are thrown away and what the plan costs.

## Scope

| Must work for the submission | Only if time remains | Out of scope |
| --- | --- | --- |
| Live map, five disruptions, three rules, three routing methods, review loop, approval, driver view, carried-over requests, a food bank's own sites, vans and food with spreadsheet import, route sheets for drivers, experiment with backup van question, English and Traditional Chinese | Language model reading of messages, Hermes board sync, road distances from OpenStreetMap | Sending routes to drivers automatically, live vehicle tracking, sharing a day between devices, personal data, accounts, food safety certification, food temperature |

## Acceptance

- A first-time visitor breaks a van and sees who would still be waiting within 60 seconds, without reading a paragraph.
- A dispatcher puts in three sites, two vans and today's food and has an approved route to hand over within five minutes.
- Changing the rule, the disruption or a site's request changes the plan by calculation. No scripted results.
- No plan shown as reviewed breaks a hard limit: meals, van capacity, use-by time, driver hours, site opening hours. Property tests check this.
- Meals are conserved. Delivered, late, discarded and undelivered add up to stock.
- The app passes axe with no violations at 390, 768 and 1440 px, in both languages, and works by keyboard. The map has a list equivalent.
- `lint`, `typecheck`, `test` and `build` pass. Playwright covers the main flow.

Use-by times are simulated. The app does not track temperature, and cold food must stay at 4°C or below.
