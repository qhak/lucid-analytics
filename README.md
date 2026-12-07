# Lucid Analytics

Lucid is a self-hosted web analytics dashboard for page views, custom events, and session replays. Your dashboard and analytics data live in your own Cloudflare account.

## Self-host on Cloudflare

You’ll need Git, Node.js 22.13 or later, and a Cloudflare account with [R2 enabled](https://developers.cloudflare.com/r2/get-started/). Cloudflare may ask you to set up R2 billing. Workers, D1, and R2 usage can incur charges beyond their included allowances.

Open a terminal and run:

```bash
git clone https://github.com/qhak/lucid-analytics.git
cd lucid-analytics
npm ci
npm run setup
```

`npm run setup` opens Cloudflare sign-in if needed and asks you to pick an account if you have several. It deploys a Worker, creates its D1 database and R2 bucket, and generates a dashboard password. If Cloudflare asks you to register a `workers.dev` subdomain, follow Wrangler’s prompt.

1. Save the dashboard password printed at the end of setup. Open the `workers.dev` URL and sign in with any username and that password.
2. Click **Add website** and enter your domain, such as `example.com`.
3. Copy the generated tracking snippet into your site’s `<head>`. The tracker collects page views and records session replays. Review [what gets recorded](#privacy-choices-and-trade-offs) before installing it on a live site.
4. Open the tracked site in your browser, then refresh the dashboard and check for the page view.

### Resume setup or reset your password

Keep `wrangler.self-host.json` in your clone. It records which Cloudflare account and resources belong to your instance and is ignored by Git. If setup stops partway through, fix the reported error and run `npm run setup` again in the same clone. A fresh clone sets up a separate instance.

To change a dashboard password, run:

```bash
npx wrangler secret put DASH_PASSWORD --config wrangler.self-host.json
```

If a site has no page views, confirm its domain is in the dashboard, its tracker URL uses your Worker’s hostname, and your site’s content security policy allows that hostname in `script-src` and `connect-src`.

If setup reports missing Cloudflare permissions, refresh your Wrangler login and rerun setup:

```bash
npx wrangler login --scopes account:read workers:write d1:write user:read workers_scripts:write
npm run setup
```

Lucid groups page paths outside its fixed allowlist under `/other`. To show specific routes in the dashboard, add their public paths to `ALLOWED_PAGE_PATHS` in `src/worker.js` and rerun setup. Only add paths that contain no personal or sensitive information.

## What it does

Lucid collects page views and custom events through a lightweight script, then shows the results in a password-protected dashboard. It runs on Cloudflare Workers with Cloudflare D1 as its database.

The dashboard includes:

- Daily page-view and product-action totals, with optional event-based revenue totals
- Independent breakdowns for referrer domain, channel, page, country, browser, operating system and device
- Daily and monthly charts, plus retained all-time totals
- A password-protected dashboard and configurable location exclusions
- Session replay: a list of recorded visitors; click one to watch the visit and jump to how the page looked after each click

The feature set grew from questions I wanted to answer about my own sites. The project is still single-tenant: one dashboard password protects the instance, and there is no signup, billing, or multi-customer account system.

## Privacy choices and trade-offs

**Session replay records individual visits.** The tracker uses rrweb to capture page structure, clicks, scrolls, and mouse movement under a random per-tab session ID, along with the visit's country, browser, OS, and device. Form input values are masked. A daily Cloudflare job deletes recordings older than 30 days. Explain session replay in your site’s privacy notice and review consent requirements before enabling the tracker. To gate collection on consent, have your consent manager load the snippet after consent is granted. Call `window.listvintStopLucid()` if the visitor withdraws consent.

To keep part of a page out of recordings, add `data-lucid-mask` (text replaced with asterisks) or `data-lucid-block` (element not recorded at all) to it.

The daily totals are separate. New analytics are stored as independent daily counters. The `daily_analytics` table does not receive visitor or session IDs, event-level timestamps, event properties, full referrer URLs, IP addresses or full user-agent strings. The worker uses the request IP and user-agent only transiently to apply configured location exclusions and classify broad country/browser/device categories. Dimensions are counted independently; the database does not keep a row linking an action to a particular page, location or device.

The `events` and `session_quality` tables retain historical visit-level records from before aggregate-only ingestion was introduced. The migration does not delete them. Per-visit, journey, event-feed and automation-detail endpoints are disabled; historical rows remain in D1 until the operator deletes them manually. Daily aggregates also have no automatic expiry.

Listvint turns aggregate analytics on by default and provides a browser-level off switch in its Privacy settings. This code structure does not by itself determine which privacy notice or legal basis applies to a deployment; review the data and rules applicable where the site operates.

## A few implementation decisions

- **Self-hosted collection:** the tracking endpoint, dashboard and database run in the owner's Cloudflare account.
- **Small tracker:** for the daily counters it sends only a safe page path, a fixed event name and (on page views) the referrer origin. The session recorder (~76KB) is loaded separately so the base script stays small. Custom properties and query strings are ignored.
- **Daily aggregation:** counters are stored by UTC date and a single independent dimension, without a person-level event sequence.
- **Listvint deployment retention:** new aggregate counts and older historical event/visit rows have no automatic expiry. The operator must clear them manually.
- **No billing system:** this began as a tool for my own use, so account plans, subscriptions and customer management are outside its scope.

## Tech stack

- JavaScript on Cloudflare Workers
- Cloudflare D1 (SQLite) for event and configuration storage
- Static HTML, CSS and JavaScript for the dashboard and tracking script
- Wrangler for local development and deployment

## Run the regression tests

Use Node.js 22.13 or later. The tests use Node's built-in `node:sqlite` module
and do not need a Cloudflare account or deployed database.

Run the checks from the repository root:

```bash
node scripts/test-aggregate-ingestion.mjs
node scripts/test-automation.mjs
node scripts/test-replays.mjs
```

The automation tests create temporary in-memory SQLite databases. The older
`test-event-validation.mjs` and `test-automation-api.mjs` scripts still contain
assertions from before aggregate-only ingestion and currently fail on `main`.

## Track custom events

After installing the tracking snippet, send an allowed action with `stats`:

```js
stats('/price_estimate_complete');
stats('/sign_in_failed');
```

Add your own fixed action paths to the allowlist in `src/worker.js`, then run `npm run setup` again from the same clone to deploy the change. Lucid stores the daily count for each action.

## Repository map

| Path | Purpose |
| --- | --- |
| `src/worker.js` | Aggregate event collection, authentication and dashboard APIs |
| `src/replays.js` | Session replay upload, listing, playback and 30-day cleanup |
| `public/tracker.js` | Site tracking script (counters + session recording) |
| `public/visitors.js` | Dashboard Visitors panel and replay viewer |
| `public/vendor/` | rrweb recorder and player (MIT, see `NOTICE.md`) |
| `public/` | Dashboard assets |
| `schema.sql` | Schema for a fresh database |
| `migrations/` | Incremental schema changes |
| `scripts/setup.mjs` | Cloudflare self-hosting installer |
| `wrangler.toml` | Original Listvint deployment configuration |

## Project status

Lucid is a personal project. Each instance uses one shared dashboard password and can track several sites.
