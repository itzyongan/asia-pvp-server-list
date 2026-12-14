// Supabase publishable keys identify a project. Row-level security limits this client to SELECT.
export const project = "https://fuliollwcwvjflnzgtbs.supabase.co";
export const publishable = "sb_publishable_efWBooJ01IUvYSqIv10FkQ_Tbxw_AbM";

export type CachedRow = {
  address: string;
  online: boolean | null;
  players_online: number | null;
  icon_url: string | null;
  status_expires_at: string | null;
  players_expires_at: string | null;
  last_checked_at: string;
};

export async function readDirectory(): Promise<CachedRow[]> {
  const fields =
    "address,online,players_online,icon_url,status_expires_at,players_expires_at,last_checked_at";
  const response = await fetch(project + "/rest/v1/server_status?select=" + fields, {
    headers: { apikey: publishable },
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw new Error("Directory unavailable");
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("Invalid directory response");
  return rows.filter(validRow);
}

export function cachedStatus(row: CachedRow) {
  const statusUntil = Date.parse(row.status_expires_at ?? "") || 0;
  const countUntil = Date.parse(row.players_expires_at ?? "") || 0;
  const players =
    row.online &&
    row.players_online !== null &&
    Number.isSafeInteger(row.players_online) &&
    row.players_online >= 0
      ? row.players_online
      : null;
  return {
    online: row.online === true,
    unknown: typeof row.online !== "boolean",
    players,
    statusUntil,
    countUntil,
    expiresAt: players === null ? statusUntil : countUntil,
    icon: row.icon_url?.startsWith(project + "/storage/v1/object/public/directory-icons/")
      ? row.icon_url
      : null,
  };
}

const cacheKey = "java-directory-v1";
export function validRow(value: unknown): value is CachedRow {
  if (!value || typeof value !== "object") return false;
  const row = value as CachedRow;
  return (
    typeof row.address === "string" &&
    (row.online === null || typeof row.online === "boolean") &&
    (row.players_online === null || Number.isSafeInteger(row.players_online)) &&
    (row.icon_url == null || typeof row.icon_url === "string") &&
    [row.status_expires_at, row.players_expires_at, row.last_checked_at].every(
      (d) => d == null || (typeof d === "string" && Number.isFinite(Date.parse(d))),
    )
  );
}
let previous = "";
export function restore(): CachedRow[] {
  try {
    previous = localStorage.getItem(cacheKey) ?? "";
    const data = JSON.parse(previous);
    return Array.isArray(data)
      ? data.filter((r) => validRow(r) && Date.parse(r.last_checked_at) > Date.now() - 86400000)
      : [];
  } catch {
    return [];
  }
}
export function persist(rows: CachedRow[]) {
  try {
    const next = JSON.stringify(rows);
    if (next === previous) return;
    localStorage.setItem(cacheKey, next);
    previous = next;
  } catch {
    /* Storage may be disabled. */
  }
}
export async function watch(receive: (row: CachedRow) => void) {
  const { RealtimeClient } = await import("@supabase/realtime-js");
  const client = new RealtimeClient(project.replace("https:", "wss:") + "/realtime/v1", {
    params: { apikey: publishable },
  });
  client
    .channel("directory")
    .on("postgres_changes", { event: "*", schema: "public", table: "server_status" }, (event) => {
      if (validRow(event.new)) receive(event.new);
    })
    .subscribe();
  window.addEventListener("pagehide", () => void client.disconnect());
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) client.connect();
  });
}
export async function query<T>(path: string): Promise<T[]> {
  const response = await fetch(project + "/rest/v1/" + path, {
    headers: { apikey: publishable },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("Unavailable");
  const data = await response.json();
  if (!Array.isArray(data)) throw Error("Invalid response");
  return data;
}
