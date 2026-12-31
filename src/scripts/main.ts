import { iconUrl, lookup } from "../lib/status";
import { type CachedRow, cachedStatus, persist, readDirectory, restore, watch } from "../lib/supabase";
import type { Server } from "../shared/parse";
import { loadWiki } from "../shared/wiki";
import { bindHistory, chart, metric, score, summaries } from "./history";

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelectorAll<T>(s);

if (window.self !== window.top) {
  const compact = $(".compact");
  compact.append($("#stats"));
  compact.hidden = false;
  $("#full-header").remove();
  $("#community").remove();
}

/* ---------- State ---------- */
const fresh = new Set<string>(); // observations still within their provider's validity window
const flash: Record<string, { text: string; until: number }> = {}; // per-server button label ("Copied!") kept in data so a row redraw can't wipe it
type Badge = {
  online?: boolean;
  unknown?: boolean;
  players?: number | null;
  expiresAt?: number;
  icon?: string | null;
};
const routeStatus: Record<string, { t?: number; busy?: boolean; r?: Badge | null }> = {}; // alternate-route host -> {t, busy, r}
let S: Server[] = []; // the server list
let dlgIp: string | null = null; // server shown in the pop-up

const state: { mode: string; q: string; region: string; sort: string; status: Record<string, Badge> } = {
  mode: "all",
  q: "",
  region: "all",
  sort: "default",
  status: {},
};

/* ---------- Shareable filters in the address bar ---------- */
const MODES = ["duels", "ffa", "sandbox"];
function syncUrl() {
  const p = new URLSearchParams();
  if (state.mode !== "all") p.set("mode", state.mode);
  if (state.region !== "all") p.set("region", state.region);
  if (state.sort !== "default") p.set("sort", state.sort);
  if (state.q.trim()) p.set("q", state.q.trim());
  const qs = p.toString();
  try {
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
  } catch {}
}
function readUrl() {
  const p = new URLSearchParams(location.search);
  const mode = p.get("mode") ?? "",
    region = p.get("region") ?? "",
    sort = p.get("sort") ?? "";
  if (MODES.includes(mode)) state.mode = mode;
  if (S.some((s) => s.region === region)) state.region = region;
  if (["players", "trend", "peak", "uptime"].includes(sort)) state.sort = sort;
  state.q = (p.get("q") || "").slice(0, 60);
  $$(".tab").forEach((t) => void t.setAttribute("aria-pressed", String(t.dataset.mode === state.mode)));
  $<HTMLSelectElement>("#region").value = state.region;
  $<HTMLSelectElement>("#sort").value = state.sort;
  $<HTMLInputElement>("#q").value = state.q;
}

/* ---------- Small helpers ---------- */
const esc = (s: unknown) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
const flagOf = (code: string) =>
  code.length === 2 && code !== "??"
    ? [...code].map((c) => String.fromCodePoint(c.charCodeAt(0) + 127397)).join("")
    : "🌏";
const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();
const nameCache: Record<string, string> = {};
const nameOf = (code: string) =>
  (nameCache[code] ??= (() => {
    try {
      return regionNames?.of(code) ?? code;
    } catch {
      return code;
    }
  })());
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const chip = (label: string, v: Server["ffa"]) => {
  const cls = v === 1 ? "y" : v === "l" ? "l" : v === 0 ? "n" : "u";
  const text = v === 1 ? "available" : v === "l" ? "limited" : v === 0 ? "unavailable" : "unverified";
  return `<span class="chip ${cls}" title="${label}: ${text}">${label}${v === "l" ? " (limited)" : ""}${v === null ? " ?" : ""}</span>`;
};

// Capture non-bubbling image events across directory redraws.
function handleIcon(event: Event) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.hasAttribute("data-server-icon")) return;
  if (event.type === "load") image.classList.add("loaded");
  else image.remove();
}
document.addEventListener("load", handleIcon, true);
document.addEventListener("error", handleIcon, true);

function iconHtml(ip: string, lazy: boolean) {
  const icon = state.status[ip]?.icon || iconUrl(ip);
  if (!icon) return "";
  return `<img data-server-icon src="${esc(icon)}" alt="" width="64" height="64"${lazy ? ' loading="lazy"' : ""} decoding="async">`;
}

