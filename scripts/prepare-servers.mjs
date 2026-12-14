import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { directory } from "../src/lib/directory.ts";

const servers = directory.parse(JSON.parse(readFileSync("servers.json", "utf8")));
const table = (type) => {
  const group = servers.filter((s) => s.type === type);
  const notes = group.some((s) => s.note);
  const header = type === "premium" ? "💎 Premium" : "🔓 Cracked";
  return [
    "## " + header + " Servers",
    "| Server IP | Region | Duels | FFA | Sandbox |" + (notes ? " Notes |" : ""),
    "|--------|---------|-------|-----|---------|" + (notes ? "-------|" : ""),
    ...group.map((s) => {
      let ip = (s.top ? "⭐ " : "") + s.ip;
      if (s.routes.length)
        ip =
          "<details><summary>" +
          ip +
          "</summary><br>**Alternative Routing**" +
          s.routes.map((r) => "<br>• `" + r.ip + "`" + (r.label ? " - " + r.label : "")).join("") +
          "</details>";
      const flag = [...s.region].map((c) => String.fromCodePoint(c.charCodeAt(0) + 127397)).join("");
      const modes = [s.duels, s.ffa, s.sandbox].map((v) =>
        v === null ? "`-`" : v === "l" ? "❔" : v ? "✅" : "❌",
      );
      return "| " + [ip, flag, ...modes, ...(notes ? [s.note] : [])].join(" | ") + " |";
    }),
  ].join("\n");
};
const old = readFileSync("README.md", "utf8").replaceAll("\r\n", "\n");
const md = old.replace(
  /## 💎 Premium Servers[\s\S]*?(?=---\n+## 🤝)/,
  () => table("premium") + "\n\n" + table("cracked") + "\n\n",
);
if (process.argv.includes("--check")) {
  if (old !== md) throw Error("Regenerate README with npm run backend:prepare");
} else writeFileSync("README.md", md);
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
