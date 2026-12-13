import fs from "node:fs";
import path from "node:path";
import { config } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PharmCAT's own HTML report from the last run, shown as-is. Scripts are disabled by the sandbox policy. */
export async function GET() {
  const dir = path.resolve(config.dataDir, "pharmcat");
  const file = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith(".report.html")) : undefined;
  if (!file) return new Response("No PharmCAT report yet. Process the genome first.", { status: 404 });
  return new Response(fs.readFileSync(path.join(dir, file)), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:", "Cache-Control": "no-store" },
  });
}