// One status badge for rows, the pop-up header and alternate routes.
// st: undefined = still checking, {unknown} = no usable result, else {online, players}.
function statusBadge(st: Badge | undefined, { online }: { online?: string } = {}) {
  let dot = "",
    text: string;
  if (!st) text = "Checking";
  else if (st.unknown) text = "Status unavailable";
  else if (st.online) {
    dot = " on";
    text = online ?? (st.players == null ? "Online" : `${st.players} online`);
  } else {
    dot = " off";
    text = "Offline";
  }
  return `<span class="status"><span class="dot${dot}"></span>${text}</span>`;
}

/* ---------- Rendering ---------- */
function rowInner(s: Server) {
  const st = state.status[s.ip];
  const fl = flash[s.ip],
    label = fl && fl.until > Date.now() ? fl.text : "Copy IP";
  return `
    <div class="icon" aria-hidden="true">${iconHtml(s.ip, true)}</div>
    <div>
      <button class="ip" data-ip="${esc(s.ip)}" aria-label="Show info for ${esc(s.ip)}">${s.top ? '<span class="star" title="Top pick">★</span>' : ""}${esc(s.ip)}</button>
      <div class="meta"><span>${flagOf(s.region)} ${esc(nameOf(s.region))}</span>${statusBadge(st)}${metric(s.ip, state.sort) ? `<span>${metric(s.ip, state.sort)}</span>` : ""}${s.note ? `<span>${esc(s.note)}</span>` : ""}</div>
    </div>
    <div class="modes">${chip("Duels", s.duels)}${chip("FFA", s.ffa)}${chip("Sandbox", s.sandbox)}</div>
    <button class="btn copy" data-ip="${esc(s.ip)}">${label}</button>
  `;
}
const row = (s: Server) => `<li class="srv" data-ip="${esc(s.ip)}">${rowInner(s)}</li>`;

// Default order: top picks first, otherwise directory order.
const byTop = (a: Server, b: Server) => Number(b.top) - Number(a.top);
// Players order ignores stars: most online first, offline/unknown last, inside each section.
// Ties keep directory order because sorting is stable.
function byPlayers(a: Server, b: Server) {
  const pa = state.status[a.ip],
    pb = state.status[b.ip];
  return (pb?.online ? (pb.players ?? -1) : -1) - (pa?.online ? (pa.players ?? -1) : -1);
}

// Redraw while keeping the row under the sticky bar at the same place on screen.
function keepAnchor(fn: () => void) {
  const barH = $(".bar")?.offsetHeight || 0;
  const a = [...$$(".srv")].find((r) => r.getBoundingClientRect().bottom > barH);
  const ip = a?.dataset.ip,
    top = a?.getBoundingClientRect().top;
  fn();
  if (!ip) return;
  const n = $(`.srv[data-ip="${CSS.escape(ip)}"]`);
  if (n) scrollBy({ top: n.getBoundingClientRect().top - top!, behavior: "instant" });
}

function render() {
  syncUrl();
  if (["peak", "trend", "uptime"].includes(state.sort))
    void summaries()
      .then(() => {
        if ($("#out").dataset.summary !== state.sort) {
          $("#out").dataset.summary = state.sort;
          render();
        }
      })
      .catch(() => {});
  const q = state.q.trim().toLowerCase();
  const matches = S.filter(
    (s) =>
      (state.mode === "all" ||
        s[state.mode as "ffa" | "sandbox" | "duels"] === 1 ||
        s[state.mode as "ffa" | "sandbox" | "duels"] === "l") &&
      (state.region === "all" || s.region === state.region) &&
      (!q || s.ip.toLowerCase().includes(q)),
  );
  const group = (type: string, title: string, sub: string) => {
    const items = matches
      .filter((s) => s.type === type)
      .sort(
        state.sort === "players"
          ? byPlayers
          : state.sort === "default"
            ? byTop
            : (a, b) => score(b.ip, state.sort) - score(a.ip, state.sort),
      );
    return items.length
      ? `<h2>${title}</h2><p class="sub">${sub}</p><ul class="list">${items.map(row).join("")}</ul>`
      : "";
  };
  $("#out").innerHTML =
    group("premium", "Premium servers", "Require a paid Minecraft account.") +
      group("cracked", "Cracked servers", "Also open to non-premium accounts.") ||
    `<div class="empty">No servers match your filters. Clear the search or pick another mode.</div>`;
}

