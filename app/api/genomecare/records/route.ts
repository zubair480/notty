import fs from "node:fs";
import path from "node:path";
import { retrieveRecords, loadRetrievedRecords } from "@/lib/genomecare/records";
import { config } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Connect the patient portal: a Notte browser logs in and reads medications and lab results. */
export async function POST() {
  try {
    return Response.json(await retrieveRecords());
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}

export async function GET() {
  return Response.json(loadRetrievedRecords() ?? null);
}

/** Disconnect: forget the retrieved copy (the app falls back to "not connected"). */
export async function DELETE() {
  fs.rmSync(path.resolve(config.dataDir, "records.json"), { force: true });
  return Response.json({ ok: true });
}
