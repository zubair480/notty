import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./data";
import { carrierPolarity } from "./guideline";
// genome_processing: turn the benchmark's free-text genotype into structured facts. Deterministic, no model call.
// It only restates what the string says (rsIDs, alleles, zygosity, named star alleles, HLA status, copy number).
// It does not map rsIDs to star alleles: that interpretation is left to the model with the guideline text.

export type Variant = { rsid: string; alleles: string[]; zygosity: "heterozygous" | "homozygous" | "hemizygous" | "unknown" };

export type GenomeFacts = {
  gene: string;
  variants: Variant[];
  starAlleles: string[];
  hla: { allele: string; status: "positive" | "negative" } | null;
  copyNumber: string | null;
  allReference: boolean;
  otherVariants: string[];
  notes: string[];
  interpretable: boolean;
  pharmcat: string;
};

export const PHARMCAT_NOTE = "PharmCAT not applicable: the case supplies no raw genomic file";

const ALLELE = String.raw`(?:TA\d|[ACGT])`;

export function processGenotype(gene: string, genotype: string): GenomeFacts {
  const g = genotype.trim();
  const notes: string[] = [];
  const variants: Variant[] = [];

  const re = new RegExp(String.raw`(rs\d+)(?:\s+(${ALLELE})(?:\s*/\s*(${ALLELE}))?)?([^+;\[]*)`, "g");
  for (let m = re.exec(g); m; m = re.exec(g)) {
    const [, rsid, a, b, rest = ""] = m;
    if (variants.some((v) => v.rsid === rsid)) continue;
    const alleles = [a, b].filter(Boolean) as string[];
    const ctx = rest.toLowerCase();
    let zygosity: Variant["zygosity"] = "unknown";
    if (/\bor\b/.test(ctx)) {
      zygosity = "unknown";
      notes.push(`${rsid}: more than one genotype is described`);
    } else if (/hemizyg/.test(ctx)) zygosity = "hemizygous";
    else if (/heterozyg/.test(ctx)) zygosity = "heterozygous";
    else if (/homozyg/.test(ctx)) zygosity = "homozygous";
    else if (/in cis|haplotype/.test(ctx)) zygosity = "unknown";
    else if (alleles.length === 2) zygosity = alleles[0] === alleles[1] ? "homozygous" : "heterozygous";
    else if (alleles.length === 1) zygosity = "hemizygous";
    if (/reference|no risk allele/.test(ctx)) notes.push(`${rsid}: stated as reference`);
    variants.push({ rsid, alleles, zygosity });
  }

  const hlaM = /typing\s+(positive|negative)\s+for\s+(\*\d+:\d+)/i.exec(g);
  const hlaGene = /^(HLA-[A-Z0-9]+)/i.exec(gene)?.[1];
  const hla = hlaM ? { allele: `${hlaGene ?? "HLA"}${hlaM[2]}`, status: hlaM[1].toLowerCase() as "positive" | "negative" } : null;

  const withoutHla = g.replace(/\*\d+:\d+/g, " ");
  const starAlleles = [...new Set(withoutHla.match(/\*\d+[A-Z]?(?:x(?:N|\d+))?/g) ?? [])];

  let copyNumber: string | null = null;
  if (/duplication|x\s?N\b|multiplication/i.test(g)) copyNumber = "duplication (gene copy number above two)";
  else if (/whole[- ]gene deletion|\bdeletion detected\b|\*5\b/.test(g)) copyNumber = "deletion";
  if (/copy[- ]number assay/i.test(g) && copyNumber) notes.push("structural variant reported by a copy-number assay, not by an SNV");

  const allReference = /\ball\b.*\b(reference|wild[- ]?type)\b/i.test(g) || /^no (pathogenic|risk) variant/i.test(g);
  const otherVariants = [...new Set([...(g.match(/\bm\.\d+[ACGT](?:>[ACGT])?/g) ?? []), ...(g.match(/\b[cp]\.[A-Za-z0-9>_]+/g) ?? []), ...(g.match(/\b(?:F508del|G551D)\b/g) ?? [])])];
  if (/no pathogenic variant|no variant\b|no risk allele|no deficiency variants/i.test(g)) notes.push("stated as carrying no variant");
  if (/forward-genomic/i.test(g)) notes.push("alleles are reported on the forward genomic strand");
  if (/minus strand/i.test(g)) notes.push("gene is on the minus strand");
  if (/in cis/i.test(g)) notes.push("variants are reported in cis (one haplotype)");

  const interpretable = variants.length > 0 || starAlleles.length > 0 || hla !== null || copyNumber !== null || allReference || otherVariants.length > 0 || /mutation|variant/i.test(g);
  return { gene, variants, starAlleles, hla, copyNumber, allReference, otherVariants, notes, interpretable, pharmcat: PHARMCAT_NOTE };
}

