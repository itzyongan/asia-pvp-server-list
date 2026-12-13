// Supabase publishable keys identify a project. Row-level security limits this client to SELECT.
export const project = "https://fuliollwcwvjflnzgtbs.supabase.co";
const publishable = "sb_publishable_efWBooJ01IUvYSqIv10FkQ_Tbxw_AbM";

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
  const fields = "address,online,players_online,icon_url,status_expires_at,players_expires_at,last_checked_at";
  const response = await fetch(project + "/rest/v1/server_status?select=" + fields, {
    headers: {apikey: publishable}, cache: "no-store", signal: AbortSignal.timeout(4500)
  });
  if(!response.ok) throw new Error("Directory unavailable");
  const rows = await response.json();
  if(!Array.isArray(rows)) throw new Error("Invalid directory response");
  return rows;
}

export function cachedStatus(row: CachedRow) {
  const statusUntil = Date.parse(row.status_expires_at ?? "") || 0;
  const countUntil = Date.parse(row.players_expires_at ?? "") || 0;
  const players = row.online && Number.isSafeInteger(row.players_online) && row.players_online >= 0
    ? row.players_online : null;
  return {
    online: row.online === true, unknown: typeof row.online !== "boolean", players,
    expiresAt: players === null ? statusUntil : Math.min(statusUntil, countUntil),
    icon: row.icon_url?.startsWith(project + "/storage/v1/object/public/directory-icons/") ? row.icon_url : null
  };
}
