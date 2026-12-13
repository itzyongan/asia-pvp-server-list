const minute = 60000;
const iso = (time: number) => new Date(time).toISOString();
const validCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 &&
  value <= 2147483647;

export type Row = {
  address: string;
  online: boolean | null;
  players_online: number | null;
  status_provider: string | null;
  players_provider: string | null;
  status_updated_at: string | null;
  players_updated_at: string | null;
  status_expires_at: string | null;
  players_expires_at: string | null;
  icon_url: string | null;
  icon_updated_at: string | null;
  last_checked_at: string;
};

type Sample<T> = { value: T; source: string; time: number; until: number };
type Data = {
  status?: Sample<boolean>;
  players?: Sample<number>;
  icon?: string;
};

export async function pool<T>(
  items: string[],
  task: (address: string) => Promise<T>,
) {
  let next = 0;
  const results: T[] = [];
  await Promise.all(
    Array.from({ length: Math.min(6, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await task(items[i]);
      }
    }),
  );
  return results;
}

function select<T>(primary?: Sample<T>, fallback?: Sample<T>) {
  if (!primary) return fallback;
  if (!fallback) return primary;
  return primary.time >= fallback.time ? primary : fallback;
}

export function merge(
  address: string,
  prior: Row | undefined,
  main: Data,
  backup: Data,
  now = Date.now(),
): Row {
  const row: Row = {
    online: null,
    players_online: null,
    status_provider: null,
    players_provider: null,
    status_updated_at: null,
    players_updated_at: null,
    status_expires_at: null,
    players_expires_at: null,
    icon_url: null,
    icon_updated_at: null,
    ...prior,
    address,
    last_checked_at: iso(now),
  };
  const fresh = <T>(s?: Sample<T>) => s && s.until > now ? s : undefined;
  let status = select(fresh(main.status), fresh(backup.status));
  const count = select(fresh(main.players), fresh(backup.players));
  // A successful Java player observation is also evidence of availability.
  if (
    count && (!status || (!status.value && count.time >= status.time) ||
      (status.value && count.until > status.until && count.time >= status.time))
  ) {
    status = { ...count, value: true };
  }
  if (status && !(Date.parse(row.status_updated_at ?? "") > status.time)) {
    row.online = status.value;
    row.status_provider = status.source;
    row.status_updated_at = iso(status.time);
    row.status_expires_at = iso(status.until);
  }
  if (row.online === false) {
    row.players_online = null;
    row.players_updated_at =
      row.players_expires_at =
      row.players_provider =
        null;
  } else if (
    count && !(Date.parse(row.players_updated_at ?? "") > count.time)
  ) {
    row.players_online = count.value;
    row.players_provider = count.source;
    row.players_updated_at = iso(count.time);
    row.players_expires_at = iso(count.until);
  }
  return row;
}

