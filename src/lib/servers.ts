import { readFileSync } from "node:fs";
import { readDirectoryMarkdown } from "./directory.ts";

export const servers = readDirectoryMarkdown(readFileSync("README.md", "utf8"));
