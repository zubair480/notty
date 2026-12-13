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
    if (/\bor\b/.test(ctx) && /heterozyg|homozyg|hemizyg|[acgt]\/[acgt]/.test(ctx)) {
      zygosity = "unknown";
      notes.push(`${rsid}: more than one genotype is described`);
    } else if (/hemizyg/.test(ctx)) zygosity = "hemizygous";
    else if (/heterozyg/.test(ctx)) zygosity = "heterozygous";
    else if (/homozyg/.test(ctx)) zygosity = "homozygous";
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
