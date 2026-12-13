# Asia PvP Server List

The Astro site is static. Supabase hosts the database, scheduled Edge Function and icon bucket. The backend is already active on project `fuliollwcwvjflnzgtbs`. Deploying the website and updating the Edge Function are separate operations.

## Run the website

Use Node.js 22.23.4 or a newer supported version.

```sh
npm ci
npm run dev
```

Run `npm test` and `npm run build`, then publish `dist/` to the static host. Use `npm run preview` to check the build locally. The site reads the public table using the project URL and publishable key in `src/lib/supabase.ts`. No private key is required on the website.

If the host sends a Content Security Policy, allow HTTPS connections to `fuliollwcwvjflnzgtbs.supabase.co`, `mcapi.tr`, `minecraftstatus.com`, and `api.mcstatus.io`. Images use the same Supabase project, local assets, data URLs and blob URLs. Use HTTPS or localhost.

## Add or remove servers

1. Edit the server tables in README.md. Keep the port on custom addresses and omit the port for Java SRV records.
2. Sign in once on your own computer with `npx supabase@3.6.0 login`.
3. Run `npm run backend:deploy`. This regenerates the function's address list from README.md and deploys only the refresh function to the configured project.
4. Run `npm test` and `npm run build`. Include the generated addresses.json in the commit and publish the frontend normally.

For a local check without deploying, run `npm run backend:prepare`. A removed address stops being checked and disappears from the website. Its old database row and icon are retained until explicitly removed.

## How the backend works

- [Cron](https://supabase.com/dashboard/project/fuliollwcwvjflnzgtbs/integrations/cron/jobs) invokes `refresh-servers` every minute. The job name is `refresh-java-directory`.
- The SQL in `supabase/migrations/` has already been applied to this project. The first file sets up RLS, read access, Vault and the refresh lease. The second schedules the job. The queue function and deploy script target this exact project.
- The function verifies a dedicated Vault token using a service-only database function. Platform JWT verification is disabled for this custom authentication path. Never expose Vault values, a service role key or a Supabase secret key to the site.
- Up to six addresses are processed at a time. MCAPI.TR provides status, MinecraftStatus provides player counts, and MCStatus.io runs in parallel. Failed observations preserve the last result. Expired badges are dimmed and expired counts are excluded from the total.
- The public `directory-icons` bucket holds images for 24 hours. The local SVG covers missing images. Icons are processed after statuses are published.
- The browser reads [server_status](https://supabase.com/dashboard/project/fuliollwcwvjflnzgtbs/editor) on load and once per minute with one retry if the worker is late. Alternate routes are looked up when their menu opens. Missing rows or a failed initial read fall back to browser lookups.

## Troubleshooting

In the Supabase SQL Editor, check recent observations with this read-only query.

```sql
select address, online, players_online, status_provider, players_provider, last_checked_at
from public.server_status order by last_checked_at desc;
```

For failed runs inspect the [Edge Function logs](https://supabase.com/dashboard/project/fuliollwcwvjflnzgtbs/functions/refresh-servers/logs). Cron confirms that the request was queued. Check the function response to confirm it succeeded. To pause background calls, disable `refresh-java-directory` in Cron.
