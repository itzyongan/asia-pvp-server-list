import { expect, test } from "@playwright/test";
import servers from "../servers.json" with { type: "json" };

test("directory, history, on-demand routes and persistent cache", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.routeWebSocket("**/realtime/**", () => {});
  let offline = false,
    routes = 0;
  const sample = servers.find((s) => s.routes.length)!;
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
  await expect(page.locator("#online")).toHaveText(servers.length * 5 + " players online now");
  await expect(page.locator(".srv")).toHaveCount(servers.length);
  expect(routes).toBe(0);
  await page.selectOption("#sort", "peak");
  await page.fill("#q", sample.ip);
  await expect(page.locator(".srv")).toHaveCount(1);
  await expect(page.locator(".srv")).toContainText("10 peak");
  await page.locator(".ip").click();
  await expect(page.locator(".history svg")).toBeVisible();
  await expect.poll(() => routes).toBeGreaterThan(0);
  const graph = page.locator(".history svg");
  await expect(graph.locator("rect")).toHaveCount(2);
  const count = page.locator(".history output");
  await graph.hover({ position: { x: 5, y: 5 } });
  await expect(count).toHaveText(/^0 \d{2}:\d{2}$/);
  await graph.click({ position: { x: (await graph.boundingBox())!.width - 5, y: 5 } });
  await page.mouse.move(0, 0);
  await expect(count).toHaveText(/^10 \d{2}:\d{2}$/);
  const tip = (await count.boundingBox())!;
  const bar = (await graph.locator("rect.active").boundingBox())!;
  expect(tip.y + tip.height).toBeLessThan(bar.y);
  expect(tip.x + tip.width).toBeGreaterThanOrEqual(bar.x);
  await page.click("#dlg-close");
  await page.waitForFunction(() => localStorage.getItem("java-directory-v1"));
  offline = true;
  await page.reload();
  await expect(page.locator(".srv .status")).toHaveText("5 online");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});
