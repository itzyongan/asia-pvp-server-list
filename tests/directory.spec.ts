import { expect, test } from "@playwright/test";
import { servers } from "../src/lib/servers";

test("directory, history, on-demand routes and persistent cache", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.routeWebSocket("**/realtime/**", () => {});
  let offline = false,
    routes = 0;
  const sample = servers.find((s) => s.routes.length) ?? servers[0];
  const date = (ms: number) => new Date(Date.now() + ms).toISOString();
  await page.route("https://**/*", (route) => {
    const url = new URL(route.request().url());
    if (!url.hostname.endsWith(".supabase.co")) {
      if (sample.routes.some((r) => url.href.includes(encodeURIComponent(r.ip)))) routes++;
      return route.abort();
    }
    if (offline) return route.abort();
    const resource = url.pathname.split("/").pop();
    const json =
      resource === "server_status"
        ? servers.map((s) => ({
            address: s.ip,
            online: true,
            players_online: 5,
            icon_url: null,
            status_expires_at: date(-1000),
            players_expires_at: date(50000),
            last_checked_at: date(0),
          }))
        : resource === "server_history"
          ? [
              { sampled_at: date(-64800000), players: 0 },
              { sampled_at: date(-60000), players: 10 },
              { sampled_at: date(-10000), players: 3 },
            ]
          : resource === "directory_stats"
            ? [{ address: sample.ip, peak: 10, trend: 3, uptime: 99, samples: 20 }]
            : [];
    return route.fulfill({ json });
  });
  await page.goto("/");
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute(
    "content",
    /^script-src 'self'( https:\/\/static\.cloudflareinsights\.com)?;/,
  );
  await expect(
    page.locator("script:not([src]):not([type='application/json']), [onload], [onerror]"),
  ).toHaveCount(0);
  expect(await (await page.request.get("/servers.json")).json()).toEqual(servers);
  await expect(page.locator("#online")).toHaveText(servers.length * 5 + " players online now");
  await expect(page.locator(".srv")).toHaveCount(servers.length);
  expect(routes).toBe(0);
  await page.selectOption("#sort", "peak");
  await page.fill("#q", sample.ip);
  const row = page.locator(`.srv[data-ip="${sample.ip}"]`);
  await expect(row).toBeVisible();
  await expect(row).toContainText("10 peak");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await row.locator(".copy").click();
  await expect(row.locator(".copy")).toHaveText("Copied!");
  await expect(page.locator(".copy-tip")).toHaveCount(0);
  await row.locator(".ip").click();
  await expect(page.locator(".history svg")).toBeVisible();
  if (sample.routes.length) await expect.poll(() => routes).toBeGreaterThan(0);
  await expect(page.locator(".history p")).toHaveText("10 peak · 99% uptime");
  await expect(page.locator(".history")).not.toContainText("observed samples");
  await page.locator("#dlg-copy").click();
  await expect(page.locator("#dlg-copy")).toHaveText("Copied!");
  await expect(page.locator(".copy-tip")).toHaveCount(0);
  await page.locator("#dlg-ip").click({ position: { x: 4, y: 8 } });
  const feedback = page.locator(".copy-tip");
  await expect(feedback).toHaveText("Copied");
  const bubble = (await feedback.boundingBox())!;
  const ipButton = (await page.locator("#dlg-ip").boundingBox())!;
  expect(bubble.y + bubble.height).toBeLessThan(ipButton.y);
  expect(Math.abs(bubble.x + bubble.width / 2 - ipButton.x - ipButton.width / 2)).toBeLessThan(2);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sample.ip);
  const graph = page.locator(".history svg");
  await expect(graph.locator("rect")).toHaveCount(2);
  await expect(page.locator(".history-plot")).toHaveText("");
  const count = page.locator(".history output");
  await graph.hover({ position: { x: 5, y: 5 } });
  await expect(count).toBeHidden();
  const plot = (await graph.boundingBox())!;
  const first = (await graph.locator("rect").first().boundingBox())!;
  const center = first.x + first.width / 2;
  await page.mouse.move(center, plot.y + 5);
  await expect(count).toBeVisible();
  await expect(count).toHaveText(/^0 \d{2}:\d{2}$/);
  await page.mouse.move(center, plot.y - 5);
  await expect(count).toBeHidden();
  await graph.locator("rect").first().hover();
  await expect(count).toHaveText(/^0 \d{2}:\d{2}$/);
  await graph.hover({ position: { x: (await graph.boundingBox())!.width - 1, y: 5 } });
  await expect(count).toBeHidden();
  await expect(graph.locator("rect.active")).toHaveCount(0);
  await graph.locator("rect").last().click();
  await expect(count).toHaveText(/^10 \d{2}:\d{2}$/);
  const tip = (await count.boundingBox())!;
  const bar = (await graph.locator("rect.active").boundingBox())!;
  const number = (await count.locator("strong").boundingBox())!;
  expect(number.x + number.width / 2).toBeCloseTo(bar.x + bar.width / 2, 0);
  expect(tip.y + tip.height).toBeLessThan(bar.y);
  expect(tip.x + tip.width).toBeGreaterThanOrEqual(bar.x);
  await page.mouse.move(0, 0);
  await expect(count).toBeHidden();
  await expect(graph.locator("rect.active")).toHaveCount(0);
  await page.click("#dlg-close");
  await page.waitForFunction(() => localStorage.getItem("java-directory-v1"));
  offline = true;
  await page.reload();
  await expect(row.locator(".status")).toHaveText("5 online");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});

test("a wiki edit replaces the embedded snapshot without a rebuild", async ({ page }) => {
  await page.routeWebSocket("**/realtime/**", () => {});
  await page.route("https://**/*", (route) => route.abort());
  await page.route(
    "https://raw.githubusercontent.com/wiki/itzyongan/asia-pvp-server-list/Home.md",
    (route) =>
      route.fulfill({
        contentType: "text/plain; charset=utf-8",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: "## Premium Servers\n| wiki.example.com | JP | ✅ | - | - |\n## Cracked Servers\n| second.example.com | SG | - | ✅ | - |",
      }),
  );
  await page.goto("/");
  await expect(page.locator(".srv")).toHaveCount(2);
  await expect(page.locator("#out")).toContainText("wiki.example.com");
});

test("compact directory works inside an iframe", async ({ page, baseURL }) => {
  await page.routeWebSocket("**/realtime/**", () => {});
  await page.route("https://**/*", (route) => route.abort());
  await page.setContent(`<iframe src="${baseURL}/embed/" width="100%" height="720"></iframe>`);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator(".srv").first()).toBeVisible();
  await expect(frame.locator("#browse")).toHaveCount(0);
  await frame.getByRole("searchbox").fill("no-such-server.invalid");
  await expect(frame.locator(".srv")).toHaveCount(0);
});
