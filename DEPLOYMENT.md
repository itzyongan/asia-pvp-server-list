# Asia PvP Server List

Astro generates a static site in `dist`. Supabase project `fuliollwcwvjflnzgtbs` runs the Java directory independently. The first three migrations have been applied there. Apply future SQL migrations in order before deploying code that needs them.

## Development

Use Node 24 and Deno 2.9.9. Run `npm ci` and `npm run dev`. Before publishing, run the checks in [.github/workflows/ci.yml](.github/workflows/ci.yml). Install Chromium once using `npx playwright install chromium`. Run `npm run build` before `npm run test:e2e`.

## Updating servers

1. Edit `servers.json`. Use a lowercase hostname for Java SRV resolution or include a custom port. Modes accept 1, 0, "l" for limited, or null for unverified.
2. Run `npm run backend:prepare` to validate and regenerate the README. Commit both files. GitHub suggestions stay pending until a maintainer adds them here.
3. With a logged-in Supabase CLI, `npm run backend:sync` updates the production registry in one transaction. Removed servers become inactive. Old status rows and icons remain stored. Deploy the static build to update the website.
4. Run `npm run backend:deploy` for function changes. The worker reads the registry every minute. Alternate routes are queried in the browser only when their menu opens.

## Automation

Under GitHub Settings → Secrets and variables → Actions, add the repository secret `SUPABASE_ACCESS_TOKEN` for automatic registry sync and worker deployment after successful main builds. Run CI manually on main for an initial full sync or to retry a missed deployment. Enable GitHub Issues to accept suggestions. New [Server] issues are public on GitHub and mirrored into a private review table when configured.

Keep the current static host or enable Cloudflare Pages direct upload with the secret `CLOUDFLARE_API_TOKEN` and variables `CLOUDFLARE_ACCOUNT_ID` and `CF_PAGES_PROJECT`. Set the project variable last. Use an existing Pages project with main as production branch. For Git-integrated hosting use `npm run build` and `dist` directly and omit the Pages variable.

Optional build variables `PUBLIC_CF_ANALYTICS_TOKEN` and `PUBLIC_SENTRY_DSN` enable Web Analytics and browser error reporting. Leave unset to disable. Avoid double-loading analytics if your host injects it. The UptimeRobot link remains in the header.

## Operations

The minute job uses a Vault token and service-only refresh lease. Keep service credentials out of frontend code. Six workers publish individual results. HTTP 429 responses carry cooldowns into the next run. Icons refresh daily. Cached observations retain their appearance, while the total counts only valid player samples. The browser restores up to a day of snapshots and uses Realtime with scheduled REST reconciliation.

The five-minute job collects valid observations from the latest checks. History expires after 30 days. Uptime uses observed samples over the past seven days and skips unknowns. Trend compares the latest hour's average with the preceding hour. [UptimeRobot](https://stats.uptimerobot.com/qyZBlkRGF3) monitors provider health. The refresh job retains only the latest rate-limit deadline per host. Migration 20261218000100 removes historical provider metrics. Apply it immediately before deploying the updated refresh function.

Check [worker logs](https://supabase.com/dashboard/project/fuliollwcwvjflnzgtbs/functions/refresh-servers/logs) and `select address,last_checked_at from public.server_status order by last_checked_at;` for missing updates. Cron jobs are named `refresh-java-directory` and `sample-java-directory`.
