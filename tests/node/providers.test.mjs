import assert from "node:assert/strict";
import test from "node:test";
import { servers } from "../../src/lib/servers.ts";
import { lookup } from "../../src/lib/status.ts";
import { cachedStatus, project, readDirectory } from "../../src/lib/supabase.ts";
import { readDirectoryMarkdown } from "../../src/shared/directory.ts";
import { limitedBody } from "../../src/shared/java.ts";
import { parse } from "../../src/shared/parse.ts";
import { merge, pool, providers } from "../../supabase/functions/refresh-servers/providers.ts";

test("Stray uses its Modrinth listing only after both icon providers fail", async (t) => {
  const project = "https://api.modrinth.com/v3/project/XLaRWCUQ";
  const icon = "https://cdn.modrinth.com/data/XLaRWCUQ/icon.webp";
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    if (url === project)
      return Response.json({ minecraft_java_server: { address: "stray.gg" }, icon_url: icon });
    if (url === icon) return new Response("image", { headers: { "Content-Type": "image/webp" } });
    return new Response(null, { status: 503 });
  });
  const api = providers(new AbortController().signal);
  const backup = await api.icon("as.stray.gg", "data:image/png;base64,iVBORw==");
  assert.equal(backup.type, "image/png");
  assert.equal(await api.icon("unlisted.example"), null);
  assert.equal(fetch.mock.callCount(), 2);
  const result = await api.icon("as.stray.gg");
  assert.equal(await result.text(), "image");
  assert.equal(fetch.mock.callCount(), 5);
});

test("directory keeps SRV names and custom ports", () => {
  const [server] = parse(
    "## Premium\n| play.example.com:24444<br>alt.example.com:32123<br>srv.example.com | SG | - | - | - |",
  );
  assert.equal(server.ip, "play.example.com:24444");
  assert.deepEqual(
    server.routes.map((r) => r.ip),
    ["alt.example.com:32123", "srv.example.com"],
  );
});

const observed = (offset) => new Date(Date.now() + offset).toISOString();
const fallback = (n = 7) =>
  Response.json({
    online: true,
    players: { online: n },
    expires_at: Date.now() + 60000,
    retrieved_at: Date.now() - 2000,
  });

for (const newer of [true, false]) {
  test(
    "fallback is immediate and a " + (newer ? "newer" : "older") + " primary count is handled",
    async (t) => {
      let finish;
      const delay = new Promise((resolve) => {
        finish = resolve;
      });
      const calls = t.mock.method(globalThis, "fetch", async (url, _opts) => {
        if (url.includes("api.mcstatus.io")) return fallback();
        if (url.includes("mcapi.tr")) return new Response(null, { status: 404 });
        await delay;
        return Response.json({
          verdict: "online",
          players: { online: 0 },
          observedAt: observed(newer ? -100 : -10000),
          validUntil: observed(30000),
        });
      });
      const updates = [];
      const result = await lookup("play.example.com:24444", { update: (r) => updates.push(r.players) });
      assert.equal(result.players, 7);
      assert.equal(calls.mock.callCount(), 3);
      const [url, options] = calls.mock.calls.find((c) => c.arguments[0].includes("mcapi.tr")).arguments;
      assert.equal(options.method, "HEAD");
      assert.equal(
        url,
        "https://mcapi.tr/api/v1/simple/play.example.com%3A24444?edition=java&timeout=4",
      );
      finish();
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(updates, newer ? [7, 0] : [7]);
    },
  );
}

test("a fast online response shows before a count and icon arrive", async (t) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(url);
    if (url.includes("/simple/")) return new Response(null);
    await gate;
    if (url.includes("api.mcstatus.io")) return fallback();
    if (url.includes("dynamic"))
      return new Response("icon", { headers: { "Content-Type": "image/webp" } });
    return Response.json({ verdict: "online", players: { online: 25 }, validUntil: observed(-500) });
  });
  let loaded;
  const icon = new Promise((resolve) => {
    loaded = resolve;
  });
  const values = [];
  const result = await lookup("example.com", { update: (r) => values.push(r.players), onIcon: loaded });
  assert.equal(result.online, true);
  assert.equal(result.players, null);
  assert.equal(urls.length, 4);
  assert.ok(
    urls.includes("https://mcapi.tr/api/v1/icon/dynamic?address=example.com&size=64&format=webp"),
  );
  release();
  await icon;
  assert.deepEqual(values, [null, 7]);
});

test("routes only query status providers, with offline and unavailable distinguished", async (t) => {
  const calls = t.mock.method(
    globalThis,
    "fetch",
    async (url) => new Response(null, { status: url.includes("/simple/") ? 404 : 503 }),
  );
  assert.equal((await lookup("route.example.com", { route: true })).online, false);
  assert.equal(calls.mock.callCount(), 2);
  calls.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal(await lookup("route.example.com", { route: true }), null);
});

