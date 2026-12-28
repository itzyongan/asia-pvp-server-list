import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

mkdirSync("supabase/.temp", { recursive: true });
const sqlValue = (value) =>
  "convert_from(decode('" + Buffer.from(value).toString("hex") + "','hex'),'UTF8')";
let sql;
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
} else {
  const { servers } = await import("../src/lib/servers.ts");
  sql = "select public.sync_published_directory(" + sqlValue(JSON.stringify(servers)) + "::jsonb);";
  console.log("Validated", servers.length, "Java servers");
}
writeFileSync("supabase/.temp/directory.sql", sql);
