import assert from "node:assert/strict";
import test from "node:test";
import { publishChecks } from "../../supabase/functions/refresh-servers/publish.ts";

const addresses = Array.from({ length: 30 }, (_, i) => "server" + i);
const check = async (address) => ({ row: { address } });

test("a fast round publishes all 30 checks in one request", async () => {
  const batches = [];
  const results = await publishChecks(addresses, check, async (rows) => {
    batches.push(rows.map((row) => row.address));
  });
  assert.deepEqual(batches, [addresses]);
  assert.deepEqual(
    results.map((result) => result.row.address),
    addresses,
  );
});

test("failed writes retry once and surface persistent errors", async () => {
  let attempts = 0;
  await assert.rejects(
    publishChecks(addresses, check, async (rows) => {
      attempts++;
      assert.equal(rows.length, addresses.length);
      throw Error("unavailable");
    }),
    /unavailable/,
  );
  assert.equal(attempts, 2);
});
