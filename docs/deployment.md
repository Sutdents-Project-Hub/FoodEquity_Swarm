# Deployment

Not deployed yet. The plan is a Vercel project named `foodequity-swarm` with root directory `web`, install `pnpm install --frozen-lockfile`, build `pnpm build` and output `dist`. The build also writes `licenses.txt` with the licences of the bundled packages and font, and copies the project's `LICENSE` to `LICENSE.txt`. The footer links to both. That file sits one level above `web`, so keep the Vercel option that includes files outside the root directory in the build. The main flow needs no environment variables.

## Optional report reader

| Server variable | Needed | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | Optional | Enables report extraction through the OpenAI Responses API |
| `OPENAI_MODEL` | Optional | Overrides `gpt-6-luna` |

Leave the key unset to use the built-in rules. Add the key in the server environment only. For a local test use `web/.env.local`. Keep both variables out of browser configuration and generated assets. `GET /api/intake` advertises capability without returning credentials. `POST /api/intake` accepts same-origin JSON and uses a 12-second upstream timeout. The Vercel function allows 15 seconds so a timeout can return a response. The built-in reader takes over on timeout or provider failure.

Only the report and known van IDs, site IDs and site names go to OpenAI. The request uses `store: false`. OpenAI abuse-monitoring logs may still be retained for up to 30 days. The interface tells people when OpenAI is enabled and asks them to omit personal data. On a food bank's own day the reader is off until someone ticks a box that says the message and the site names will be sent. The server accepts at most 158 sites with names of up to 180 characters and 12 vans, and the model is told to treat names as data.

The function rejects cross-origin requests and enforces a per-instance limit of eight valid requests per minute. Configure a project-level hard spending limit before public deployment in OpenAI Project settings → Limits → Edit spend limit → Enforce a hard limit. The function's limits do not impose a project-wide cost ceiling.

The browser flow has been exercised with a fake upstream. Run `pnpm model:check` from `web` when the server key is configured to measure three fixed examples. Live model quality and hosted Vercel behavior are unverified. Estimated cost uses input and output tokens from the response, including reasoning in output. For the default model under the documented rates, USD = (input tokens × 0.10 + output tokens × 0.50) ÷ 1,000,000. It excludes discounts and uses no estimate for an unpriced override.

## Before sharing the link

`og:image` in `web/index.html` is the relative path `/social-card.png`. Social networks need an absolute address, so change it to `https://<deployed-host>/social-card.png` and add `og:url` once the host is known.

## Rollback

To roll back, promote the previous Vercel deployment. The browser stores the demo day and a food bank's own day locally. Nothing about them is on the server, so a rollback cannot lose them, and nobody can recover them from there either.
