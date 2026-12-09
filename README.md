# Datacenterwatch

A static US data-center map and sortable project table, a sourced county/state moratorium action table, near-me distances, and an append-only weekly changes feed. Published with GitHub Pages at https://alfred-pennyworth-ai.github.io/datacenterwatch/ . HTML, CSS, vanilla ES modules and Node ESM; no build framework, npm dependencies, paid data or API keys.

## Sources and licences

- **Epoch AI**, 'AI data centers'. Published online at epoch.ai. Retrieved from 'https://epoch.ai/data/ai-data-centers' [online resource], licence https://creativecommons.org/licenses/by/4.0/ . Actual retrieval dates appear in generated JSON and on the site. Power, H100 equivalents and capital costs are **Epoch estimates**. CSV: https://epoch.ai/data/data_centers/data_centers.csv ; timelines: https://epoch.ai/data/data_centers/data_centers.zip . US rows only; confidence tags retained separately. Latest non-future timeline note supplies status; map category is inferred from operational buildings/power and construction wording.
- **© OpenStreetMap contributors**, https://www.openstreetmap.org/copyright , ODbL https://opendatacommons.org/licenses/odbl/1-0/ . Overpass query selects US `telecom=data_center` nodes, ways and relations; ways/relations use center coordinates. OSM coverage varies and overlaps Epoch. Visible OSM standard tiles follow https://operations.osmfoundation.org/policies/tiles/ ; no prefetch or bulk tile download.
- **Data Center Census**, https://datacentercensus.com/moratoriums , CC BY 4.0. The 95 supplied county/state seed actions are hand-curated in `data/moratoriums.json`, with short rewritten summaries and original links. City/town/township actions are excluded; use the original tracker for those. Stable IDs must be preserved when editing. Relative source links refer to datacentercensus.com, never this site's base path.
- **US Census Geocoder**, https://geocoding.geo.census.gov/ , first choice for Epoch address matching, including county and FIPS when returned.
- **Nominatim**, https://nominatim.org/ , OpenStreetMap data under ODbL. Fallback geocoder and browser near-me lookup, following https://operations.osmfoundation.org/policies/nominatim/ . Maximum one request per second, explicit bot User-Agent for scripts, no autocomplete. Browser requests carry normal browser identification/referrer.

## Run locally

Use Node **22+** (no install step):

```sh
node scripts/refresh.mjs
node --test tests/*.test.mjs
python3 -m http.server 8000
```

Visit http://localhost:8000/ . `refresh` performs real network requests and can take several minutes. Individual commands are `node scripts/fetch-epoch.mjs`, `node scripts/fetch-osm.mjs`, `node scripts/geocode.mjs`, `node scripts/check-sources.mjs`, and `node scripts/build.mjs`. Build is offline and copies only public files to `_site/`. To reuse generated files without refreshing existing sources: `GITHUB_EVENT_NAME=push node scripts/refresh.mjs`.

To check the Pages base path, create a temporary directory containing a `datacenterwatch` symlink to this checkout and serve that parent directory. All local assets, page links and data fetches are relative; external attribution/CDN/service URLs are absolute. Browser geolocation requires localhost or HTTPS.

## Refresh, storage and configuration

One workflow, `.github/workflows/deploy.yml`, runs Mondays at **07:40 UTC**, on main pushes, and manually. Scheduled/manual runs refresh sources. Pushes fetch only missing source datasets and reuse existing snapshots. Overpass has a generous timeout and one retry. Requests use a descriptive User-Agent, retry/backoff for rate limits/server errors, respect Retry-After, and retain previous successful source files on failure. If no successful file exists, the site reports unavailable; it never substitutes placeholder records or zero estimates.

Tune endpoints, User-Agent, timeouts and failed-geocode retry age in `data/config.json`. Epoch addresses are geocoded once, Census first then Nominatim, with delays. The committed compact `data/geocode-cache.json` declares its array fields in `fields`; `locations` maps original addresses to values. It stores method, precision, county and FIPS, rounds coordinates to five decimals, and remembers failed attempts for 30 days. Use the shared `decodeCache`/`encodeCache` helpers to inspect or update it. No inferred coordinates are assigned to failed matches.

