import { limitedBody } from "./java.ts";
import { pool, providers, type Row } from "./providers.ts";

const project = Deno.env.get("SUPABASE_URL")!;
const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const bucket = "directory-icons";
const day = 86400000;

function admin(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  if (key.startsWith("eyJ")) headers.set("Authorization", "Bearer " + key);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(project + path, {
    ...init,
    redirect: "error",
    headers,
    signal: AbortSignal.timeout(6000),
  });
}

async function ensureBucket() {
  const info = await admin("/storage/v1/bucket/" + bucket);
  if (info.ok) {
    const data = await info.json();
    if (!data.public) throw new Error("Directory icon bucket must be public");
    return;
  }
  const create = await admin("/storage/v1/bucket", {
    method: "POST",
    body: JSON.stringify({
      id: bucket,
      name: bucket,
      public: true,
      file_size_limit: 262144,
      allowed_mime_types: ["image/webp", "image/png"],
    }),
  });
  if (!create.ok) throw new Error("Bucket creation failed: " + create.status);
}

async function save(rows: Row[]) {
  const r = await admin("/rest/v1/server_status?on_conflict=address", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error("Status save failed: " + r.status);
}

async function syncPublishedDirectory() {
  const response = await fetch("https://asia.minecraft.pe/servers.json", {
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw Error("Published directory unavailable");
  const items = await limitedBody(response).json();
  if (
    !Array.isArray(items) || !items.length ||
    !items.every((s) =>
      typeof s?.ip === "string" && /^[a-z0-9.-]+(:[0-9]{1,5})?$/.test(s.ip) &&
      Array.isArray(s.routes) && ["premium", "cracked"].includes(s.type)
    )
  ) throw Error("Invalid published directory");
  const result = await admin("/rest/v1/rpc/sync_published_directory", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
  if (!result.ok) throw Error("Registry sync failed: " + result.status);
}

async function refresh() {
  if (Math.floor(Date.now() / 60000) % 5 === 0) {
    try {
      await syncPublishedDirectory();
    } catch (error) {
      console.warn("Using previous directory", error);
    }
  }
  const r = await admin("/rest/v1/server_status?select=*");
  if (!r.ok) throw new Error("Status read failed: " + r.status);
  const previous = new Map(
    (await r.json() as Row[]).map((row) => [row.address, row]),
  );
  const deadline = AbortSignal.timeout(39000);
  const [registry, cooldowns] = await Promise.all([
    admin("/rest/v1/servers?select=address&active=eq.true&order=position"),
    admin(
      "/rest/v1/provider_cooldowns?select=host,retry_at&retry_at=gt." +
        encodeURIComponent(new Date().toISOString()) + "&order=retry_at",
    ),
  ]);
  if (!registry.ok || !cooldowns.ok) {
    throw Error("Directory registry unavailable");
  }
  const addresses = (await registry.json() as { address: string }[]).map((s) =>
    s.address
  );
  if (!addresses.length) throw Error("Empty registry");
  if (addresses.length > 30) {
    addresses.push(
      ...addresses.splice(0, Math.floor(Date.now() / 60000) % addresses.length),
    );
  }
  const blocked = new Map(
    (await cooldowns.json() as { host: string; retry_at: string }[]).map(
      (c) => [c.host, Date.parse(c.retry_at)] as const,
    ),
  );
  const previousBlocks = new Map(blocked);
  const api = providers(deadline, blocked);
  const failed: Row[] = [];
  const results = await pool(
    addresses,
    async (ip) => {
      const result = await api.check(ip, previous.get(ip));
      try {
        await save([result.row]);
      } catch {
        failed.push(result.row);
      }
      return result;
    },
  );
  const rows = results.map((result) => result.row);
  if (failed.length) await save(failed);
  // Retry near-expiry fallback counts once, without holding back the first publication.
  const near = rows.filter((row) =>
    row.players_provider === "mcstatus.io" &&
    Date.parse(row.players_expires_at ?? "") < Date.now() + 12000
  );
  near.sort((a, b) =>
    Date.parse(a.players_expires_at!) - Date.parse(b.players_expires_at!)
  );
  await pool(near.map((r) => r.address), async (ip) => {
    const row = near.find((r) => r.address === ip)!;
    const delay = Date.parse(row.players_expires_at!) - Date.now() + 250;
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    if (deadline.aborted) return;
    const next = await api.renew(row);
    if (next) {
      Object.assign(row, next);
      await save([row]);
    }
  });
  const due = results.filter(({ row }) =>
    !(Date.parse(row.icon_updated_at ?? "") > Date.now() - day)
  );
  const changed: Row[] = [];
  if (due.length && !deadline.aborted) {
    await ensureBucket();
    const icons = new Map(due.map((r) => [r.row.address, r]));
    await pool([...icons.keys()], async (ip) => {
      if (deadline.aborted) return;
      const { row, fallbackIcon } = icons.get(ip)!;
      try {
        const blob = await api.icon(ip, fallbackIcon);
        if (!blob) return;
        if (blob === "placeholder") {
          row.icon_url = null;
          row.icon_updated_at = new Date().toISOString();
          changed.push(row);
          return;
        }
        const file = ip.replace(":", "_") +
          (blob.type === "image/png" ? ".png" : ".webp");
        const upload = await admin(
          "/storage/v1/object/" + bucket + "/" + file,
          {
            method: "POST",
            body: blob,
            headers: {
              "x-upsert": "true",
              "cache-control": "max-age=86400",
              "Content-Type": blob.type,
            },
          },
        );
        if (!upload.ok) throw new Error("Upload failed: " + upload.status);
        row.icon_url = project + "/storage/v1/object/public/" + bucket + "/" +
          file + "?v=" + Date.now();
        row.icon_updated_at = new Date().toISOString();
        changed.push(row);
      } catch (error) {
        console.warn(
          "Icon skipped",
          ip,
          error instanceof Error ? error.message : "Invalid image",
        );
      }
    });
    if (changed.length) await save(changed);
  }
  const updates = Array.from(blocked)
    .filter(([host, until]) =>
      until > (previousBlocks.get(host) ?? 0) && until > Date.now()
    )
    .map(([host, until]) => ({
      host,
      retry_at: new Date(until).toISOString(),
    }));
  if (updates.length) {
    const saved = await admin("/rest/v1/provider_cooldowns", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify(updates),
    });
    if (!saved.ok) throw Error("Cooldown save failed");
  }
  return {
    checked: rows.length,
    online: rows.filter((r) => r.online).length,
    counts: rows.filter((r) => r.players_online != null).length,
    icons: changed.filter((row) => row.icon_url).length,
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const candidate = req.headers.get("x-directory-token");
  if (!candidate || !/^[a-f0-9]{64}$/.test(candidate)) {
    return new Response(null, { status: 401 });
  }
  try {
    const res = await admin("/rest/v1/rpc/claim_directory_refresh", {
      method: "POST",
      body: JSON.stringify({ candidate }),
    });
    if (!res.ok) throw new Error("Refresh authorization failed: " + res.status);
    const claim = await res.json();
    if (claim === "busy") return Response.json({ skipped: true });
    if (claim !== "ok") return new Response(null, { status: 403 });
    return Response.json(await refresh());
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Refresh failed");
    return Response.json({ error: "Refresh failed" }, { status: 500 });
  }
});
