# Deployment

Not deployed yet. The plan is a Vercel project named `foodequity-swarm` with root directory `web`, install `pnpm install --frozen-lockfile`, build `pnpm build` and output `dist`. The main flow needs no environment variables.

| Variable | Needed | Purpose |
| --- | --- | --- |
| `LLM_API_KEY` | No | Turns on the optional model function in `web/api`. Server only. |
| `LLM_MODEL` | With a key | Model name |
| `LLM_BASE_URL` | No | Another OpenAI-compatible endpoint |

Adding a key creates costs for anyone who opens the public site. Set a spending limit with the provider first.

To roll back, promote the previous deployment in Vercel. There is no stored data to migrate.
