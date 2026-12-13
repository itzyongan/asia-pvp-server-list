import {readFileSync, writeFileSync} from "node:fs";
import {parse} from "../src/lib/parse.ts";

const servers = parse(readFileSync("README.md","utf8"));
const addresses = [...new Set(servers.map(s=>s.ip))];
if(!addresses.length || addresses.some(ip => !/^[a-z0-9.-]+(:[0-9]{1,5})?$/i.test(ip))){
  throw new Error("Check the Java server addresses in README.md");
}
writeFileSync("supabase/functions/refresh-servers/addresses.json", JSON.stringify(addresses,null,2)+"\n");
console.log("Prepared",addresses.length,"Java servers");
