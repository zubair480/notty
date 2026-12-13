/**
 * Reads PharmCAT reporter JSON (`pharmcat_pipeline ... -reporterJson`, produced inside a smol microVM by
 * smol/pharmcat.sh) and reduces it to the gene calls the rules need. Server-side only (uses node:fs).
 *
 * Report shape (PharmCAT 3.3.0): `{ pharmcatVersion, genes: { [gene]: { geneSymbol, callSource,
 * sourceDiplotypes: [{ label, phenotypes }], recommendationDiplotypes: [{ label, phenotypes }] } } }`.
 * A gene PharmCAT could not call has `callSource: "NONE"`, label "Unknown/Unknown" and phenotype "No Result";
 * that is CYP2D6 for any plain VCF. Those come back with null diplotype and phenotype.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { GeneCall } from "./data";

export const PHARMCAT_VERSION = "3.3.0";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const uniq = (xs: string[]) => [...new Set(xs)];

const isGeneEntry = (v: unknown): v is Rec => isRec(v) && ("sourceDiplotypes" in v || "recommendationDiplotypes" in v || "callSource" in v);
const unknownLabel = (s: string) => /(^|\/)unknown(\/|$)/i.test(s);
const noResult = (s: string) => /^(no result|n\/a)$/i.test(s);

function labels(diplotypes: unknown): string[] {
  return uniq(list(diplotypes).flatMap((d) => (isRec(d) ? [str(d.label)] : [])).filter((s): s is string => !!s && !unknownLabel(s)));
}

function phenotypes(diplotypes: unknown): string[] {
  return uniq(
    list(diplotypes)
      .flatMap((d) => (isRec(d) ? list(d.phenotypes) : []))
      .map(str)
      .filter((s): s is string => !!s && !noResult(s)),
  );
}

function toCall(gene: string, entry: Rec, source: string): GeneCall {
  if (str(entry.callSource)?.toUpperCase() === "NONE") return { gene, diplotype: null, phenotype: null, source };
  const dips = labels(entry.sourceDiplotypes);
  const called = dips.length ? dips : labels(entry.recommendationDiplotypes);
  if (!called.length) return { gene, diplotype: null, phenotype: null, source };
  // Phenotype comes from the diplotype PharmCAT uses for recommendations, falling back to the matcher's.
  const rec = phenotypes(entry.recommendationDiplotypes);
  const phen = rec.length ? rec : phenotypes(entry.sourceDiplotypes);
  // More than one entry means PharmCAT could not settle on a single call; keep every candidate visible.
  return { gene, diplotype: called.join(" or "), phenotype: phen.length ? phen.join(" or ") : null, source };
}

/** Turn a PharmCAT report.json into one GeneCall per gene, sorted by gene. Throws if it is not a report. */
export function parsePharmcatReport(json: unknown): GeneCall[] {
  if (!isRec(json) || !isRec(json.genes)) throw new Error("Not a PharmCAT report: missing `genes`");
  const source = `pharmcat-${str(json.pharmcatVersion) ?? PHARMCAT_VERSION}`;
  const calls = new Map<string, GeneCall>();
  const add = (key: string, entry: Rec) => {
    const gene = str(entry.geneSymbol) ?? key;
    const call = toCall(gene, entry, source);
    const prev = calls.get(gene);
    if (!prev || (!prev.diplotype && call.diplotype)) calls.set(gene, call);
  };
  for (const [key, value] of Object.entries(json.genes)) {
    if (isGeneEntry(value)) add(key, value);
    // PharmCAT 2.x grouped genes by guideline source: { CPIC: { CYP2C19: {...} }, DPWG: {...} }.
    else if (isRec(value)) for (const [k, v] of Object.entries(value)) if (isGeneEntry(v)) add(k, v);
  }
  return [...calls.values()].sort((a, b) => a.gene.localeCompare(b.gene));
}

export function genotypePath(): string {
  return path.join(process.env.DATA_DIR ?? ".data", "pharmcat", "genotype.json");
}

/** The parsed genotype from the last real PharmCAT run, or undefined when there has been none. */
export function loadGenotype(): GeneCall[] | undefined {
  const file = genotypePath();
  if (!existsSync(file)) return undefined;
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(data)) return undefined;
    const calls = data.filter(
      (c): c is GeneCall =>
        isRec(c) &&
        typeof c.gene === "string" &&
        typeof c.source === "string" &&
        (c.diplotype === null || typeof c.diplotype === "string") &&
        (c.phenotype === null || typeof c.phenotype === "string"),
    );
    return calls.length ? calls : undefined;
  } catch {
    return undefined;
  }
}