// Populate hero stats and region options from the loaded list.
function setup() {
  const regions = [...new Set(S.map((s) => s.region))];
  $<HTMLSelectElement>("#region").innerHTML =
    '<option value="all">All regions</option>' +
    regions.map((r) => `<option value="${r}">${flagOf(r)} ${esc(nameOf(r))}</option>`).join("");
  $("#stats").innerHTML =
    `<span><b>${S.length}</b> servers</span><span><b>${S.filter((s) => s.top).length}</b> top picks</span>` +
    `<span><b>${regions.length}</b> regions</span><span id="online"></span>`;
}
function showOnline() {
  const on = S.filter(
    (s) => fresh.has(s.ip) && state.status[s.ip]?.online && state.status[s.ip].players != null,
  );
  $("#online").innerHTML = on.length
    ? `<b>${on.reduce((n, s) => n + (state.status[s.ip].players ?? 0), 0)}</b> players online now`
    : "";
}

/* ---------- Copy to clipboard ---------- */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  try {
    // fallback for older browsers
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    (dlg.open ? dlg : document.body).appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
async function copyIp(ip: string, btn: Element) {
  const ok = await copyText(ip);
  flash[ip] = { text: ok ? "Copied!" : "Couldn't copy", until: Date.now() + 1400 };
  const set = (t: string) => {
    const b = btn.isConnected ? btn : $(`.srv[data-ip="${CSS.escape(ip)}"] .copy`);
    if (b) b.textContent = t;
  };
  set(flash[ip].text);
  setTimeout(() => {
    if (Date.now() >= flash[ip].until) set("Copy IP");
  }, 1450);
}

/* ---------- Live status ---------- */
let sortTimer: number;
const expiryTimers = new Map<string, number>();
function showResult(ip: string, result: Badge) {
  const old = state.status[ip];
  const wasFresh = fresh.has(ip);
  const remaining = (result.expiresAt ?? 0) - Date.now();
  clearTimeout(expiryTimers.get(ip));
  if (!result.unknown && remaining > 0) {
    fresh.add(ip);
    expiryTimers.set(
      ip,
      window.setTimeout(() => showResult(ip, result), remaining + 1),
    );
  } else fresh.delete(ip);
  state.status[ip] = result;
  const row = $(`.srv[data-ip="${CSS.escape(ip)}"]`);
  if (old?.icon !== result.icon && row) row.querySelector(".icon")!.innerHTML = iconHtml(ip, true);
  if (
    old &&
    old.online === result.online &&
    old.players === result.players &&
    old.unknown === result.unknown &&
    old.icon === result.icon &&
    wasFresh === fresh.has(ip)
  )
    return;
  const badge = row?.querySelector(".status");
  if (badge) badge.outerHTML = statusBadge(result);
  if (dlgIp === ip) renderInfo();
  showOnline();
  if (state.sort === "players" && old?.players !== result.players) {
    clearTimeout(sortTimer);
    sortTimer = window.setTimeout(() => {
      if (state.sort === "players") keepAnchor(render);
    }, 150);
  }
}

// Keep the original browser race for missing records and a cold start during an outage.
const latestRefresh = new Map<string, symbol>();
async function refresh(s: Server) {
  const request = Symbol();
  latestRefresh.set(s.ip, request);
  await lookup(s.ip, {
    update(r) {
      if (latestRefresh.get(s.ip) !== request) return;
      if (r) showResult(s.ip, { ...r, expiresAt: r.expiresAt || Date.now() + 60000 });
      else if (!state.status[s.ip]) showResult(s.ip, { unknown: true });
    },
    onIcon() {
      const box = $(`.srv[data-ip="${CSS.escape(s.ip)}"] .icon`);
      if (box) box.innerHTML = iconHtml(s.ip, true);
      if (dlgIp === s.ip) renderInfo();
    },
  });
}
function onScreen(s: Server) {
  const row = document.querySelector<HTMLElement>(`.srv[data-ip="${CSS.escape(s.ip)}"]`);
  if (!row) return false;
  const rect = row.getBoundingClientRect();
  return (
    rect.bottom > Math.max(0, $(".bar").getBoundingClientRect().bottom) && rect.top < window.innerHeight
  );
}
async function runPool(list: Server[], n: number) {
  const queue = [...list];
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (queue.length) {
        const i = queue.findIndex(onScreen);
        await refresh(queue.splice(Math.max(0, i), 1)[0]);
      }
    }),
  );
}
const snapshot = new Map<string, CachedRow>();
let saveTimer: number;
function accept(row: CachedRow) {
  if (!S.some((s) => s.ip === row.address)) return;
  const old = snapshot.get(row.address);
  if (old && Date.parse(old.last_checked_at) > Date.parse(row.last_checked_at)) return;
  snapshot.set(row.address, row);
  latestRefresh.delete(row.address);
  showResult(row.address, cachedStatus(row));
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => persist([...snapshot.values()]), 250);
}
let lastRead = 0;
let polling = false,
  timer: number;
