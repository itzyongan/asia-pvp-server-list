import { mkdirSync, writeFileSync } from "node:fs";
import { servers } from "../src/lib/servers.ts";

mkdirSync("supabase/.temp", { recursive: true });
const sqlValue = (value) =>
  "convert_from(decode('" + Buffer.from(value).toString("hex") + "','hex'),'UTF8')";
let sql = "select directory_private.sync_servers(" + sqlValue(JSON.stringify(servers)) + "::jsonb);";
if (process.argv.includes("--submission")) {
  const { issue } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  if (!Number.isSafeInteger(issue.number) || !issue.title.startsWith("[Server]"))
    throw Error("Expected server issue");
  sql =
    "insert into public.server_submissions(issue,description) values (" +
    issue.number +
    "," +
    sqlValue(issue.body ?? "") +
    ") on conflict do nothing;";
}
writeFileSync("supabase/.temp/directory.sql", sql);
console.log("Validated", servers.length, "Java servers");