/** One line for span notes and the row's stage note. */
export function summariseFacts(f: GenomeFacts): string {
  const parts: string[] = [];
  if (f.variants.length) parts.push(f.variants.map((v) => `${v.rsid} ${v.alleles.join("/") || "?"} ${v.zygosity}`).join("; "));
  if (f.starAlleles.length) parts.push(`star alleles ${f.starAlleles.join(", ")}`);
  if (f.hla) parts.push(`${f.hla.allele} ${f.hla.status}`);
  if (f.copyNumber) parts.push(`copy number: ${f.copyNumber}`);
  if (f.allReference) parts.push("all tested positions reference");
  if (f.otherVariants.length) parts.push(f.otherVariants.join(", "));
  if (!f.interpretable) parts.push("genotype could not be interpreted");
  return `${parts.join(" | ")}. ${f.pharmcat}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Deterministic genotype -> diplotype -> phenotype, from PharmCAT's published allele definitions.
// The index is generated by scripts/gc-build-allele-index.ts (see bench/agx/public/pharmcat-definitions/README.md).
// When there is no unambiguous match this returns confidence "none" and the caller changes nothing: never a guess.
// ---------------------------------------------------------------------------------------------------------------

type GeneIndex = {
  reference: string | null;
  defaultAllele: string | null;
  variants: Record<string, { position: number; ref: string; alts: string[]; alleles: [string, string, number][] }>;
  functions: Record<string, [string | null, string | null]>;
  lookupKeys: Record<string, string>;
  phenotypes: Record<string, [string, string | null]>;
};
export type AlleleIndex = { version: string; tag: string; commit: string; licence: string; genes: Record<string, GeneIndex> };

export type GenotypeCall = {
  diplotype: string | null;
  phenotype: string | null;
  activityScore?: string;
  source: string;
  confidence: "definition_match" | "stated_in_input" | "none";
  rsids: string[];
  evidenceId: string | null;
  note: string;
};

export const ALLELE_INDEX_PATH = path.join(REPO_ROOT, "bench", "agx", "public", "pharmcat-definitions", "index.json");
let indexCache: AlleleIndex | null | undefined;
export function loadAlleleIndex(): AlleleIndex | null {
  if (indexCache === undefined) {
    try {
      indexCache = JSON.parse(fs.readFileSync(ALLELE_INDEX_PATH, "utf8")) as AlleleIndex;
    } catch {
      indexCache = null;
    }
  }
  return indexCache;
}

const IUPAC: Record<string, string> = { A: "A", C: "C", G: "G", T: "T", R: "AG", Y: "CT", S: "CG", W: "AT", K: "GT", M: "AC", B: "CGT", D: "AGT", H: "ACT", V: "ACG", N: "ACGT" };
const COMPLEMENT: Record<string, string> = { A: "T", T: "A", C: "G", G: "C" };
const baseMatches = (definition: string, base: string) => (IUPAC[definition] ?? definition).includes(base) && definition.length === 1;

const alleleOrder = (name: string) => {
  const m = /^\*(\d+)/.exec(name);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
};

export function callGenotype(facts: GenomeFacts, genotype: string, index: AlleleIndex | null = loadAlleleIndex()): GenotypeCall {
  const source = `pharmcat-definitions-${index?.version ?? "unavailable"}`;
  const none = (note: string): GenotypeCall => ({ diplotype: null, phenotype: null, source, confidence: "none", rsids: [], evidenceId: null, note });
  // HLA genes are not in PharmCAT. If the case itself states carrier status for this allele in plain words, repeat it.
  if (/^HLA-/i.test(facts.gene)) {
    const stated = facts.hla && facts.gene.toUpperCase().endsWith(facts.hla.allele.replace(/^HLA-?[A-Z0-9]*/i, "").toUpperCase()) ? facts.hla.status : carrierPolarity(genotype, facts.gene);
    if (!stated || /\bor\b/i.test(genotype)) return none(`${facts.gene} is not a PharmCAT gene and the case does not state carrier status for it in words`);
    return { diplotype: null, phenotype: `${facts.gene} ${stated === "positive" ? "positive (carrier)" : "negative (non-carrier)"}`, source: "case input", confidence: "stated_in_input", rsids: [], evidenceId: null, note: `carrier status stated in the case: ${stated}` };
  }
  if (!index) return none("allele definition index not found");
  const g = index.genes[facts.gene];
  if (!g) return none(`${facts.gene} has no PharmCAT allele definition`);
  if (!g.defaultAllele) return none("no reference allele in the definition");
  if (facts.hla) return none("HLA carrier status, not a star-allele genotype");
  if (facts.copyNumber) return none("copy-number / structural variant: not callable from a single position");

  const notes: string[] = [];
  const forwardStated = /forward-genomic/i.test(genotype);
  /** per variant: the two forward-strand bases */
  const observed: { rsid: string; bases: string[]; ref: string }[] = [];
  if (!facts.variants.length) {
    if (!facts.allReference) return none("no rsID genotype in the case");
    notes.push("case states all tested positions are reference");
  }
  for (const v of facts.variants) {
    const d = g.variants[v.rsid];
    if (!d) return none(`${v.rsid} is not a defining position of ${facts.gene} in PharmCAT`);
    if (v.zygosity === "unknown" || v.alleles.length !== 2) return none(`${v.rsid}: genotype not stated as two bases with a single zygosity`);
    if (v.alleles.some((a) => !COMPLEMENT[a])) return none(`${v.rsid}: alleles are not single bases`);
    if ((v.zygosity === "heterozygous") !== (v.alleles[0] !== v.alleles[1])) return none(`${v.rsid}: stated zygosity disagrees with the bases`);
    const valid = new Set([d.ref, ...d.alts]);
    const comp = v.alleles.map((a) => COMPLEMENT[a]);
    const fwdOk = v.alleles.every((a) => valid.has(a));
    const compOk = comp.every((a) => valid.has(a));
    let bases: string[];
    if (fwdOk && compOk && !forwardStated && [...v.alleles].sort().join() !== [...comp].sort().join()) return none(`${v.rsid}: bases fit both strands (${d.ref}>${d.alts.join("/")}) and the case does not say which`);
    if (fwdOk) bases = v.alleles;
    else if (compOk) {
      bases = comp;
      notes.push(`${v.rsid}: case bases ${v.alleles.join("/")} read as the complement ${comp.join("/")} (PharmCAT definitions are on the forward genomic strand, ${d.ref}>${d.alts.join("/")})`);
    } else return none(`${v.rsid}: bases ${v.alleles.join("/")} match neither strand of the definition (${d.ref}>${d.alts.join("/")})`);
    observed.push({ rsid: v.rsid, bases, ref: d.ref });
  }

  const het = observed.filter((o) => o.bases[0] !== o.bases[1]);
  if (het.some((o) => !o.bases.includes(o.ref))) return none("two different variant bases at one position");
  const homAlt = observed.filter((o) => o.bases[0] === o.bases[1] && o.bases[0] !== o.ref);
  if (het.length > 1) return none("more than one heterozygous position: phase is unknown");

  const alleleFor = (obs: { rsid: string; base: string }[]): string | null => {
    if (!obs.length) return g.defaultAllele;
    const names = g.variants[obs[0].rsid].alleles.map((a) => a[0]);
    let best: { name: string; extra: number }[] = [];
    for (const name of new Set(names)) {
      let size = 0;
      const all = obs.every((o) => {
        const e = g.variants[o.rsid].alleles.find((a) => a[0] === name && baseMatches(a[1], o.base));
        if (e) size = e[2];
        return Boolean(e);
      });
      if (!all) continue;
      const extra = size - obs.length;
      if (!best.length || extra < best[0].extra) best = [{ name, extra }];
      else if (extra === best[0].extra) best.push({ name, extra });
    }
    if (best.length !== 1) return null;
    if (best[0].extra > 0) notes.push(`${best[0].name} has ${best[0].extra} further defining position(s) the case does not report`);
    return best[0].name;
  };
  const shared = homAlt.map((o) => ({ rsid: o.rsid, base: o.bases[0] }));
  const a = alleleFor(shared);
  const b = alleleFor([...shared, ...het.map((o) => ({ rsid: o.rsid, base: o.bases.find((x) => x !== o.ref)! }))]);
  if (!a || !b) return none("no single named allele fits the reported variant(s)");

  const pair = [a, b].sort((x, y) => (x === g.defaultAllele ? -1 : y === g.defaultAllele ? 1 : alleleOrder(x) - alleleOrder(y)));
  const diplotype = pair.join("/");
  const ka = g.lookupKeys[a];
  const kb = g.lookupKeys[b];
  const ph = ka != null && kb != null ? g.phenotypes[[ka, kb].sort().join("|")] : undefined;
  if (!ph) return none(`diplotype ${diplotype} called, but PharmCAT has no phenotype mapping for it`);
  const rsids = observed.map((o) => o.rsid);
  if (g.defaultAllele !== g.reference && pair.includes(g.defaultAllele)) notes.push(`no-variant allele reported as ${g.defaultAllele} (PharmCAT's reference sequence is ${g.reference})`);
  return {
    diplotype,
    phenotype: ph[0],
    ...(ph[1] != null ? { activityScore: ph[1] } : {}),
    source,
    confidence: "definition_match",
    rsids,
    evidenceId: `pharmcat-def:${facts.gene}:${rsids.join("+") || "reference"}`,
    note: [`${diplotype} (${[a, b].map((n) => g.functions[n]?.[0] ?? "function n/a").join(" + ")}) -> ${ph[0]}`, ...new Set(notes)].join("; "),
  };
}

/** The gene's no-variant diplotype in the allele definitions (e.g. "*1/*1"), or null when the gene has none. */
export function referenceDiplotype(gene: string, index: AlleleIndex | null = loadAlleleIndex()): string | null {
  const d = index?.genes[gene]?.defaultAllele;
  return d ? `${d}/${d}` : null;
}