async function checkAll() {
  if (polling) return;
  polling = true;
  clearTimeout(timer);
  try {
    // Periodically repair missed renewals and icon changes even on complete rounds.
    const now = Date.now();
    const round = now - (now % 60000);
    if (
      lastRead &&
      now - lastRead < 300000 &&
      S.every((s) => Date.parse(snapshot.get(s.ip)?.last_checked_at ?? "") >= round)
    )
      return;
    const rows = await readDirectory();
    lastRead = Date.now();
    rows.forEach(accept);
    const seen = new Set(rows.map((r) => r.address));
    await runPool(
      S.filter((s) => !seen.has(s.ip)),
      6,
    );
  } catch {
    await runPool(
      S.filter((s) => !state.status[s.ip] || state.status[s.ip].unknown || !fresh.has(s.ip)),
      6,
    );
  } finally {
    polling = false;
    const now = Date.now(),
      phase = now % 60000;
    const next = phase < 9500 ? 12000 : phase < 42500 ? 45000 : 72000;
    timer = window.setTimeout(() => {
      if (!document.hidden) void checkAll();
    }, next - phase);
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void checkAll();
});

/* ---------- Server pop-up ---------- */
const dlg = $<HTMLDialogElement>("#dlg");

// Alternate routes come from the wiki. Their status is checked each time the pop-up opens.
async function checkRoutes(s: Server, session: number) {
  const hosts = (s.routes || []).map((r) => r.ip);
  hosts.forEach((h) => {
    routeStatus[h] = { ...routeStatus[h], t: Date.now(), busy: true };
  });
  if (dlgIp === s.ip) renderInfo();
  await Promise.all(
    hosts.map(async (h) => {
      const r = await lookup(h, { route: true });
      if (session !== popupSession) return;
      routeStatus[h] = { r }; // host or host:port
      if (dlgIp === s.ip) renderInfo();
    }),
  );
}
function routeBadge(host: string) {
  const x = routeStatus[host];
  const st = !x || x.busy ? undefined : x.r || { unknown: true };
  return statusBadge(st, { online: "Online" });
}

let historyHtml = "";
function renderInfo() {
  const s = S.find((x) => x.ip === dlgIp);
  if (!s) return;
  const st = state.status[s.ip],
    enc = encodeURIComponent(s.ip);
  const icon = $("#dlg-icon");
  icon.innerHTML = iconHtml(s.ip, false);
  $("#dlg-ip").textContent = s.ip;
  $("#dlg-sub").innerHTML =
    `<span>${flagOf(s.region)} ${esc(nameOf(s.region))}</span>` +
    statusBadge(st, {
      online: st?.online && st.players != null ? `Online · ${plural(st.players, "player")}` : undefined,
    });
  $<HTMLAnchorElement>("#dlg-ext").href = `https://mcsrvstat.us/java/${enc}`;
  $<HTMLAnchorElement>("#dlg-nmc").href = `https://namemc.com/server/${enc}`;
  $<HTMLAnchorElement>("#dlg-geo").href = `https://ipgeolocation.io/what-is-my-ip/${enc}`;

  const routes = s.routes || [];
  const routesHtml = routes.length
    ? `<div class="kv">${routes.map((x) => `<div class="kr rt"><b><button type="button" class="dbgbtn" data-act="copyroute" data-ip="${esc(x.ip)}" title="Copy">${esc(x.ip)}</button></b><span>${esc(x.label)}</span><small>${routeBadge(x.ip)}</small></div>`).join("")}</div>`
    : `<p class="dnote">No alternate routes listed for this server.</p>`;

  const box = $("#dlg-body"),
    scroll = box.scrollTop;
  const historySection = historyHtml && box.querySelector<HTMLElement>(".history");
  box.innerHTML = `<div><div class="dsec"><span>Alternate Routing</span></div>${routesHtml}</div>`;
  if (historySection) box.append(historySection);
  else if (historyHtml) {
    box.insertAdjacentHTML("beforeend", historyHtml);
    bindHistory(box.querySelector<HTMLElement>(".history")!);
  }
  box.scrollTop = scroll;
}
let popupSession = 0;
function openInfo(ip: string) {
  const s = S.find((x) => x.ip === ip);
  if (!s) return;
  dlgIp = ip;
  historyHtml = "";
  const session = ++popupSession;
  void chart(ip)
    .then((html) => {
      if (session === popupSession) {
        historyHtml = html;
        renderInfo();
      }
    })
    .catch(() => {});
  $("#dlg-copy").textContent = "Copy IP";
  renderInfo();
  if (!dlg.open) dlg.showModal();
  checkRoutes(s, session);
}

