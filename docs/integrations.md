# Services, data and credits

## Optional services

| Service | When it is used | What is sent | If it is missing |
| --- | --- | --- | --- |
| Language model through `web/api/intake.ts` | A key is set on the server and the built-in rules leave a message open | One message of up to 500 characters as it was typed, and sometimes the kinds of change it can mean. No list of sites or vans. On a food bank's own day, only after a person ticks the box. | Rule-based reader |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) (MIT) | A developer runs `pnpm hermes:sync` | A saved run, to a local installation only | The in-app board works alone |

Keys stay on the server. The app never sends anything without saying so on the page. Record the model name, date and settings whenever a model result is shown to judges.

## Credits to keep

- City of Toronto Neighbourhoods and Neighbourhood Profiles, 158 model, 2021 census: contains information licensed under the [Open Government Licence – Toronto](https://www.toronto.ca/city-government/data-research-maps/open-data/open-data-licence/)
- React, Vite, Vite React plugin, Zod, ESLint, TypeScript ESLint, Vitest, tsx and DefinitelyTyped type definitions (MIT)
- Lucide icons (ISC, with parts from Feather, MIT); Lato via Fontsource (SIL OFL 1.1), served locally
- Every build writes the full licence texts of the bundled packages and font to `licenses.txt`, and this project's own MIT licence to `LICENSE.txt`. The footer links to both.
- Playwright and TypeScript (Apache-2.0), Axe Playwright integration and Mapshaper (MPL-2.0), used in development
- The SVG plates, vans, crates, scenario cards, favicon, and UI screenshots are project artwork. The map uses the credited Toronto boundaries and profile data.

Add every new dependency, font, image and data source here with its licence before it is merged.
