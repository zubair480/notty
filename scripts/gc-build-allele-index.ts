// Builds bench/agx/public/pharmcat-definitions/index.json from PharmCAT's published definition files.
//
//   npx tsx scripts/gc-build-allele-index.ts [--tag v3.3.0] [--cache <dir>]
//
// Source: https://github.com/PharmGKB/PharmCAT (MPL-2.0)
//   src/main/resources/org/pharmgkb/pharmcat/definition/alleles/<GENE>_translation.json  (allele definitions)
//   src/main/resources/org/pharmgkb/pharmcat/phenotype/<GENE>.json                        (function, activity, phenotype)
// Nothing in the index is hand-written: every allele, function and phenotype comes from those files.
// The raw files are large (RYR1's phenotype file is ~21 MB) so only the compact index is kept in the repo.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "PharmGKB/PharmCAT";
const RES = "src/main/resources/org/pharmgkb/pharmcat";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "bench", "agx", "public", "pharmcat-definitions");

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const TAG = arg("tag", "v3.3.0");
const CACHE = arg("cache", path.join(os.tmpdir(), `pharmcat-definitions-${TAG}`));
const UA = { "User-Agent": "allele-index-builder" };

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
async function cached(rel: string): Promise<any> {
  const p = path.join(CACHE, rel.replace(/\//g, "__"));
  if (!fs.existsSync(p)) {
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/${TAG}/${RES}/${rel}`, { headers: UA });
    if (!r.ok) throw new Error(`${r.status} ${rel}`);
    fs.writeFileSync(p, Buffer.from(await r.arrayBuffer()));
  }
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

type DefVariant = { position: number; rsid: string | null; ref: string; alts: string[] };
type DefAllele = { name: string; alleles: (string | null)[]; reference: boolean; structuralVariant: boolean };

async function main() {
  fs.mkdirSync(CACHE, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const commit = (await getJson(`https://api.github.com/repos/${REPO}/commits/${TAG}`)).sha as string;
  const tree = (await getJson(`https://api.github.com/repos/${REPO}/git/trees/${commit}?recursive=1`)).tree as { path: string }[];
  const defFiles = tree.map((t) => t.path).filter((p) => p.startsWith(`${RES}/definition/alleles/`) && p.endsWith("_translation.json"));
  const phenoFiles = new Set(tree.map((t) => t.path).filter((p) => /\/phenotype\/[^/]+\.json$/.test(p) && p.startsWith(`${RES}/phenotype/`)).map((p) => path.basename(p, ".json")));

  const genes: Record<string, unknown> = {};
  const summary: string[] = [];
  for (const f of defFiles.sort()) {
    const gene = path.basename(f).replace("_translation.json", "");
    const def = await cached(`definition/alleles/${gene}_translation.json`);
    const variants = def.variants as DefVariant[];
    const named = def.namedAlleles as DefAllele[];
    const reference = named.find((a) => a.reference)?.name ?? null;
    // The allele reported when no variant is seen: *1 where PharmCAT defines one, else PharmCAT's reference allele.
    const defaultAllele = named.some((a) => a.name === "*1") ? "*1" : reference;

    const byRsid: Record<string, { position: number; ref: string; alts: string[]; alleles: [string, string, number][] }> = {};
    variants.forEach((v, i) => {
      if (!v.rsid) return;
      const alleles: [string, string, number][] = [];
      for (const a of named) {
        const base = a.alleles[i];
        if (a.reference || a.structuralVariant || base == null) continue;
        alleles.push([a.name, base, a.alleles.filter((x) => x != null).length]); // name, base at this position, number of defining positions
      }
      byRsid[v.rsid] = { position: v.position, ref: v.ref, alts: v.alts, alleles };
    });

    let functions: Record<string, [string | null, string | null]> = {};
    let phenotypes: Record<string, [string, string | null]> = {};
    let conflicts = 0;
    let phenotypeVersion: string | null = null;
    if (phenoFiles.has(gene)) {
      const ph = await cached(`phenotype/${gene}.json`);
      phenotypeVersion = ph.version ?? null;
      const lookup = new Map<string, string>();
      for (const a of ph.namedAlleles as { name: string; activityValue: string | null; functionValue: string | null; lookupKey: string | null }[]) {
        functions[a.name] = [a.functionValue, a.activityValue];
        if (a.lookupKey != null) lookup.set(a.name, a.lookupKey);
      }
      // PharmCAT lists every diplotype. Two alleles' lookup keys decide the phenotype, so the list is stored as
      // (sorted key pair) -> [phenotype, activity score]. Pairs that disagree anywhere in the list are dropped.
      const bad = new Set<string>();
      for (const d of ph.diplotypes as { diplotypekey: Record<string, number>; phenotype: string; generesult: string; activityScore: string | null }[]) {
        const names = Object.entries(d.diplotypekey).flatMap(([n, c]) => Array(c).fill(n) as string[]);
        if (names.length !== 2 || names.some((n) => !lookup.has(n))) continue;
        const key = names.map((n) => lookup.get(n)!).sort().join("|");
        const val: [string, string | null] = [d.phenotype ?? d.generesult, d.activityScore ?? null];
        const prev = phenotypes[key];
        if (prev && (prev[0] !== val[0] || prev[1] !== val[1])) bad.add(key);
        else phenotypes[key] = val;
      }
      for (const k of bad) delete phenotypes[k];
      conflicts = bad.size;
      // keep only the function entries of alleles the definitions name
      const keep = new Set(named.map((a) => a.name));
      functions = Object.fromEntries(Object.entries(functions).filter(([n]) => keep.has(n)));
    }
    const lookupKeys = phenoFiles.has(gene) ? Object.fromEntries(((await cached(`phenotype/${gene}.json`)).namedAlleles as { name: string; lookupKey: string | null }[]).filter((a) => a.lookupKey != null && named.some((n) => n.name === a.name)).map((a) => [a.name, a.lookupKey])) : {};

    genes[gene] = { definitionVersion: def.version, phenotypeVersion, chromosome: def.chromosome, genomeBuild: def.genomeBuild, reference, defaultAllele, variants: byRsid, functions, lookupKeys, phenotypes };
    summary.push(`| ${gene} | ${Object.keys(byRsid).length} | ${named.length} | ${Object.keys(phenotypes).length} | ${conflicts} |`);
  }

  const index = { source: `https://github.com/${REPO}`, tag: TAG, version: TAG.replace(/^v/, ""), commit, licence: "MPL-2.0", generatedBy: "scripts/gc-build-allele-index.ts", genes };
  fs.writeFileSync(path.join(OUT_DIR, "index.json"), JSON.stringify(index) + "\n");
  fs.writeFileSync(
    path.join(OUT_DIR, "README.md"),
    `# PharmCAT allele definitions (compact index)

Generated by \`scripts/gc-build-allele-index.ts\`. Do not edit \`index.json\` by hand: rerun the script.

- Source: https://github.com/${REPO}
- Release tag: ${TAG} (commit ${commit})
- Licence: Mozilla Public License 2.0 (https://github.com/${REPO}/blob/${TAG}/LICENSE). The index is a derived, reduced copy of PharmCAT's data files and stays under MPL-2.0.
- Files read: \`${RES}/definition/alleles/<GENE>_translation.json\` and \`${RES}/phenotype/<GENE>.json\`

## What the index holds, per gene
- \`variants\`: rsID -> genome position (GRCh38), forward-strand \`ref\` and \`alts\`, and the named alleles that have a defining base at that position as \`[allele, base, number of defining positions]\`.
- \`reference\`: the allele PharmCAT marks as reference. \`defaultAllele\`: \`*1\` where PharmCAT defines one, else \`reference\` (the allele reported when no variant is seen).
- \`functions\`: allele -> \`[function, activity value]\`. \`lookupKeys\`: allele -> PharmCAT's phenotype lookup key.
- \`phenotypes\`: sorted pair of lookup keys -> \`[phenotype, activity score]\`, reduced from PharmCAT's diplotype list. Pairs that were not consistent across the list are left out (count in the last column below).

| Gene | rsIDs | named alleles | phenotype pairs | dropped pairs |
|---|---|---|---|---|
${summary.join("\n")}
`,
  );
  console.log(`wrote ${path.join(OUT_DIR, "index.json")} (${fs.statSync(path.join(OUT_DIR, "index.json")).size} bytes), ${Object.keys(genes).length} genes, PharmCAT ${TAG} @ ${commit}`);
}

main().catch((e) => {
  console.error("gc-build-allele-index failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
