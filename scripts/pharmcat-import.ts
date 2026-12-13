// Parse the PharmCAT report that smol/pharmcat.sh left in <DATA_DIR>/pharmcat and write genotype.json next to it.
//   npx tsx scripts/pharmcat-import.ts [path/to/x.report.json]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { genotypePath, parsePharmcatReport } from "../lib/genomecare/pharmcat";

const out = genotypePath();
const dir = path.dirname(out);
const report = process.argv[2] ?? readdirSync(dir).filter((f) => f.endsWith(".report.json")).map((f) => path.join(dir, f))[0];
if (!report) {
  console.error(`No *.report.json in ${dir}. Run ./smol/pharmcat.sh <vcf> ${dir} first.`);
  process.exit(1);
}
const calls = parsePharmcatReport(JSON.parse(readFileSync(report, "utf8")));
writeFileSync(out, JSON.stringify(calls, null, 2) + "\n");
for (const c of calls) console.log(c.gene.padEnd(8), (c.diplotype ?? "not called").padEnd(50), c.phenotype ?? "-");
console.log(`${calls.length} genes (${calls.filter((c) => c.diplotype).length} called) from ${path.basename(report)} -> ${out}`);