/* ---------- Events ---------- */
$("#tabs").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>(".tab");
  if (!b) return;
  state.mode = b.dataset.mode ?? "all";
  $$(".tab").forEach((t) => void t.setAttribute("aria-pressed", String(t === b)));
  render();
});
let qTimer: number;
$<HTMLInputElement>("#q").addEventListener("input", (e) => {
  clearTimeout(qTimer);
  const v = (e.target as HTMLInputElement).value;
  qTimer = window.setTimeout(() => {
    state.q = v;
    render();
  }, 120);
});
$<HTMLSelectElement>("#region").addEventListener("change", (e) => {
  state.region = (e.target as HTMLInputElement).value;
  render();
});
$<HTMLSelectElement>("#sort").addEventListener("change", (e) => {
  state.sort = (e.target as HTMLInputElement).value;
  render();
});
document.querySelector("#browse")?.addEventListener("click", (e) => {
  e.preventDefault();
  $("#servers").scrollIntoView({ block: "start" });
});

// Click a server box to open its pop-up. The Copy IP button still copies directly.
$("#out").addEventListener("click", (e) => {
  const card = (e.target as HTMLElement).closest<HTMLElement>(".srv");
  if (!card) return;
  const ip = card.dataset.ip!,
    btn = (e.target as HTMLElement).closest(".copy");
  if (btn) {
    copyIp(ip, btn);
    return;
  }
  const sel = getSelection(); // don't open while the visitor is selecting text
  if (String(sel).trim() && sel?.anchorNode && card.contains(sel.anchorNode)) return;
  openInfo(ip);
});
$("#dlg-body").addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act=copyroute]");
  if (!b) return;
  const host = b.dataset.ip!;
  b.textContent = (await copyText(host)) ? "Copied!" : "Couldn't copy";
  setTimeout(() => {
    b.textContent = host;
  }, 1200);
});
$("#dlg-close").addEventListener("click", () => dlg.close());
$("#dlg-copy").addEventListener("click", (e) => dlgIp && copyIp(dlgIp, e.currentTarget as Element));
const copyTip = document.createElement("span");
copyTip.className = "copy-tip";
copyTip.setAttribute("role", "status");
let copyTimer: number;
$("#dlg-ip").addEventListener("click", async () => {
  if (!dlgIp) return;
  const session = popupSession;
  const rect = $("#dlg-ip").getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const ok = await copyText(dlgIp);
  if (session !== popupSession) return;
  clearTimeout(copyTimer);
  copyTip.textContent = ok ? "Copied" : "Couldn't copy";
  dlg.append(copyTip);
  const half = copyTip.offsetWidth / 2 + 6;
  copyTip.style.left = Math.max(half, Math.min(x, innerWidth - half)) + "px";
  copyTip.style.top = Math.max(copyTip.offsetHeight, rect.top - 10) + "px";
  copyTimer = window.setTimeout(() => copyTip.remove(), 1000);
});
dlg.addEventListener("click", (e) => {
  if (e.target === dlg) dlg.close();
}); // click on the backdrop
dlg.addEventListener("close", () => {
  if (dlg.open) return;
  copyTip.remove();
  dlgIp = null;
  popupSession++;
});

/* ---------- Start ---------- */
// The server list is validated from the wiki at build time and embedded in the page.
function applyList(data: Server[]) {
  S = data;
  setup();
  readUrl();
  restore().forEach(accept);
  render();
  showOnline();
  void watch(accept).catch(() => {});
  window.setInterval(() => {
    if (!document.hidden && ["peak", "trend", "uptime"].includes(state.sort))
      void summaries()
        .then(() => keepAnchor(render))
        .catch(() => {});
  }, 305000);
  void checkAll();
}
applyList(JSON.parse($("#servers-data").textContent || "[]"));

void loadWiki()
  .then((items) => {
    if (JSON.stringify(items) === JSON.stringify(S)) return;
    S = items;
    setup();
    readUrl();
    render();
    showOnline();
    void checkAll();
  })
  .catch(() => {
    /* Keep the embedded directory when GitHub is unavailable. */
  });
