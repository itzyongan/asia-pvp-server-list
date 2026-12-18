import { servers } from "../lib/servers";

export function GET() {
  return Response.json(servers);
}
