// Render every card that has data, without sending anything: npx tsx --env-file-if-exists=.env scripts/gc-cards.ts [outDir]
import fs from "node:fs";
import path from "node:path";
import { cardHtml, evaluateCard } from "../lib/genomecare/visual/cards";
import { renderCards } from "../lib/genomecare/visual/render";
import * as C from "../lib/genomecare/visual/cards";

const out = path.resolve(process.argv[2] ?? ".data/visual/preview");
fs.mkdirSync(out, { recursive: true });
const kinds = ["genetic_profile", "interaction_report", "lab_results", "prescription_summary", "task_progress", "receipt", "billing_comparison"] as const;
const built = kinds.map((k) => ({ k, b: (C as unknown as { __builders: Record<string, () => { data: unknown; expected: string[]; allowedNumbers: string[] } | undefined> }).__builders[k]() }));
const cards = [];
const checks = new Map<string, { expected: string[]; allowedNumbers: string[] }>();
for (const { k, b } of built) {
  if (!b) { console.log(k, "-> no data"); continue; }
  const id = k.replace(/_/g, "-");
  checks.set(id, b);
  cards.push({ id, html: await cardHtml(k, b.data), width: 390 });
}
const run = await renderCards(cards);
for (const c of run.cards) {
  fs.writeFileSync(path.join(out, `${c.id}.png`), c.png);
  const ev = evaluateCard(c.text, checks.get(c.id)!.expected, checks.get(c.id)!.allowedNumbers);
  console.log(c.id, `${c.widthPx}x${c.heightPx}`, ev.ok ? "picture matches records" : "MISMATCH", `${ev.found}/${ev.expected}`, ev.missing.length ? "missing: " + ev.missing.join(" | ") : "", ev.unexpectedNumbers.length ? "unexpected: " + ev.unexpectedNumbers.join(",") : "");
}
console.log("rendered in", run.seconds, "s", run.environment.kind, run.environment.image, "blocked", run.blockedRequests);
process.exit(0);
