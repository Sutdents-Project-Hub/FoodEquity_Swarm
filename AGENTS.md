# Working on FoodEquity Swarm

FoodEquity Swarm helps a food bank decide who gets meals first when a delivery goes wrong, and shows who would still be waiting under each sharing rule.

These notes are for anyone changing this repository, person or coding agent.

## Read first

`README.md`, then [project overview](docs/project-overview.md), [architecture](docs/architecture.md), [design](docs/design.md) and [evaluation](docs/evaluation.md). [Competition notes](docs/competition.md) hold the judging criteria and the demo path. If two of them disagree, ask before changing code.

## Facts to keep true

- `web/` is a static Vite, React and TypeScript app. `web/api/intake.ts` is an optional server function that asks an OpenAI model about reports the built-in rules leave open. Its answer leads to a question, never to a change that is ready to apply.
- `web/src/engine` plans, reviews and forecasts. It runs in a Web Worker and never depends on the interface.
- `web/bench/results` holds recorded experiments. Results and the documents quote those files. Never type a number by hand.
- Neighbourhood shapes, population and low-income share are real Toronto data. The demo's sites, requests, vans and costs are simulated and labelled. A food bank's own data stays in its browser, and its drive times and costs are labelled as estimates.

## Product rules

- Pictures first, then pictures with words, then words.
- Every number and every agent message on screen comes from a real calculation or a recorded run.
- The public demo works without an account or an API key. A model is optional, and code checks everything it returns.
- English is the default. Traditional Chinese is a complete option in the interface, so change both together.
- Keep axe at zero violations at 390, 768 and 1440 pixels in both languages. Every flow works by keyboard and with reduced motion.
- The food bank chooses the sharing rule. Never present one rule as the right one.
- Show results where our method loses with the same weight as results where it wins.

## Working rules

- Use Node.js 24 (22.18 or later works) and pnpm. Commands live in `web/package.json`. Keep the lockfile in `web/`.
- Make the smallest change that finishes the task. Do not mix in unrelated refactoring, renaming or upgrades. Report other problems instead of fixing them on the side.
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` before you call something done, and `pnpm test:e2e` after interface changes. Say what you did not run.
- Update the documents a change affects in the same task. Write documents, code comments and Git messages in English. Label what is simulated, planned or not verified.
- Before you add a dataset, image, font, package or model, check its license and record it in [integrations](docs/integrations.md).

## Secrets and personal data

- Real keys live in `web/.env.local`, which Git ignores. `.env.example` holds names only. Never prefix a secret with `VITE_`.
- Tests never call a paid service. `pnpm model:check` does, and it needs a key.
- Do not commit personal data, contracts or private documents. If a secret may have leaked, stop and tell the maintainer so it can be replaced.

## Git

- Use Conventional Commits, one purpose per commit, and stage explicit paths.
- Check `git status`, the diff and the remote before you commit or push.
- Commit, push, open pull requests, release or deploy only when the maintainer has approved that action. Approval for one does not cover the others.
- Never rewrite published history.
