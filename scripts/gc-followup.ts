// Run the medication follow-up once from the terminal: npx tsx --env-file=.env scripts/gc-followup.ts [--approve|--deny]
import { runFollowup } from "../lib/genomecare/followup";

const arg = process.argv[2];
const run = await runFollowup({ autoApprove: arg === "--approve" ? true : arg === "--deny" ? false : undefined });
const { preview, ...result } = (run.result ?? {}) as Record<string, unknown>;
console.log(JSON.stringify({ id: run.id, status: run.status, traceId: run.traceId, result, subject: (preview as { subject?: string } | undefined)?.subject, steps: run.steps.map((s) => [s.tool, s.output]) }, null, 1));
process.exit(0);