Curated actions, configuration and the small geocode cache are committed normally. `epoch.json`, `osm.json`, `changes.json`, `changes.xml`, `source-checks.json`, `moratorium-status.json` and `state.json` are generated and ignored for the initial review. Every workflow run rebuilds derived files and force-adds persistent generated state, including change history, back to the branch only after tests pass, before deploying. Refresh or test failures restore committed data and deploy a fresh build of the last good snapshots; failed attempt status is included in that deployment without persisting failed datasets. Do not delete history or snapshots: the first successful snapshot for each source creates a baseline only. Later runs append new batches at the front, keeping old batches intact. Missing sources never become empty snapshots. Diffs cover Epoch additions/removals and power/H100e/timeline-note changes; OSM additions/removals/renames; and newly curated moratorium rows.

Source checks use HEAD, then GET if needed, at most one request per second and a 15-second request timeout. They retain a last result per unique absolute URL. Rows with any failed source display a dated warning; HTTP failure is not grounds to delete a row. HTTP success does not validate its content.

Statuses are computed into `moratorium-status.json`: precise start/duration or exact end dates support inferred in-force/expired labels; month-only dates, qualified durations, reported dates and proposals remain unknown where not computable. Later actions supersede earlier pauses in the same jurisdiction. Lifted/court-set-aside actions are expired; rejections remain rejected. Early termination conditions are not automatically monitored. The table is a history of actions, not legal advice or an exhaustive current inventory.

Near-me results use straight-line haversine distances, both miles and km. Address lookup makes one debounced Nominatim request per submit; geolocation makes one reverse lookup for state/county. Browser lookup results are cached in memory for the page session. Direct `lat,lon` entry works without a geocoder or geolocation permission. State filters for OSM use explicit `addr:state` tags, so untagged facilities are omitted under a state filter; near-me distances search all mapped records regardless of state tags. Epoch unmapped rows stay in the table. Dataset counts cannot be added because sources overlap.

## Validation

`node --test tests/*.test.mjs` covers multiline/quoted CSV, confidence tags, status/date uncertainty and supersession, diffs, haversine, cache round-trips, relative Pages paths and source links on every curated action. Smoke-test index, assets and available data with a local static server; test mobile width, sorting, filters, URL state and near-me error states in a browser. RSS is `data/changes.xml`; human-readable history is `changes.html`.

## Analytics and site URL

We use PostHog for anonymous usage analytics. Every HTML page includes `assets/analytics.js`, using the [official PostHog loader](https://posthog.com/docs/libraries/js). The public client project key is intentionally committed; blocked analytics does not affect application code.

## Deployments

The source repository deploys the preview at https://alfred-pennyworth-ai.github.io/datacenterwatch/. Preview pages have `noindex`, canonical links to production, and a Feedback button that opens a GitHub issue draft in this repository. Production is https://alfred-pennyworth-ai.github.io/datacenterwatch-prod/ and has self-canonical pages with no feedback assets. Both environments keep 404 pages unindexed.

The existing weekly refresh, main pushes and manual runs build both outputs after validation and data persistence. The preview uses `_site/`; the `prod-site` artifact is published into `site/` in `alfred-pennyworth-ai/datacenterwatch-prod`, preserving that repository's README. Its Pages workflow comes from `deploy/prod-pages.yml`. Configure the source repository secret `PROD_DEPLOY_KEY` with a write-enabled deploy key for the production repository. Production publishing waits for preview deployment and never force-pushes.

Actions variables `SITE_URL` and `PROD_SITE_URL` override the preview and production URLs respectively. Locally, `DEPLOY_ENV=preview|prod` defaults to preview; `FEEDBACK=1|0` defaults on for preview and off for production. `SITE_URL` controls metadata and RSS URLs, and `PROD_URL` controls preview canonical links (defaults to the production Pages URL). URLs must use HTTP(S), without credentials, query or fragment; trailing slashes are normalized. Analytics records the site and deployment environment. `GITHUB_SHA`, when set, supplies the short build commit shown in feedback context.

```sh
DEPLOY_ENV=preview FEEDBACK=1 SITE_URL=https://alfred-pennyworth-ai.github.io/datacenterwatch/ node scripts/build.mjs _site
DEPLOY_ENV=prod FEEDBACK=0 SITE_URL=https://alfred-pennyworth-ai.github.io/datacenterwatch-prod/ node scripts/build.mjs _prod
```

Navigation, assets and data URLs stay relative. For a production custom domain, set `PROD_SITE_URL` to its full HTTPS URL with trailing slash and configure that domain in production Pages settings. The build writes CNAME only for production on a custom host; preview never copies a source CNAME. Serve the output directory to inspect resolved metadata and nested 404 behavior. Builds retain the existing history and RSS generation in `data/`; preview feeds use the preview URL.
