import {
  countSample,
  defaultIcon,
  fallbackSample,
  limitedBody,
  modrinthIcon,
  retryAt,
} from "../../supabase/functions/refresh-servers/java.ts";
export const statusUrl = (ip: string) =>
  `https://mcapi.tr/api/v1/simple/${encodeURIComponent(ip)}?edition=java&timeout=4`;

const starts: number[] = [];
const fallbackSlots: number[] = [];
const cooldown = new Map<string, number>();
async function request(url: string, method = "GET") {
  const host = new URL(url).hostname;
  const now = Date.now();
  if ((cooldown.get(host) ?? 0) > now) throw new Error("Provider cooldown");
  if (host === "api.mcstatus.io") {
    const slot = fallbackSlots.length < 5 ? now : Math.max(now, fallbackSlots.shift()! + 1050);
    fallbackSlots.push(slot);
    if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
    if ((cooldown.get(host) ?? 0) > Date.now()) throw new Error("Provider cooldown");
  }
  if (host === "minecraftstatus.com") {
    while (starts.length && starts[0] <= now - 60000) starts.shift();
    if (starts.length >= 30) throw new Error("Count limit reached");
    starts.push(now);
  }
  const response = await fetch(url, {
    method,
    redirect: "error",
    // Allow time for the offline response after MCAPI's four-second check.
    signal: AbortSignal.timeout(method === "HEAD" ? 5500 : 7000),
  });
  if (response.status === 429) {
    cooldown.set(host, retryAt(response));
  }
  return response;
}

type Result = { online: boolean; players: number | null; expiresAt: number };
type Reading = Result & { observed: number; primary?: boolean };

async function availability(ip: string): Promise<Reading> {
  const r = await request(statusUrl(ip), "HEAD");
  if (![200, 404].includes(r.status) || r.headers.get("x-mcapi-state") === "stale")
    throw new Error("No status");
  return { online: r.status === 200, players: null, expiresAt: 0, observed: 0 };
}

async function players(ip: string): Promise<Reading> {
  const r = await request(
    `https://minecraftstatus.com/api/v1/status/java?address=${encodeURIComponent(ip)}`,
  );
  if (r.status !== 200) throw new Error("No observation");
  const sample = countSample(await limitedBody(r).json());
  if (!sample) throw Error("No fresh count");
  return {
    online: true,
    players: sample.value,
    expiresAt: sample.until,
    observed: sample.time,
    primary: true,
  };
}

const icons = new Map<string, { url: string; until: number }>();
export function iconUrl(ip: string) {
  const hit = icons.get(ip);
  return hit && hit.until > Date.now() ? hit.url : null;
}

// MCAPI.TR returns HTTP 200 with its own artwork when the server has no icon.
async function loadIcon(ip: string, backup: ReturnType<typeof fallback>) {
  if (iconUrl(ip)) return;
  const primary = async () => {
    const r = await request(
      `https://mcapi.tr/api/v1/icon/dynamic?address=${encodeURIComponent(ip)}&size=64&format=webp`,
    );
    if (!r.ok) throw new Error("Icon failed");
    const blob = await limitedBody(r, 262144).blob();
    if (!blob.size || !["image/webp", "image/png"].includes(blob.type)) throw new Error("Invalid icon");
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    if (hash === defaultIcon) throw new Error("Default icon");
    return blob;
  };
  const icon = await Promise.any([
    primary(),
    backup.then((data) => {
      if (
        typeof data.icon !== "string" ||
        data.icon.length >= 349525 ||
        !data.icon.startsWith("data:image/png;base64,")
      )
        throw new Error("No icon");
      return data.icon as string;
    }),
  ]).catch(() => modrinthIcon(ip, request));
  if (!icon || iconUrl(ip)) return;
  const old = icons.get(ip);
  if (old?.url.startsWith("blob:")) URL.revokeObjectURL(old.url);
  const url = typeof icon === "string" ? icon : URL.createObjectURL(icon);
  icons.set(ip, { url, until: Date.now() + 86400000 });
}

async function fallback(ip: string) {
  const r = await request(
    `https://api.mcstatus.io/v2/status/java/${encodeURIComponent(ip)}?query=false&timeout=4`,
  );
  if (!r.ok) throw new Error("Fallback failed");
  const data = fallbackSample(await limitedBody(r).json());
  if (!data) throw Error("Invalid fallback");
  return data;
}

// Release the queue slot on the first online reply. Slower counts and icons update independently.
export async function lookup(
  ip: string,
  {
    update,
    onIcon,
    route = false,
  }: { update?: (result: Result | null) => void; onIcon?: () => void; route?: boolean } = {},
) {
  const backup = fallback(ip);
  const sources: Promise<Reading>[] = [
    availability(ip),
    backup.then((data) => ({
      online: data.status.value,
      players: data.players?.value ?? null,
      expiresAt: data.status.until,
      observed: data.status.time,
    })),
  ];
  if (!route) {
    sources.push(players(ip));
    if (onIcon) void loadIcon(ip, backup).then(onIcon, () => {});
  }

  let best: Reading | undefined, offline: Reading | undefined;
  try {
    return await Promise.any(
      sources.map(async (source) => {
        const result = await source;
        if (!result.online) {
          offline ??= result;
          throw new Error("Offline");
        }
        const newer =
          result.observed && best?.observed && result.observed !== best.observed
            ? result.observed > best.observed
            : result.primary;
        if (!best || (result.players != null && (best.players == null || newer))) {
          best = result;
          update?.(result);
        }
        return best;
      }),
    );
  } catch {
    update?.(offline ?? null);
    return offline ?? null;
  }
}
