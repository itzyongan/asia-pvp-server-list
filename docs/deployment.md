# Asia PvP Server List

Astro generates a static site in `dist`. Supabase project `fuliollwcwvjflnzgtbs` runs the Java directory independently. The first three migrations have been applied there. Apply future SQL migrations in order before deploying code that needs them.

## Repository layout

| Path | Purpose |
| --- | --- |
| [Wiki homepage](https://github.com/itzyongan/asia-pvp-server-list/wiki) | Source of the Premium and Cracked server tables |
| [src/pages](../src/pages) | Homepage, sitemap and public server JSON endpoint |
| [src/components](../src/components) | Hero, filters, static directory, community links and server dialog |
| [src/layouts](../src/layouts) | Document shell and optional analytics |
| [src/lib](../src/lib) | Site data, server status and Supabase access |
| [src/shared](../src/shared) | Wiki loading, directory validation and Java helpers shared with the refresh worker |
| [src/scripts](../src/scripts) | Browser interactions and history charts |
| [src/styles](../src/styles) | Fonts and global styling |
| [public](../public) | Public icons, placeholder image and robots file |
| [scripts](../scripts) | Server data preparation |
| [supabase](../supabase) | Refresh worker, configuration and database migrations |
| [tests/node](../tests/node) | Directory and status provider tests |
| [tests/e2e](../tests/e2e) | Desktop and mobile browser tests |

## Development

Use Node 24 and Deno 2.9.9. Run `npm ci` and `npm run dev`. Before publishing, run the checks in [.github/workflows/ci.yml](../.github/workflows/ci.yml). Install Chromium once using `npx playwright install chromium`. Run `npm run build` before `npm run test:e2e`.

## Updating servers

Edit the linked wiki homepage. Keep both sections populated and use unique hostnames, country flags or codes, and the mode symbols in the legend. Restrict wiki edits to collaborators. Run `npm run backend:check` to validate the published tables. Browsers fetch the wiki on load. The worker checks it every five minutes and retains the previous registry on failure. Run `npm run backend:sync` for immediate sync. Rebuild to update the HTML fallback and /servers.json.

## Automation

Under GitHub Settings → Secrets and variables → Actions, add the repository secret `SUPABASE_ACCESS_TOKEN` for automatic worker deployment after successful main builds. Run CI manually on main for an initial full sync or to retry a missed deployment. Enable GitHub Issues to accept suggestions. New [Server] issues are public on GitHub and mirrored into a private review table when configured.

Keep the current static host or enable Cloudflare Pages direct upload with the secret `CLOUDFLARE_API_TOKEN` and variables `CLOUDFLARE_ACCOUNT_ID` and `CF_PAGES_PROJECT`. Set the project variable last. Use an existing Pages project with main as production branch. For Git-integrated hosting use `npm run build` and `dist` directly and omit the Pages variable.

Optional build variables `PUBLIC_CF_ANALYTICS_TOKEN` and `PUBLIC_SENTRY_DSN` enable Web Analytics and browser error reporting. Leave unset to disable. Avoid double-loading analytics if your host injects it. The UptimeRobot link remains in the header.

## Operations

The minute job uses a Vault token and service-only refresh lease. Keep service credentials out of frontend code. Six concurrent checks feed a shared batch, flushed every three seconds and at completion. Failed batches retry together once. HTTP 429 responses carry cooldowns into the next run. Icons refresh daily. Cached observations retain their appearance, while the total counts only valid player samples. The browser restores up to a day of snapshots and uses Realtime with REST checks at 12 and 45 seconds past each minute. Complete live rounds skip these reads for up to five minutes.

The five-minute job collects valid observations from the latest checks. History expires after 30 days. Uptime uses observed samples over the past seven days and skips unknowns. Trend compares the latest hour's average with the preceding hour. [UptimeRobot](https://stats.uptimerobot.com/qyZBlkRGF3) monitors provider health. The refresh job retains only the latest rate-limit deadline per host. Migration 20261218000100 removes historical provider metrics. Apply it immediately before deploying the updated refresh function.

Check [worker logs](https://supabase.com/dashboard/project/fuliollwcwvjflnzgtbs/functions/refresh-servers/logs) and `select address,last_checked_at from public.server_status order by last_checked_at;` for missing updates. Cron jobs are named `refresh-java-directory` and `sample-java-directory`.
