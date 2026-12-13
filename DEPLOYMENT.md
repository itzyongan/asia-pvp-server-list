# Deploying the directory

Run `npm ci` and `npm run build` with Node.js 22.23.4 or newer. Serve the generated `dist/` directory as static files. Run `npm run preview` for local verification.

The browser requests Java player counts from minecraftstatus.com, status and icons from mcapi.tr, and fallback data from api.mcstatus.io in parallel. If your host sets a Content Security Policy, allow HTTPS connections to these three hosts and allow local, data: and blob: images. Use HTTPS or localhost for icon fingerprinting.

Run `npm test` to check provider races, freshness, route behavior and port parsing.
