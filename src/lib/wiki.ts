import { limitedBody } from "../../supabase/functions/refresh-servers/java.ts";
import { readDirectoryMarkdown } from "./directory.ts";

export const wikiUrl =
  "https://raw.githubusercontent.com/wiki/itzyongan/asia-pvp-server-list/Servers.md";

export async function loadWiki() {
  const response = await fetch(wikiUrl, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Error("Wiki unavailable: " + response.status);
  const items = readDirectoryMarkdown(await limitedBody(response).text());
  if (!items.some((s) => s.type === "premium") || !items.some((s) => s.type === "cracked"))
    throw Error("Incomplete wiki directory");
  return items;
}
