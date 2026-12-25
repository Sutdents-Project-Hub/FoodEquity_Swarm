# Deployment

Not deployed yet. The plan is a Vercel project named `foodequity-swarm` with root directory `web`, install `pnpm install --frozen-lockfile`, build `pnpm build` and output `dist`. The build also writes `licenses.txt` with the licences of the bundled packages and font, and copies the project's `LICENSE` to `LICENSE.txt`. The footer links to both. That file sits one level above `web`, so keep the Vercel option that includes files outside the root directory in the build. The main flow needs no environment variables.

## Optional report reader

| Server variable | Needed | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | Optional | Enables report extraction through the OpenAI Responses API |
| `OPENAI_MODEL` | Optional | Overrides `gpt-6-luna` |

Leave the key unset to use the built-in rules. Add the key in the server environment only. For a local test use `web/.env.local`. Keep both variables out of browser configuration and generated assets. `GET /api/intake` advertises capability without returning credentials. `POST /api/intake` accepts same-origin JSON and uses a 12-second upstream timeout. The Vercel function allows 15 seconds so a timeout can return a response. The built-in reader takes over on timeout or provider failure.

Only reports the built-in rules leave open are sent. OpenAI gets the message as it was typed, and sometimes the kinds of change it can mean, such as late or broken down. The list of sites and vans stays in the browser, so a site name is sent only when somebody typed it. The request uses `store: false`. OpenAI abuse-monitoring logs may still be retained for up to 30 days. The interface tells people when OpenAI is enabled and asks them to omit personal data. On a food bank's own day the reader is off until someone ticks a box, and the page then says that the message is sent. The server accepts one message of up to 500 characters and nothing else, and the model is told to treat it as data.

The function rejects cross-origin requests and enforces a per-instance limit of 20 model calls per minute. Configure a project-level hard spending limit before public deployment in OpenAI Project settings → Limits → Edit spend limit → Enforce a hard limit. The function's limits do not impose a project-wide cost ceiling.

`pnpm model:check` from `web` calls the real model, 50 times for about US$0.003 at list price. It prints where the right change was offered, wrong suggestions, time, tokens and cost, and fails if a wrong change was ready to apply. `--record` saves the result with every answer. On 2026-12-25 it passed with `gpt-6-luna`. On the held-out sentences half of the answers came within 0.8 seconds and the slowest took 2.1. [Results](evaluation.md#with-the-optional-model). One answer costs about US$0.0001. The browser tests use a fake upstream. Hosted Vercel behavior is unverified. For the default model, USD = (input tokens × 0.10 + output tokens × 0.50) ÷ 1,000,000, with reasoning counted as output. The estimate excludes discounts, and there is none for a model without a recorded price.

## Before sharing the link

`og:image` in `web/index.html` is the relative path `/social-card.png`. Social networks need an absolute address, so change it to `https://<deployed-host>/social-card.png` and add `og:url` once the host is known.

## Rollback

To roll back, promote the previous Vercel deployment. The browser stores the demo day and a food bank's own day locally. Nothing about them is on the server, so a rollback cannot lose them, and nobody can recover them from there either.