export function providers(signal: AbortSignal) {
  const blocked = new Set<string>();
  let countRequests = 0;
  let nextFallback = 0;
  const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  async function request(url: string, method = "GET") {
    const host = new URL(url).hostname;
    if (host === "api.mcstatus.io") {
      // Six workers share the same outbound IP. Space starts below five per second.
      const slot = Math.max(Date.now(), nextFallback);
      nextFallback = slot + 220;
      if (slot > Date.now()) await sleep(slot - Date.now());
    }
    if (blocked.has(host) || signal.aborted) return null;
    try {
      const r = await fetch(url, {
        method,
        signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
      });
      if (r.status === 429) blocked.add(host);
      return r;
    } catch {
      return null;
    }
  }
  async function json(url: string) {
    const r = await request(url);
    if (r?.status !== 200) return null;
    return r.json().catch(() => null);
  }
  async function status(ip: string): Promise<Sample<boolean> | undefined> {
    const r = await request(
      `https://mcapi.tr/api/v1/simple/${ip}?edition=java`,
      "HEAD",
    );
    if (
      !r || ![200, 404].includes(r.status) ||
      r.headers.get("x-mcapi-state") === "stale"
    ) return;
    const now = Date.now();
    const age = Number(r.headers.get("age") || 0) * 1000;
    const ttl = Number(
      r.headers.get("cache-control")?.match(/\bmax-age=(\d+)/)?.[1] ?? 60,
    ) * 1000;
    const time = Math.min(now, Date.parse(r.headers.get("date") || "") || now) -
      age;
    return {
      value: r.status === 200,
      source: "mcapi.tr",
      time,
      until: time + Math.min(ttl, minute),
    };
  }
  async function players(ip: string): Promise<Sample<number> | undefined> {
    if (++countRequests > 30) return;
    const d = await json(
      `https://minecraftstatus.com/api/v1/status/java?address=${ip}`,
    );
    if (
      d?.verdict !== "online" || d.freshness === "stale" ||
      !validCount(d.players?.online)
    ) return;
    const time = Date.parse(d.observedAt);
    if (!Number.isFinite(time) || time > Date.now() + 5000) return;
    return {
      value: d.players.online,
      source: "minecraftstatus.com",
      time,
      until: Math.min(Date.parse(d.validUntil), time + minute),
    };
  }
  async function fallback(ip: string, retry = true): Promise<Data> {
    const d = await json(
      `https://api.mcstatus.io/v2/status/java/${ip}?query=false&timeout=4`,
    );
    if (typeof d?.online !== "boolean" || !Number.isFinite(d.retrieved_at)) {
      return {};
    }
    const time = d.retrieved_at;
    if (time > Date.now() + 5000) return {};
    const info = {
      source: "mcstatus.io",
      time,
      until: Math.min(d.expires_at, time + minute),
    };
    // A minute-boundary request may just miss the provider's cache rollover.
    const wait = info.until - Date.now();
    if (retry && wait > -1000 && wait < 12000 && !signal.aborted) {
      await sleep(Math.max(0, wait) + 250);
      return fallback(ip, false);
    }
    return {
      status: { ...info, value: d.online },
      players: d.online && validCount(d.players?.online)
        ? { ...info, value: d.players.online }
        : undefined,
      icon: typeof d.icon === "string" ? d.icon : undefined,
    };
  }
  async function check(address: string, prior?: Row) {
    const ip = encodeURIComponent(address);
    const previousExpiry = prior?.players_provider === "mcstatus.io"
      ? prior.players_expires_at
      : prior?.status_provider === "mcstatus.io"
      ? prior.status_expires_at
      : null;
    const remaining = Date.parse(previousExpiry ?? "") - Date.now();
    const delay = remaining > 0 && remaining < 12000 ? remaining + 250 : 0;
    const [online, count, backup] = await Promise.all([
      status(ip),
      players(ip),
      delay ? sleep(delay).then(() => fallback(ip)) : fallback(ip),
    ]);
    return {
      row: merge(address, prior, { status: online, players: count }, backup),
      fallbackIcon: backup.icon,
    };
  }
  async function icon(address: string, fallbackIcon?: string) {
    let placeholder = false;
    const r = await request(
      `https://mcapi.tr/api/v1/icon/dynamic?address=${
        encodeURIComponent(address)
      }&size=64&format=webp`,
    );
    if (r?.ok && Number(r.headers.get("content-length")) <= 262144) {
      const blob = await r.blob().catch(() => null);
      if (
        blob && blob.size && blob.size <= 262144 &&
        ["image/webp", "image/png"].includes(blob.type)
      ) {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          await blob.arrayBuffer(),
        );
        const hash = Array.from(
          new Uint8Array(digest),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");
        if (
          hash !==
            "1df60c665e78aea9ac7d483ed59c5d52929c91b4965cc46572db9b562805fa3d"
        ) return blob;
        placeholder = true;
      }
    }
    if (
      fallbackIcon?.startsWith("data:image/png;base64,iVBOR") &&
      fallbackIcon.length < 349525
    ) {
      const bytes = Uint8Array.from(
        atob(fallbackIcon.split(",")[1]),
        (c) => c.charCodeAt(0),
      );
      return new Blob([bytes], { type: "image/png" });
    }
    return placeholder ? "placeholder" : null;
  }
  return { check, icon };
}
