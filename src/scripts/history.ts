import { query } from "../lib/supabase";

type Summary = {
  address: string;
  peak: number | null;
  uptime: number | null;
  trend: number | null;
  samples: number;
};
type Point = { sampled_at: string; players: number | null };
type Health = { host: string; success: number; latency: number; limited: number };
let stats = new Map<string, Summary>();
let loaded = 0;
let pending: Promise<void> | undefined;
export function summaries() {
  if (Date.now() - loaded < 300000) return Promise.resolve();
  pending ??= query<Summary>("directory_stats?select=*")
    .then((rows) => {
      stats = new Map(rows.map((r) => [r.address, r]));
      loaded = Date.now();
    })
    .finally(() => {
      pending = undefined;
    });
  return pending;
}
export function score(ip: string, sort: string) {
  const s = stats.get(ip);
  return (sort === "trend" ? s?.trend : sort === "peak" ? s?.peak : s?.uptime) ?? -Infinity;
}
export function metric(ip: string, sort: string) {
  const n = score(ip, sort);
  if (!Number.isFinite(n)) return "";
  if (sort === "trend") return (n > 0 ? "+" : "") + n + " vs previous hour";
  if (sort === "peak") return n + " peak · 24h";
  return sort === "uptime" ? n + "% uptime · 7d" : "";
}
export async function chart(ip: string) {
  const day = 86400000,
    start = Date.now() - day;
  const [points] = await Promise.all([
    query<Point>(
      "server_history?select=sampled_at,players&address=eq." +
        encodeURIComponent(ip) +
        "&sampled_at=gte." +
        new Date(start).toISOString() +
        "&order=sampled_at",
    ),
    summaries(),
  ]);
  const summary = stats.get(ip);
  const max = Math.max(1, ...points.map((p) => Number(p.players)));
  const bars = points
    .filter((p) => p.players !== null)
    .map((p) => {
      const x = Math.floor(((Date.parse(p.sampled_at) - start) / day) * 288);
      const h = Math.max(1, (Number(p.players) / max) * 60);
      return `<rect x="${x}" y="${60 - h}" width="1" height="${h}"><title>${new Date(p.sampled_at).toLocaleString()} · ${Number(p.players)} players</title></rect>`;
    })
    .join("");
  const graph = bars
    ? `<svg viewBox="0 0 288 60" role="img" aria-label="Players over the last 24 hours, peak ${Number(summary?.peak)}">${bars}</svg><div><span>24h ago</span><span>Now</span></div>`
    : "Collecting player samples";
  return `<section class="history"><div class="dsec">Players · 24 hours</div>${graph}<p>${[metric(ip, "peak"), metric(ip, "uptime"), metric(ip, "trend")].filter(Boolean).join(" · ")}</p><small>Uptime uses ${Number(summary?.samples ?? 0)} observed samples in the last 7 days.</small></section>`;
}

const panel = document.querySelector<HTMLDetailsElement>(".providers")!;
panel.addEventListener("toggle", async () => {
  if (!panel.open) return;
  const box = document.querySelector("#provider-data")!;
  box.textContent = "Loading…";
  try {
    const rows = await query<Health>("directory_providers?select=*&order=host");
    box.textContent = rows.length ? "" : "Collecting observations";
    for (const r of rows) {
      const item = document.createElement("p");
      item.textContent =
        r.host +
        " · " +
        r.success +
        "% HTTP success · " +
        r.latency +
        " ms average · " +
        r.limited +
        " rate limits";
      box.append(item);
    }
  } catch {
    box.textContent = "Provider data unavailable";
  }
});
