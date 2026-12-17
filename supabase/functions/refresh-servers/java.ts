export const validCount = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 2147483647;
export const defaultIcon =
  "1df60c665e78aea9ac7d483ed59c5d52929c91b4965cc46572db9b562805fa3d";
export function retryAt(r: Response) {
  const value = r.headers.get("retry-after");
  return value && /^\d+$/.test(value)
    ? Date.now() + Math.max(1, Number(value)) * 1000
    : Math.max(
      Date.now() + 1000,
      Date.parse(value ?? "") || Date.now() + 60000,
    );
}
type Payload = {
  players?: { online?: unknown };
  observedAt?: string;
  validUntil?: string;
  verdict?: string;
  freshness?: string;
  online?: boolean;
  retrieved_at?: number;
  expires_at?: number;
  icon?: string;
};
export function countSample(d: Payload | null) {
  if (
    d?.verdict !== "online" || d.freshness === "stale" ||
    !validCount(d.players?.online)
  ) return;
  const time = Date.parse(d.observedAt ?? "");
  const until = Math.min(Date.parse(d.validUntil ?? ""), time + 60000);
  if (!(time <= Date.now() + 5000 && until > Date.now())) return;
  return {
    time,
    until,
    value: d.players.online,
    source: "minecraftstatus.com",
  };
}
export function fallbackSample(d: Payload | null) {
  if (
    typeof d?.online !== "boolean" || typeof d.retrieved_at !== "number" ||
    typeof d.expires_at !== "number"
  ) return;
  const time = d.retrieved_at, until = Math.min(d.expires_at, time + 60000);
  if (!(time <= Date.now() + 5000 && until > Date.now())) return;
  const info = { time, until, source: "mcstatus.io" };
  return {
    status: { ...info, value: d.online },
    players: d.online && validCount(d.players?.online)
      ? { ...info, value: d.players.online }
      : undefined,
    icon: typeof d.icon === "string" ? d.icon : undefined,
  };
}

// Regional hosts can share a network listing. Avoid fuzzy project name matches.
const modrinthServers = new Map([
  ["as.stray.gg", { id: "XLaRWCUQ", address: "stray.gg" }],
]);

export async function modrinthIcon(
  ip: string,
  request: (url: string) => Promise<Response | null>,
): Promise<Blob | null> {
  const server = modrinthServers.get(ip);
  if (!server) return null;
  const response = await request(
    "https://api.modrinth.com/v3/project/" + server.id,
  );
  if (!response?.ok) return null;
  const project = await limitedBody(response).json();
  if (
    project?.minecraft_java_server?.address !== server.address ||
    typeof project.icon_url !== "string"
  ) return null;
  const url = new URL(project.icon_url);
  if (
    url.origin !== "https://cdn.modrinth.com" ||
    !url.pathname.startsWith("/data/" + server.id + "/")
  ) return null;
  const image = await request(url.href);
  if (!image?.ok) return null;
  const blob = await limitedBody(image, 262144).blob();
  return blob.size && ["image/png", "image/webp"].includes(blob.type)
    ? blob
    : null;
}

// Count decoded bytes even for compressed or chunked provider responses.
export function limitedBody(response: Response, limit = 1048576) {
  if (!response.body) throw new Error("Missing provider response");
  let size = 0;
  const stream = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > limit) throw new Error("Provider response too large");
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(stream, { headers: response.headers });
}