test("Wiki additions, edits and removals feed the registry without rewriting Markdown", () => {
  const first = "## Premium Servers\n| ⭐ Play.example.com | 🇸🇬 | ✅ | ❌ | ❔ |";
  const next = "## Cracked Servers\n| new.example.com | JP | - | ✅ | ❌ |";
  const rows = readDirectoryMarkdown(first + "\n" + next);
  assert.deepEqual(rows[0], {
    type: "premium",
    ip: "play.example.com",
    top: true,
    region: "SG",
    duels: 1,
    ffa: 0,
    sandbox: "l",
    note: "",
    routes: [],
  });
  assert.deepEqual(readDirectoryMarkdown(next), [rows[1]]);
  assert.equal(readDirectoryMarkdown(next.replace("JP", "KR"))[0].region, "KR");
  assert.throws(() => readDirectoryMarkdown(first + "\n| broken | SG |"));
});

test("six workers cover every server with stable output order", async () => {
  const names = Array.from({ length: 21 }, (_, i) => String(i));
  let parallel = 0,
    peak = 0;
  const results = await pool(names, async (ip) => {
    peak = Math.max(peak, ++parallel);
    await new Promise((resolve) => setImmediate(resolve));
    parallel--;
    return ip;
  });
  assert.equal(peak, 6);
  assert.deepEqual(results, names);
});

test("newest valid count wins, outages preserve it and offline clears it", () => {
  const sample = (value, time, until, source) => ({ value, time, until, source });
  const row = merge(
    "play.example.com",
    undefined,
    {
      status: sample(true, 100, 150, "mcapi.tr"),
      players: sample(0, 101, 160, "minecraftstatus.com"),
    },
    { players: sample(4, 95, 145, "mcstatus.io") },
    110,
  );
  assert.equal(row.players_online, 0);
  assert.equal(row.players_provider, "minecraftstatus.com");
  const saved = merge(
    row.address,
    row,
    { players: sample(9, 155, 159, "minecraftstatus.com") },
    {},
    170,
  );
  assert.equal(saved.players_online, 0);
  assert.equal(cachedStatus(saved).expiresAt, 160);
  const offline = merge(row.address, saved, { status: sample(false, 180, 240, "mcapi.tr") }, {}, 190);
  assert.equal(offline.online, false);
  assert.equal(offline.players_online, null);
});

test("one public read loads the directory and ignores unrelated icon hosts", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).origin, project);
    assert.equal(new URL(url).pathname, "/rest/v1/server_status");
    assert.match(options.headers.apikey, /^sb_publishable_/);
    return Response.json([
      {
        address: "server.example",
        online: true,
        players_online: 0,
        icon_url: "https://other.example/icon.png",
      },
    ]);
  });
  const rows = await readDirectory();
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(cachedStatus(rows[0]).players, 0);
  assert.equal(cachedStatus(rows[0]).icon, null);
});

test("count expiry is independent of an earlier status deadline", () => {
  const row = {
    online: true,
    players_online: 0,
    status_expires_at: observed(-2000),
    players_expires_at: observed(25000),
  };
  const result = cachedStatus(row);
  assert.ok(result.statusUntil < Date.now());
  assert.equal(result.expiresAt, Date.parse(row.players_expires_at));
  assert.equal(result.players, 0);
});
test("registry rejects duplicate hosts, invalid ports and duplicate routes", async () => {
  const { directory } = await import("../../src/shared/directory.ts");
  const [s] = servers;
  for (const rows of [
    [s, s],
    [{ ...s, ip: "test.example:65536" }],
    [{ ...s, routes: [{ ip: s.ip, label: "duplicate" }] }],
  ]) {
    assert.equal(directory.safeParse(rows).success, false);
  }
});
test("MCAPI offline replies count as successful backend status checks", async (t) => {
  const { providers } = await import("../../supabase/functions/refresh-servers/providers.ts");
  const calls = t.mock.method(
    globalThis,
    "fetch",
    async (url) => new Response(null, { status: url.includes("/simple/") ? 404 : 503 }),
  );
  const api = providers(new AbortController().signal, new Map());
  const { row } = await api.check("offline.example");
  const [url, options] = calls.mock.calls.find((c) => c.arguments[0].includes("mcapi.tr")).arguments;
  assert.equal(options.method, "HEAD");
  assert.equal(new URL(url).searchParams.get("timeout"), "4");
  assert.equal(row.online, false);
});

test("backend honors persisted cooldowns and records new rate limits", async (t) => {
  const { providers } = await import("../../supabase/functions/refresh-servers/providers.ts");
  const calls = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
  );
  const blocked = new Map([["minecraftstatus.com", Date.now() + 10000]]);
  const api = providers(new AbortController().signal, blocked);
  await api.check("a.example");
  await api.check("b.example");
  assert.equal(calls.mock.callCount(), 2);
  for (const host of ["mcapi.tr", "api.mcstatus.io"]) {
    assert.ok(blocked.get(host) > Date.now() + 100000);
  }
});

test("provider limits count streamed bytes independently of Content-Length", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(3));
      controller.enqueue(new Uint8Array(2));
      controller.close();
    },
  });
  const response = new Response(stream, { headers: { "content-length": "1" } });
  await assert.rejects(limitedBody(response, 4).blob(), /too large/);
  assert.equal(await limitedBody(new Response("1234"), 4).text(), "1234");
});
