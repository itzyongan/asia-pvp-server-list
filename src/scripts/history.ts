import { query } from "../lib/supabase";

type Summary = {
  address: string;
  peak: number | null;
  uptime: number | null;
  trend: number | null;
  samples: number;
};
type Point = { sampled_at: string; players: number | null };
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
  const clock = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  // Keep each peak's original timestamp for the readout.
  const peaks = new Map<number, Point>();
  for (const point of points) {
    if (point.players === null) continue;
    const interval = Math.floor(((Date.parse(point.sampled_at) - start) / day) * 48);
    if (point.players > (peaks.get(interval)?.players ?? -1)) peaks.set(interval, point);
  }
  const bars = Array.from(peaks, ([interval, p]) => {
    const x = interval * 6;
    const h = Math.max(1, (Number(p.players) / max) * 60);
    return `<rect x="${x + 1}" y="${60 - h}" width="4" rx="0.8" height="${h}" data-count="${Number(p.players)}" data-time="${clock.format(new Date(p.sampled_at))}"/>`;
  }).join("");
  const graph = bars
    ? `<div class="history-plot"><svg viewBox="0 0 288 60" role="img" aria-label="Half-hour player peaks over the last 24 hours, peak ${Number(summary?.peak ?? max)}">${bars}</svg><output aria-label="Players and local time" hidden><strong></strong> <time></time></output></div><div><span>24h ago</span><span>Now</span></div>`
    : "Collecting player samples";
  return `<section class="history"><div class="dsec">Players · 24 hours<small>30 min peaks</small></div>${graph}<p>${[metric(ip, "peak"), metric(ip, "uptime"), metric(ip, "trend")].filter(Boolean).join(" · ")}</p><small>Uptime uses ${Number(summary?.samples ?? 0)} observed samples in the last 7 days.</small></section>`;
}

export function bindHistory(section: HTMLElement) {
  const svg = section.querySelector("svg");
  if (!svg) return;
  const output = section.querySelector("output")!;
  const count = output.querySelector("strong")!;
  const time = output.querySelector("time")!;
  const { width, height } = svg.viewBox.baseVal;
  const bars = Array.from(svg.querySelectorAll("rect"));
  let pinned: SVGRectElement | undefined;
  let active: SVGRectElement | undefined;

  function show(bar?: SVGRectElement) {
    if (active === bar) return;
    active?.classList.remove("active");
    active = bar;
    bar?.classList.add("active");
    output.hidden = !bar;
    if (bar) {
      count.textContent = bar.dataset.count ?? "";
      time.textContent = bar.dataset.time ?? "";
      const center = bar.x.baseVal.value + bar.width.baseVal.value / 2;
      output.style.setProperty("--x", `${(center / width) * 100}%`);
      output.style.top = `${(bar.y.baseVal.value / height) * 100}%`;
    }
  }

  function inspectSample(event: MouseEvent) {
    const box = svg!.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * width;
    const distance = (bar: SVGRectElement) =>
      Math.abs(bar.x.baseVal.value + bar.width.baseVal.value / 2 - x);
    const nearest = bars.reduce((a, b) => (distance(a) <= distance(b) ? a : b));
    if (event.type === "click") pinned = nearest;
    show(nearest);
  }

  svg.addEventListener("pointermove", inspectSample);
  svg.addEventListener("click", inspectSample);
  svg.addEventListener("pointerleave", () => show(pinned));
}
