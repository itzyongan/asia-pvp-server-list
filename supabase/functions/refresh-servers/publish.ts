import { pool, type Row } from "./providers.ts";

// Flush slow rounds progressively without tying up provider workers on writes.
export async function publishChecks<T extends { row: Row }>(
  addresses: string[],
  check: (ip: string) => Promise<T>,
  save: (rows: Row[]) => Promise<void>,
) {
  const pending: Row[] = [];
  const failed: Row[] = [];
  const writes: Promise<void>[] = [];
  function flush() {
    if (!pending.length) return;
    const batch = pending.splice(0);
    writes.push(
      save(batch).catch(() => {
        failed.push(...batch);
      }),
    );
  }
  const timer = setInterval(flush, 3000);
  try {
    return await pool(addresses, async (ip) => {
      const result = await check(ip);
      pending.push(result.row);
      return result;
    });
  } finally {
    clearInterval(timer);
    flush();
    await Promise.all(writes);
    if (failed.length) await save(failed);
  }
}
