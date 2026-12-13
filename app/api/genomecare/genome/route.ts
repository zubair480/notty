import { runGenome } from "@/lib/genomecare/genome-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Process the genome now: PharmCAT in a fresh microVM. Returns as soon as the run has started. */
export async function POST() {
  const run = await new Promise((resolve, reject) => {
    runGenome({ onStart: resolve }).catch(reject);
  });
  return Response.json(run);
}
