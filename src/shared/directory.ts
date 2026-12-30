import { z } from "zod";
import { parse } from "./parse.ts";

const host = z
  .string()
  .max(259)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[1-9]\d{0,4})?$/,
  )
  .refine((ip) => Number(ip.split(":")[1] ?? 25565) <= 65535);
const mode = z.union([z.literal(0), z.literal(1), z.literal("l"), z.null()]);
const label = z
  .string()
  .max(100)
  .regex(/^[^<>|\r\n`]*$/);
export const directory = z
  .array(
    z
      .strictObject({
        ip: host,
        region: z.string().regex(/^[A-Z]{2}$/),
        type: z.enum(["premium", "cracked"]),
        top: z.boolean(),
        duels: mode,
        ffa: mode,
        sandbox: mode,
        note: label,
        routes: z.array(z.strictObject({ ip: host, label })),
      })
      .refine(
        (s) => new Set([s.ip, ...s.routes.map((r) => r.ip)]).size === s.routes.length + 1,
        "Duplicate route",
      ),
  )
  .min(1)
  .refine((rows) => new Set(rows.map((s) => s.ip)).size === rows.length, "Duplicate address");

export function readDirectoryMarkdown(markdown: string) {
  return directory.parse(parse(markdown));
}
