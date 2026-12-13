// Run the GenomeCare billing dispute once from the terminal: npx tsx --env-file=.env scripts/gc-dispute.ts [--approve|--deny]
import { runDispute } from "../lib/genomecare/dispute";

const arg = process.argv[2];
const run = await runDispute({ autoApprove: arg === "--approve" ? true : arg === "--deny" ? false : undefined });
console.log(JSON.stringify({ id: run.id, status: run.status, traceId: run.traceId, result: run.result, steps: run.steps.map((s) => [s.tool, s.output]) }, null, 2));
process.exit(0);
