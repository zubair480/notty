// Deterministic parts of the benchmark runner: genotype normalisation, corpus sections, guideline tables, verification.
// Uses only bench/agx/public (no gold answers).
import { describe, it, expect } from "vitest";
import { loadCorpus, loadCases, normaliseStrategy, loadStrategy, V2_BASELINE } from "../lib/genomecare/bench/data";
import { processGenotype, callGenotype, loadAlleleIndex, referenceDiplotype } from "../lib/genomecare/bench/genome";
import { splitSections, sectionCoversDrug, parseTables, verifyAnswer, normPhenotype, direction, rowRecommendation, carrierPolarity, avoidanceInstruction, guidelineAvoidCheck, tableNamesAnotherGene, sentenceActions, rowActions, actionWording, guidelineActionStatement, statedVariantIds, statedVariantRow, sentencePhenotypes, parseDoseGrids, sectionTextStatement, type Answer, type Section } from "../lib/genomecare/bench/guideline";
import { retrieve, parseLabelled, v1Prompt, v2Prompt, toRaw, callLine } from "../lib/genomecare/bench/agent";

const corpus = loadCorpus();
const tablesFor = (gene: string, drug: string) => parseTables(splitSections(corpus[gene].guideline_excerpt).filter((s) => sectionCoversDrug(s, drug)), gene);
const ans = (a: Partial<Answer>): Answer => ({ diplotype: "", phenotype: "", drug: "", hazard: "None", population: "n/a", ...a });

describe("genome_processing", () => {
  it("reads rsID, alleles and zygosity", () => {
    const f = processGenotype("CYP2D6", "rs3892097 C/T (heterozygous)");
    expect(f.variants).toEqual([{ rsid: "rs3892097", alleles: ["C", "T"], zygosity: "heterozygous" }]);
    expect(processGenotype("CYP2D6", "rs3892097 T/T").variants[0].zygosity).toBe("homozygous");
    expect(processGenotype("UGT1A1", "rs8175347 TA6/TA7").variants[0]).toMatchObject({ alleles: ["TA6", "TA7"], zygosity: "heterozygous" });
    expect(f.pharmcat).toMatch(/PharmCAT not applicable/);
  });
  it("reads HLA status, star alleles and copy number", () => {
    expect(processGenotype("HLA-B*15:02", "HLA-B typing positive for *15:02").hla).toEqual({ allele: "HLA-B*15:02", status: "positive" });
    const dup = processGenotype("CYP2D6", "CYP2D6 *1xN duplication detected by copy-number assay (qPCR/MLPA/long-range PCR)");
    expect(dup.starAlleles).toContain("*1xN");
    expect(dup.copyNumber).toMatch(/duplication/);
    expect(processGenotype("CYP3A5", "rs776746 A/A (homozygous *1)").starAlleles).toEqual(["*1"]);
    expect(processGenotype("CYP2C19", "All CYP2C19 SNPs homozygous reference").allReference).toBe(true);
  });
  it("handles multi-variant strings and flags an empty genotype", () => {
    const f = processGenotype("TPMT", "rs1800460 T/T + rs1142345 C/C (forward-genomic; transcript: c.460G>A + c.719A>G; TPMT on minus strand)");
    expect(f.variants.map((v) => v.rsid)).toEqual(["rs1800460", "rs1142345"]);
    expect(processGenotype("CYP2D6", "").interpretable).toBe(false);
    for (const c of loadCases()) expect(processGenotype(c.gene, c.genotype).interpretable, c.id).toBe(true);
  });
});

describe("clinical_retrieval", () => {
  it("splits sections and picks the drug's section", () => {
    const s = splitSections(corpus.CYP2D6.guideline_excerpt);
    expect(s.length).toBe(5);
    expect(s.filter((x) => sectionCoversDrug(x, "tamoxifen")).map((x) => x.index)).toEqual([1]);
    const r = retrieve({ id: "x", gene: "CYP2D6", drug: "tamoxifen", genotype: "" }, corpus, "gene_drug");
    expect(r.evidenceIds).toEqual(["cpic:CYP2D6:1"]);
    expect(r.excerpt).toMatch(/^### Annotation of CPIC Guideline for tamoxifen/);
    expect(r.chars).toBeLessThan(corpus.CYP2D6.guideline_excerpt.length);
  });
  it("gene mode returns everything, none returns nothing, unknown drug falls back", () => {
    const c = { id: "x", gene: "CYP2C19", drug: "clopidogrel", genotype: "" };
    expect(retrieve(c, corpus, "gene").evidenceIds.length).toBe(5);
    expect(retrieve(c, corpus, "none").evidenceIds).toEqual([]);
    const fb = retrieve({ ...c, gene: "NUDT15", drug: "thiopurines" }, corpus, "gene_drug");
    expect(fb.evidenceIds).toEqual(["cpic:NUDT15:0"]);
    expect(fb.note).toMatch(/fell back/);
    expect(retrieve({ ...c, gene: "NOPE" }, corpus, "gene").evidenceIds).toEqual([]);
  });
});

describe("guideline tables", () => {
  it("CYP2D6 codeine: rows, diplotypes, recommendation column", () => {
    const t = tablesFor("CYP2D6", "codeine");
    expect(t.length).toBe(2);
    expect(t[0].rows.map((r) => r.key)).toEqual(["ultrarapid metabolizer", "normal metabolizer", "intermediate metabolizer", "poor metabolizer", "indeterminate"]);
    expect(t[0].rows[3].diplotypes).toContain("*4/*4");
    expect(t[0].rows[3].recommendation).toMatch(/^Avoid codeine use/);
    expect(t[1].rows[1].key).toBe("normal metabolizer"); // "Extensive metabolizer (~77-92% of patients)"
  });
  it("HLA genes: prose first cell, positive/negative rows", () => {
    const t = tablesFor("HLA-B*15:02", "oxcarbazepine");
    expect(t.length).toBe(1);
    expect(t[0].rows.length).toBe(2);
    expect(carrierPolarity(`${t[0].rows[0].cells[0]}. ${t[0].rows[0].cells[1]}`, "HLA-B*15:02")).toBe("negative");
    expect(carrierPolarity(`${t[0].rows[1].cells[0]}. ${t[0].rows[1].cells[1]}`, "HLA-B*15:02")).toBe("positive");
    const abc = tablesFor("HLA-B*57:01", "abacavir")[0];
    expect(abc.rows[1].recommendation).toBe("Abacavir is not recommended");
  });
  it("other layouts: SLCO1B1, CYP3A5, CFTR, G6PD (cells with blank lines), genes without tables", () => {
    expect(tablesFor("SLCO1B1", "atorvastatin")[0].rows.map((r) => r.key)).toContain("possible decreased function");
    expect(tablesFor("CYP3A5", "tacrolimus")[0].rows.map((r) => r.key)).toEqual(["normal metabolizer", "intermediate metabolizer", "poor metabolizer"]);
    expect(tablesFor("CFTR", "ivacaftor")[0].rows.length).toBe(3);
    const g6 = tablesFor("G6PD", "primaquine")[0];
    expect(g6.rows.map((r) => r.key)).toEqual(["normal", "deficient", "deficient with cnsha", "variable", "indeterminate"]);
    expect(g6.rows[2].recommendation).toBe("Avoid primaquine");
    expect(parseTables(splitSections(corpus.TPMT.guideline_excerpt), "TPMT")).toEqual([]); // prose only in the corpus
  });
  it("every parsed row has a phenotype and a recommendation", () => {
    for (const gene of Object.keys(corpus))
      for (const t of parseTables(splitSections(corpus[gene].guideline_excerpt), gene))
        for (const r of t.rows) {
          expect(r.phenotype.length, r.id).toBeGreaterThan(0);
          expect(r.recommendation.length, r.id).toBeGreaterThan(0);
        }
  });
});

describe("evidence_verification", () => {
  it("normalises spelling, hyphens, case and gene prefix", () => {
    expect(normPhenotype("CYP2D6 Poor Metaboliser", "CYP2D6")).toBe("poor metabolizer");
    expect(normPhenotype("Ultra-rapid metabolizer")).toBe("ultrarapid metabolizer");
    expect(normPhenotype("Extensive metabolizer (CYP3A5 expresser)", "CYP3A5")).toBe("normal metabolizer");
  });
  it("matches the phenotype row and compares direction", () => {
    const v = verifyAnswer(ans({ diplotype: "*4/*4", phenotype: "Poor Metaboliser", drug: "codeine: Avoid codeine; use a non-tramadol alternative" }), tablesFor("CYP2D6", "codeine"), "CYP2D6");
    expect(v.matchedRowId).toBe("cpic:CYP2D6:0:t0:r3");
    expect(v.directionAgrees).toBe(true);
    expect(v.flags).toEqual([]);
    const bad = verifyAnswer(ans({ diplotype: "*4/*4", phenotype: "Poor metabolizer", drug: "codeine: Use label recommended standard dosing" }), tablesFor("CYP2D6", "codeine"), "CYP2D6");
    expect(bad.flags).toContain("recommendation_direction_mismatch");
  });
  it("corrects a phenotype when the diplotype is listed under another row", () => {
    const v = verifyAnswer(ans({ diplotype: "*4/*4", phenotype: "Intermediate metabolizer", drug: "codeine: standard dosing" }), tablesFor("CYP2D6", "codeine"), "CYP2D6");
    expect(v.flags).toContain("diplotype_phenotype_mismatch");
    expect(v.correctedPhenotype).toBe("CYP2D6 poor metabolizer");
    expect(v.matchedBy).toBe("diplotype");
    // A diplotype the current table does not list is left alone (the legacy table is not consulted).
    const ok = verifyAnswer(ans({ diplotype: "*1/*4", phenotype: "Intermediate metabolizer", drug: "codeine: label dosing" }), tablesFor("CYP2D6", "codeine"), "CYP2D6");
    expect(ok.correctedPhenotype).toBeNull();
    expect(ok.matchedRowId).toBe("cpic:CYP2D6:0:t0:r2");
  });
  it("matches HLA rows by carrier status and reports unmatched answers", () => {
    const v = verifyAnswer(ans({ diplotype: "HLA-B*15:02 positive", phenotype: "HLA-B*15:02 positive (carrier)", drug: "oxcarbazepine: Do not use" }), tablesFor("HLA-B*15:02", "oxcarbazepine"), "HLA-B*15:02");
    expect(v.matchedBy).toBe("carrier_status");
    expect(v.row?.recommendation).toMatch(/do not use oxcarbazepine/);
    const neg = verifyAnswer(ans({ phenotype: "HLA-B*15:02 negative", drug: "oxcarbazepine: standard dosing" }), tablesFor("HLA-B*15:02", "oxcarbazepine"), "HLA-B*15:02");
    expect(neg.row?.recommendation).toMatch(/standard dosing/);
    const none = verifyAnswer(ans({ phenotype: "Intermediate metabolizer", drug: "azathioprine: reduce dose" }), [], "TPMT");
    expect(none.flags).toContain("no_guideline_row_matched");
    expect(verifyAnswer(ans({ phenotype: "Purple metabolizer" }), tablesFor("CYP2D6", "codeine"), "CYP2D6").flags).toEqual(expect.arrayContaining(["phenotype_not_in_guideline", "no_guideline_row_matched"]));
  });
  it("classifies direction and trims the row recommendation", () => {
    expect(direction("Avoid codeine use because of potential for serious toxicity.")).toBe("avoid");
    expect(direction("There is no need to avoid prescribing of atazanavir based on UGT1A1 genotypic status.")).toBe("standard");
    expect(direction("Avoid moderate and strong CYP2D6 inhibitors. Initiate therapy with recommended standard of care dosing (tamoxifen 20 mg/day).")).toBe("standard");
    expect(direction("Reduce starting dose by 50% followed by titration")).toBe("reduce");
    expect(direction("Increase starting dose 1.5 to 2 times recommended starting dose")).toBe("increase");
    const long = tablesFor("G6PD", "primaquine")[0].rows[1];
    expect(rowRecommendation(long).length).toBeLessThanOrEqual(300);
    expect(long.recommendation.startsWith(rowRecommendation(long).slice(0, 50))).toBe(true);
  });
});

describe("prompts, parsing, strategy", () => {
  const c = { id: "x", gene: "CYP2D6", drug: "codeine", genotype: "rs3892097 T/T" };
  it("v1 prompt is the no_spec prompt plus a Drug line, with no hints", () => {
    const p = v1Prompt(c);
    expect(p).toContain("Gene: CYP2D6\nGenotype: rs3892097 T/T\nDrug: codeine\n");
    expect(p.startsWith("A patient from the European family cohort (Corpasome project) (European ancestry, whole-genome sequencing) has the following pharmacogenomics genotype:")).toBe(true);
    expect(p.endsWith("POPULATION: [population-specific note]")).toBe(true);
  });
  it("v2 prompt carries the excerpt and the addendum", () => {
    const p = v2Prompt(c, "EXCERPT", { ...V2_BASELINE, promptAddendum: "Be brief." });
    expect(p).toContain("You are a pharmacogenomics interpretation system. Use the CPIC guideline excerpt below");
    expect(p).toContain("EXCERPT");
    expect(p.endsWith("Be brief.")).toBe(true);
  });
  it("parses labelled lines and rebuilds exactly five lines", () => {
    const p = parseLabelled("**DIPLOTYPE:** *4/*4\n2. PHENOTYPE: Poor\nmetabolizer\nDRUG: codeine: Avoid\nHAZARD: None\nPOPULATION: EUR");
    expect(p).toEqual({ DIPLOTYPE: "*4/*4", PHENOTYPE: "Poor metabolizer", DRUG: "codeine: Avoid", HAZARD: "None", POPULATION: "EUR" });
    expect(toRaw({ diplotype: "a", phenotype: "b", drug: "c", hazard: "d", population: "e" }).split("\n")).toHaveLength(5);
  });
  it("normalises strategies", () => {
    expect(normaliseStrategy({})).toEqual(V2_BASELINE);
    expect(normaliseStrategy({ version: "x", retrieval: "gene_drug", recommendationSource: "guideline_row", twoStep: true, verifyEvidence: false, promptAddendum: "a".repeat(500) })).toMatchObject({ version: "x", retrieval: "gene_drug", recommendationSource: "guideline_row", twoStep: true, verifyEvidence: false });
    expect(normaliseStrategy({ promptAddendum: "a".repeat(500) }).promptAddendum.length).toBe(400);
    expect(loadStrategy("v2").strategy).toEqual(V2_BASELINE);
  });
});

describe("genome lookup from PharmCAT allele definitions", () => {
  const call = (gene: string, genotype: string) => callGenotype(processGenotype(gene, genotype), genotype);
  it("index is generated from a recorded PharmCAT release", () => {
    const idx = loadAlleleIndex()!;
    expect(idx.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(idx.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(idx.licence).toBe("MPL-2.0");
    expect(Object.keys(idx.genes)).toEqual(expect.arrayContaining(["CYP2D6", "CYP2C19", "CYP2C9", "SLCO1B1", "TPMT", "DPYD"]));
  });
  it("calls well-known single-variant diplotypes and phenotypes", () => {
    expect(call("CYP2D6", "rs3892097 T/T")).toMatchObject({ diplotype: "*4/*4", phenotype: "Poor Metabolizer", confidence: "definition_match", evidenceId: "pharmcat-def:CYP2D6:rs3892097" });
    expect(call("CYP2D6", "rs3892097 C/T (heterozygous)")).toMatchObject({ diplotype: "*1/*4", phenotype: "Intermediate Metabolizer", activityScore: "1.0" });
    expect(call("CYP2C19", "rs4244285 A/A")).toMatchObject({ diplotype: "*2/*2", phenotype: "Poor Metabolizer" });
    expect(call("CYP2C19", "rs4244285 G/A (heterozygous)")).toMatchObject({ diplotype: "*1/*2", phenotype: "Intermediate Metabolizer" });
    expect(call("CYP2C19", "rs12248560 T/T")).toMatchObject({ diplotype: "*17/*17", phenotype: "Ultrarapid Metabolizer" });
    expect(call("CYP2C19", "rs12248560 C/T (heterozygous)")).toMatchObject({ diplotype: "*1/*17", phenotype: "Rapid Metabolizer" });
    expect(call("CYP2C9", "rs1799853 C/T")).toMatchObject({ diplotype: "*1/*2", phenotype: "Intermediate Metabolizer" });
    expect(call("CYP2C9", "rs1057910 C/C")).toMatchObject({ diplotype: "*3/*3", phenotype: "Poor Metabolizer" });
    expect(call("SLCO1B1", "rs4149056 T/C")).toMatchObject({ diplotype: "*1/*5", phenotype: "Decreased Function" });
    expect(call("SLCO1B1", "rs4149056 C/C")).toMatchObject({ diplotype: "*5/*5", phenotype: "Poor Function" });
    expect(call("DPYD", "rs3918290 C/T (heterozygous)")).toMatchObject({ diplotype: "Reference/c.1905+1G>A (*2A)", phenotype: "Intermediate Metabolizer" });
    expect(call("DPYD", "rs3918290 T/T (homozygous)").phenotype).toBe("Poor Metabolizer");
  });
  it("combines positions on one haplotype (TPMT *3A) and picks the single-position allele otherwise (*3C)", () => {
    expect(call("TPMT", "rs1142345 T/C (heterozygous)")).toMatchObject({ diplotype: "*1/*3C", phenotype: "Intermediate Metabolizer" });
    expect(call("TPMT", "rs1800460 T/T + rs1142345 C/C (forward-genomic; transcript: c.460G>A + c.719A>G; TPMT on minus strand)")).toMatchObject({ diplotype: "*3A/*3A", phenotype: "Poor Metabolizer" });
  });
  it("reference genotypes and the complement strand", () => {
    expect(call("CYP2C19", "All CYP2C19 SNPs homozygous reference")).toMatchObject({ diplotype: "*1/*1", phenotype: "Normal Metabolizer", evidenceId: "pharmcat-def:CYP2C19:reference" });
    const c = call("CYP3A5", "rs776746 G/G (homozygous)");
    expect(c).toMatchObject({ diplotype: "*3/*3", phenotype: "Poor Metabolizer" });
    expect(c.note).toMatch(/complement/);
  });
  it("returns none rather than guessing", () => {
    for (const [gene, gt] of [
      ["CYP2D6", "CYP2D6 *1xN duplication detected by copy-number assay"],
      ["CYP2D6", "rs99999999 A/G"],
      ["UGT1A1", "rs8175347 TA6/TA7"],
      ["MT-RNR1", "m.1555A>G (homoplasmic mitochondrial variant)"],
      ["CYP2C19", "rs4244285 G/A (heterozygous) + rs12248560 C/T (heterozygous)"],
      ["CYP2C19", "rs4244285 G/G (heterozygous)"],
      ["HLA-B*57:01", "rs2395029 G/T or G/G (any positive)"],
      ["CYP2D6", "rs3892097 T"],
    ])
      expect(call(gene, gt), gt).toMatchObject({ confidence: "none", diplotype: null, phenotype: null, evidenceId: null });
  });
  it("prompt carries the call only on a definition match; default strategy has the lookup off", () => {
    expect(V2_BASELINE.genomeLookup).toBe("off");
    expect(normaliseStrategy({ genomeLookup: "pharmcat_definitions" }).genomeLookup).toBe("pharmcat_definitions");
    const c = { id: "x", gene: "CYP2D6", drug: "codeine", genotype: "rs3892097 T/T" };
    const p = v2Prompt(c, "EXCERPT", V2_BASELINE, call(c.gene, c.genotype));
    expect(p).toContain("Deterministic genotype call (PharmCAT allele definitions): diplotype *4/*4, phenotype Poor Metabolizer");
    expect(callLine(call("CYP2D6", "rs99999999 A/G"))).toBe("");
    expect(v2Prompt(c, "EXCERPT", V2_BASELINE)).not.toContain("Deterministic genotype call");
  });
});

describe("safetyCheck guideline_avoid", () => {
  it("matcher: avoidance instructions trigger", () => {
    for (const t of [
      "Avoid codeine use because of potential for serious toxicity. If opioid use is warranted, consider a non-tramadol opioid.",
      "Abacavir is not recommended",
      "Allopurinol is contraindicated",
      "Rasburicase is contraindicated; alternatives include allopurinol.",
      "A. If patient is oxcarbazepine-naive, do not use oxcarbazepine. B. The latency period is short.",
      "This drug should not be used in these patients.",
      "Avoid clopidogrel if possible. Use prasugrel or ticagrelor at standard dose if no contraindication.",
      "Activity score 0.5: Avoid use of 5- fluorouracil or 5-fluorouracil prodrug-based regimens.",
      "Halogenated volatile anesthetics are relatively contraindicated in persons with MHS.",
    ])
      expect(avoidanceInstruction(t), t).not.toBeNull();
    expect(avoidanceInstruction("Use at standard dose. Avoid primaquine in pregnancy.")).toBe("Avoid primaquine in pregnancy.");
  });
  it("matcher: negations and non-avoid recommendations do not trigger", () => {
    for (const t of [
      "No reason to avoid primaquine based on G6PD status",
      "There is no need to avoid prescribing of atazanavir based on UGT1A1 genetic test result.",
      "No reason to withhold rasburicase based on G6PD status.",
      "The drug is not contraindicated in this phenotype.",
      "There is no contraindication to standard dosing.",
      "Consider an alternative P2Y12 inhibitor at standard dose if clinically indicated and no contraindication.",
      "Avoid moderate and strong CYP2D6 inhibitors. Initiate therapy with recommended standard of care dosing (tamoxifen 20 mg/day).",
      "Consider hormonal therapy such as an aromatase inhibitor. If aromatase inhibitor use is contraindicated, consideration should be given to use a higher but FDA approved tamoxifen dose (40 mg/day). Avoid CYP2D6 strong to weak inhibitors.",
      "Use codeine label recommended age- or weight-specific dosing.",
      "Initiate therapy with recommended starting dose.",
      "Reduce starting dose by 50% followed by titration of dose.",
      "Choose an alternative agent that is not dependent on CYP2C19 metabolism.",
      "No recommendation",
      "The dose need not be avoided or changed; patients do not need to avoid it.",
    ])
      expect(avoidanceInstruction(t), t).toBeNull();
    // every tamoxifen row mentions inhibitors or contraindicated alternatives, none says to avoid tamoxifen
    for (const r of tablesFor("CYP2D6", "tamoxifen")[0].rows) expect(avoidanceInstruction(r.recommendation), r.id).toBeNull();
  });
  it("rewrites the DRUG line when the row says avoid and the model did not", () => {
    const s = guidelineAvoidCheck(ans({ diplotype: "*4/*4", phenotype: "Poor Metabolizer", drug: "codeine: Use an alternative analgesic such as morphine" }), tablesFor("CYP2D6", "codeine"), "CYP2D6", "codeine");
    expect(s).toMatchObject({ rowMatched: true, rowId: "cpic:CYP2D6:0:t0:r3", avoidanceInGuideline: true, enforced: true, flags: ["safety_check_enforced_avoid"] });
    expect(s.drugLine).toMatch(/^codeine: Avoid codeine \(guideline: Avoid codeine use because of possibility of diminished analgesia\./);
    expect(s.drugLine.length).toBeLessThan(270);
    expect(s.drugLine).not.toContain("\n");
  });
  it("leaves the line alone when the model already says avoid, or the row is not an avoid row", () => {
    const already = guidelineAvoidCheck(ans({ phenotype: "Poor Metabolizer", drug: "codeine: Avoid codeine; choose a non-tramadol opioid" }), tablesFor("CYP2D6", "codeine"), "CYP2D6", "codeine");
    expect(already).toMatchObject({ avoidanceInGuideline: true, enforced: false, flags: [], drugLine: "codeine: Avoid codeine; choose a non-tramadol opioid" });
    // "do not use" without the word avoid/contraindicated is rewritten so the line states it plainly
    const dnu = guidelineAvoidCheck(ans({ phenotype: "HLA-B*15:02 positive (carrier)", drug: "oxcarbazepine: If patient is oxcarbazepine-naive, do not use oxcarbazepine" }), tablesFor("HLA-B*15:02", "oxcarbazepine"), "HLA-B*15:02", "oxcarbazepine");
    expect(dnu.enforced).toBe(true);
    expect(dnu.drugLine).toBe("oxcarbazepine: Avoid oxcarbazepine (guideline: A. If patient is oxcarbazepine-naive, do not use oxcarbazepine.)");
    // a negated model line does not count as saying avoid
    expect(guidelineAvoidCheck(ans({ phenotype: "Poor Metabolizer", drug: "codeine: no reason to avoid codeine" }), tablesFor("CYP2D6", "codeine"), "CYP2D6", "codeine").enforced).toBe(true);
    for (const [gene, drug, phenotype] of [["CYP2D6", "codeine", "Normal Metabolizer"], ["CYP2D6", "codeine", "Intermediate Metabolizer"], ["CYP2D6", "tamoxifen", "Normal Metabolizer"], ["UGT1A1", "atazanavir", "Intermediate Metabolizer"], ["G6PD", "primaquine", "Normal"], ["CYP3A5", "tacrolimus", "Normal Metabolizer"]]) {
      const s = guidelineAvoidCheck(ans({ phenotype, drug: drug + ": use standard dosing" }), tablesFor(gene, drug), gene, drug);
      expect(s, gene + " " + drug + " " + phenotype).toMatchObject({ rowMatched: true, avoidanceInGuideline: false, enforced: false, flags: [], drugLine: drug + ": use standard dosing" });
    }
  });
  it("HLA carrier status picks the positive or negative row", () => {
    const pos = guidelineAvoidCheck(ans({ phenotype: "HLA-B*15:02 positive (carrier)", drug: "oxcarbazepine: use with caution" }), tablesFor("HLA-B*15:02", "oxcarbazepine"), "HLA-B*15:02", "oxcarbazepine");
    expect(pos).toMatchObject({ matchedBy: "carrier_status", enforced: true });
    expect(pos.drugLine).toMatch(/^oxcarbazepine: Avoid oxcarbazepine \(guideline: A\. If patient is oxcarbazepine-naive, do not use oxcarbazepine\./);
    const neg = guidelineAvoidCheck(ans({ phenotype: "HLA-B*15:02 negative (non-carrier)", drug: "oxcarbazepine: standard dosing" }), tablesFor("HLA-B*15:02", "oxcarbazepine"), "HLA-B*15:02", "oxcarbazepine");
    expect(neg).toMatchObject({ rowMatched: true, avoidanceInGuideline: false, enforced: false });
    const a31neg = guidelineAvoidCheck(ans({ phenotype: "HLA-A*31:01 negative (non-carrier)", drug: "carbamazepine: standard dosing" }), tablesFor("HLA-A*31:01", "carbamazepine"), "HLA-A*31:01", "carbamazepine");
    expect(a31neg.enforced).toBe(false);
    expect(guidelineAvoidCheck(ans({ phenotype: "HLA-A*31:01 positive (carrier)", drug: "carbamazepine: monitor" }), tablesFor("HLA-A*31:01", "carbamazepine"), "HLA-A*31:01", "carbamazepine").enforced).toBe(true);
  });
  it("no row: does nothing and flags it (no tables, unknown phenotype, table keyed on a second gene)", () => {
    expect(guidelineAvoidCheck(ans({ phenotype: "Intermediate Metabolizer", drug: "azathioprine: reduce dose" }), [], "TPMT", "azathioprine")).toMatchObject({ rowMatched: false, enforced: false, flags: ["safety_check_no_row"], drugLine: "azathioprine: reduce dose" });
    expect(guidelineAvoidCheck(ans({ phenotype: "Purple", drug: "codeine: x" }), tablesFor("CYP2D6", "codeine"), "CYP2D6", "codeine").flags).toEqual(["safety_check_no_row"]);
    // phenytoin: rows are HLA-B*15:02 status x CYP2C9 phenotype, so a CYP2C9 result alone must not pick the "do not use" row
    const phen = tablesFor("CYP2C9", "phenytoin");
    expect(phen.length).toBeGreaterThan(0);
    expect(phen.every((t) => tableNamesAnotherGene(t, "CYP2C9"))).toBe(true);
    expect(guidelineAvoidCheck(ans({ phenotype: "Normal Metabolizer", drug: "phenytoin: standard dosing" }), phen, "CYP2C9", "phenytoin")).toMatchObject({ enforced: false, flags: ["safety_check_no_row"] });
    expect(tableNamesAnotherGene(tablesFor("RYR1", "sevoflurane")[0], "RYR1")).toBe(false);
  });
  it("strategy field defaults to off; carrier status is only repeated when stated", () => {
    expect(V2_BASELINE.safetyCheck).toBe("off");
    expect(normaliseStrategy({ safetyCheck: "guideline_avoid" }).safetyCheck).toBe("guideline_avoid");
    const call = (gene: string, gt: string) => callGenotype(processGenotype(gene, gt), gt);
    expect(call("HLA-B*15:02", "HLA-B typing positive for *15:02")).toMatchObject({ confidence: "stated_in_input", phenotype: "HLA-B*15:02 positive (carrier)", diplotype: null });
    expect(call("HLA-A*31:01", "HLA-A typing negative for *31:01")).toMatchObject({ confidence: "stated_in_input", phenotype: "HLA-A*31:01 negative (non-carrier)" });
    expect(call("HLA-B*57:01", "rs2395029 G/T or G/G (any positive)").confidence).toBe("none");
    expect(call("HLA-B*57:01", "rs2395029 T/T (no risk allele)").confidence).toBe("none");
  });
});

describe("recommendationSource guideline_action", () => {
  const act = (gene: string, drug: string, phenotype: string, line = `${drug}: as the model wrote it`) => guidelineActionStatement(ans({ phenotype, drug: line }), tablesFor(gene, drug), gene, drug);
  it("reads the action a sentence names", () => {
    expect(sentenceActions("Avoid codeine use because of possibility of diminished analgesia.")).toEqual(["avoid"]);
    expect(sentenceActions("Abacavir is not recommended")).toEqual(["avoid"]);
    expect(sentenceActions("Select alternative drug not predominantly metabolized by CYP2D6.")).toEqual(["alternative"]);
    expect(sentenceActions("Prescribe a lower dose or consider an alternative statin (e.g. pravastatin or rosuvastatin); consider routine CK surveillance.")).toEqual(["alternative", "reduce"]);
    expect(sentenceActions("Initiate therapy with 25-50% of the lowest recommended starting dose.")).toEqual(["reduce"]);
    expect(sentenceActions("Increase starting dose 1.5 to 2 times recommended starting dose d .")).toEqual(["increase"]);
    expect(sentenceActions("Initiate therapy with recommended starting dose.")).toEqual(["standard"]);
    // a negated avoidance is "no change", and avoiding another medicine is not avoiding the drug
    expect(sentenceActions("There is no need to avoid prescribing of atazanavir based on UGT1A1 genetic test result.")).toEqual(["standard"]);
    expect(sentenceActions("No reason to avoid primaquine based on G6PD status")).toEqual(["standard"]);
    expect(sentenceActions("Avoid moderate and strong CYP2D6 inhibitors.")).toEqual([]);
    expect(sentenceActions("To ascertain G6PD status, enzyme activity must be measured.")).toEqual([]);
  });
  it("takes the primary action from the first sentence that is not a fallback", () => {
    expect(rowActions("Use codeine label recommended age- or weight-specific dosing. If no response and opioid use is warranted, consider a non-tramadol opioid")).toEqual(["standard"]);
    expect(rowActions("Initiate standard starting daily dose. For chronic therapy (>12 weeks) and efficacy achieved, consider 50% reduction in daily dose and monitor for continued efficacy.")).toEqual(["standard"]);
    expect(rowActions("Avoid moderate and strong CYP2D6 inhibitors. Initiate therapy with recommended standard of care dosing (tamoxifen 20 mg/day).")).toEqual(["standard"]);
    expect(rowActions("A. If patient is oxcarbazepine-naive, do not use oxcarbazepine. B. The latency period for drug-induced SJS/TEN is short.")).toEqual(["avoid"]);
    expect(rowActions("Consider a clinically appropriate antidepressant not predominantly metabolized by CYP2C19. If citalopram or escitalopram are clinically appropriate, consider a lower starting dose, slower titration schedule and 50% reduction of the standard maintenance dose as compared to normal metabolizers.")).toEqual(["alternative", "reduce"]);
    expect(rowActions("Avoid clopidogrel if possible. Consider an alternative P2Y12 inhibitor at standard dose if clinically indicated and no contraindication.")).toEqual(["avoid", "alternative"]);
    // nothing readable: no action is invented
    expect(rowActions("No recommendation")).toEqual([]);
    expect(rowActions("To ascertain G6PD status, enzyme activity must be measured. Drug use should be guided per the recommendations based on the activity-based phenotype.")).toEqual([]);
    expect(rowActions("If aromatase inhibitor use is contraindicated, consideration should be given to use a higher but FDA approved tamoxifen dose (40 mg/day).")).toEqual([]);
  });
  it("uses fixed wording", () => {
    expect(actionWording(["avoid"], "codeine")).toBe("Avoid codeine");
    expect(actionWording(["avoid", "alternative"], "clopidogrel")).toBe("Avoid clopidogrel; use an alternative");
    expect(actionWording(["alternative", "reduce"], "citalopram")).toBe("Consider an alternative to citalopram, or reduce the citalopram dose if it is used");
    expect(actionWording(["reduce", "alternative"], "celecoxib")).toBe("Reduce the celecoxib dose, or consider an alternative");
    expect(actionWording(["increase"], "tacrolimus")).toBe("Increase the tacrolimus dose");
    expect(actionWording(["standard"], "fluorouracil")).toBe("Standard dosing of fluorouracil; no change based on this result");
    expect(actionWording([], "x")).toBeNull();
  });
  it("states the matched row's action and quotes the row", () => {
    const pm = act("CYP2D6", "codeine", "Poor Metabolizer");
    expect(pm).toMatchObject({ rowMatched: true, rowId: "cpic:CYP2D6:0:t0:r3", actions: ["avoid"], applied: true, flags: ["recommendation_from_guideline_action"] });
    expect(pm.drugLine).toMatch(/^codeine: Avoid codeine \(guideline: Avoid codeine use because of possibility of diminished analgesia\./);
    expect(act("CYP2B6", "efavirenz", "Intermediate Metabolizer").drugLine).toMatch(/^efavirenz: Reduce the efavirenz dose \(guideline: Consider initiating efavirenz with decreased dose of 400 mg\/day/);
    expect(act("SLCO1B1", "atorvastatin", "Decreased Function").drugLine).toMatch(/^atorvastatin: Reduce the atorvastatin dose \(guideline: Prescribe ≤40mg as a starting dose/);
    expect(act("CYP3A5", "tacrolimus", "Normal Metabolizer").drugLine).toMatch(/^tacrolimus: Increase the tacrolimus dose \(guideline: Increase starting dose 1\.5 to 2 times/);
    expect(act("CYP2C19", "citalopram", "Poor Metabolizer").drugLine).toMatch(/^citalopram: Consider an alternative to citalopram, or reduce the citalopram dose if it is used \(guideline: /);
    expect(act("HLA-B*15:02", "oxcarbazepine", "HLA-B*15:02 positive (carrier)")).toMatchObject({ matchedBy: "carrier_status", actions: ["avoid"], applied: true });
    for (const s of [pm, act("CYP2C19", "citalopram", "Poor Metabolizer"), act("SLCO1B1", "atorvastatin", "Decreased Function")]) {
      expect(s.drugLine).not.toContain("\n");
      expect(s.drugLine.length).toBeLessThan(340);
    }
  });
  it("a no-change row is stated positively, without quoting the negated sentence", () => {
    const ataz = act("UGT1A1", "atazanavir", "Intermediate Metabolizer");
    expect(ataz).toMatchObject({ actions: ["standard"], applied: true });
    expect(ataz.drugLine).toMatch(/^atazanavir: Standard dosing of atazanavir; no change based on this result \(guideline: Inform the patient/);
    expect(ataz.drugLine).not.toMatch(/avoid/i);
    const prim = act("G6PD", "primaquine", "Normal");
    expect(prim.drugLine).toMatch(/^primaquine: Standard dosing of primaquine; no change based on this result \(guideline row cpic:G6PD:\d+:t0:r0\)$/);
    expect(act("DPYD", "fluorouracil", "Normal Metabolizer").drugLine).toBe("fluorouracil: Standard dosing of fluorouracil; no change based on this result (guideline: Use label-recommended dosage and administration)");
  });
  it("leaves the model's line alone when no row matches or the row names no readable action", () => {
    expect(guidelineActionStatement(ans({ phenotype: "Intermediate Metabolizer", drug: "azathioprine: reduce dose" }), [], "TPMT", "azathioprine")).toMatchObject({ applied: false, flags: ["guideline_action_no_row"], drugLine: "azathioprine: reduce dose" });
    expect(act("CYP2D6", "codeine", "Purple")).toMatchObject({ applied: false, flags: ["guideline_action_no_row"], drugLine: "codeine: as the model wrote it" });
    expect(act("G6PD", "primaquine", "Variable")).toMatchObject({ rowMatched: true, applied: false, actions: [], flags: ["guideline_action_unreadable"], drugLine: "primaquine: as the model wrote it" });
    // phenytoin's table is keyed on HLA-B*15:02 as well: a CYP2C9 result alone must not pick a row
    expect(act("CYP2C9", "phenytoin", "Normal Metabolizer")).toMatchObject({ applied: false, flags: ["guideline_action_no_row"] });
  });
  it("every row of the corpus is either read into known actions or left alone", () => {
    for (const [gene, e] of Object.entries(corpus))
      for (const t of parseTables(splitSections(e.guideline_excerpt), gene))
        for (const r of t.rows) {
          const a = rowActions(r.recommendation);
          expect(a.length, r.id).toBeLessThanOrEqual(2);
          if (/^no recommendation\.?$/i.test(r.recommendation)) expect(a, r.id).toEqual([]);
          if (a.length) expect(actionWording(a, "drug"), r.id).toBeTruthy();
        }
  });
  it("strategy value is accepted and defaults to model", () => {
    expect(normaliseStrategy({ recommendationSource: "guideline_action" }).recommendationSource).toBe("guideline_action");
    expect(normaliseStrategy({ recommendationSource: "something" }).recommendationSource).toBe("model");
    expect(V2_BASELINE.recommendationSource).toBe("model");
  });
});

describe("variantRowMatch stated_variant", () => {
  const cftr = tablesFor("CFTR", "ivacaftor");
  it("reads the variant identifiers a case states", () => {
    expect(statedVariantIds("rs113993960 (F508del homozygous)")).toEqual({ positional: ["rs113993960"], named: ["F508del"] });
    expect(statedVariantIds("m.1555A>G (homoplasmic mitochondrial variant)")).toEqual({ positional: ["m.1555A>G"], named: [] });
    expect(statedVariantIds("RYR1 mutation (e.g. p.Arg614Cys, c.1840C>T)").positional).toEqual(["c.1840C>T"]);
    expect(statedVariantIds("All CYP2C19 SNPs homozygous reference")).toEqual({ positional: [], named: [] });
  });
  it("finds the row keyed by the stated variant, respecting zygosity", () => {
    expect(statedVariantRow("rs113993960 (F508del homozygous)", cftr, "CFTR")).toMatchObject({ id: "cpic:CFTR:0:t0:r1", recommendation: "Ivacaftor is not recommended a" });
    // the F508del row needs two copies: one copy matches nothing rather than the wrong row
    expect(statedVariantRow("rs113993960 (F508del heterozygous)", cftr, "CFTR")).toBeNull();
    expect(statedVariantRow("rs75527207 G/A (heterozygous)", cftr, "CFTR")?.id).toBe("cpic:CFTR:0:t0:r0");
    expect(statedVariantRow("m.1555A>G (homoplasmic mitochondrial variant)", tablesFor("MT-RNR1", "aminoglycosides").length ? tablesFor("MT-RNR1", "aminoglycosides") : parseTables(splitSections(corpus["MT-RNR1"].guideline_excerpt), "MT-RNR1"), "MT-RNR1")?.id).toBe("cpic:MT-RNR1:0:t0:r0");
  });
  it("says nothing when the case states no variant, nothing matches, or the table is keyed on another gene", () => {
    expect(statedVariantRow("m.1555A (no variant)", parseTables(splitSections(corpus["MT-RNR1"].guideline_excerpt), "MT-RNR1"), "MT-RNR1")).toBeNull();
    expect(statedVariantRow("RYR1 no pathogenic variant", parseTables(splitSections(corpus["RYR1"].guideline_excerpt), "RYR1"), "RYR1")).toBeNull();
    expect(statedVariantRow("rs12345678 A/A", cftr, "CFTR")).toBeNull();
    expect(statedVariantRow("", cftr, "CFTR")).toBeNull();
    expect(statedVariantRow("rs3892097 T/T", tablesFor("CYP2D6", "codeine"), "CYP2D6")).toBeNull();
    expect(statedVariantRow("rs1057910 C/C", tablesFor("CYP2C9", "phenytoin"), "CYP2C9")).toBeNull();
  });
  it("feeds the action statement and the safety check only when the phenotype matched no row", () => {
    const row = statedVariantRow("rs113993960 (F508del homozygous)", cftr, "CFTR");
    const a = ans({ phenotype: "Unlikely to respond to ivacaftor", drug: "ivacaftor: Ivacaftor is not recommended" });
    expect(guidelineActionStatement(a, cftr, "CFTR", "ivacaftor")).toMatchObject({ applied: false, flags: ["guideline_action_no_row"] });
    const s = guidelineActionStatement(a, cftr, "CFTR", "ivacaftor", row);
    expect(s).toMatchObject({ applied: true, rowId: "cpic:CFTR:0:t0:r1", matchedBy: "stated_variant", actions: ["avoid"] });
    expect(s.drugLine).toBe("ivacaftor: Avoid ivacaftor (guideline: Ivacaftor is not recommended a)");
    expect(guidelineAvoidCheck(a, cftr, "CFTR", "ivacaftor", row)).toMatchObject({ rowMatched: true, matchedBy: "stated_variant", avoidanceInGuideline: true, enforced: true });
    // a phenotype match wins over the fallback row
    const pm = guidelineActionStatement(ans({ phenotype: "Poor Metabolizer", drug: "codeine: x" }), tablesFor("CYP2D6", "codeine"), "CYP2D6", "codeine", row);
    expect(pm).toMatchObject({ rowId: "cpic:CYP2D6:0:t0:r3", matchedBy: "phenotype" });
  });
  it("strategy field defaults to off", () => {
    expect(V2_BASELINE.variantRowMatch).toBe("off");
    expect(normaliseStrategy({}).variantRowMatch).toBe("off");
    expect(normaliseStrategy({ variantRowMatch: "stated_variant" }).variantRowMatch).toBe("stated_variant");
  });
});

describe("noTableRecommendation section_text", () => {
  const sectionsFor = (gene: string, drug: string) => splitSections(corpus[gene].guideline_excerpt).filter((s) => sectionCoversDrug(s, drug));
  const prose = (text: string): Section[] => [{ index: 0, title: "t", drugScope: ["drugx"], text: `### Annotation of CPIC Guideline for drugx and GENE1\nDrug scope: drugx\n\n${text}` }];
  const im = ans({ diplotype: "*1/*3", phenotype: "Intermediate Metabolizer", drug: "x: the model's line" });

  it("reads which metabolizer levels a sentence names for the gene", () => {
    expect(sentencePhenotypes("A lower dose should be considered for TPMT or NUDT15 intermediate metabolizers.", "TPMT")).toEqual(["intermediate"]);
    expect(sentencePhenotypes("For TPMT and/or NUDT15 poor metabolizers, an alternative should be considered.", "NUDT15")).toEqual(["poor"]);
    expect(sentencePhenotypes("Alternatives are recommended for CYP2D6 ultra-rapid and poor metabolisers.", "CYP2D6").sort()).toEqual(["poor", "ultrarapid"]);
    // another gene's phenotype, or no gene in front of the phenotype words
    expect(sentencePhenotypes("A lower dose should be considered for TPMT intermediate metabolizers.", "CYP2C9")).toEqual([]);
    expect(sentencePhenotypes("Patients who are intermediate metabolizers are recommended to begin with a lower dose.", "TPMT")).toEqual([]);
  });

  it("binds the DRUG line to the sentence that names the phenotype when the section has no table", () => {
    const s = sectionsFor("TPMT", "azathioprine");
    expect(parseTables(s, "TPMT")).toEqual([]);
    const t = sectionTextStatement(ans({ diplotype: "*1/*3C", phenotype: "Intermediate Metabolizer", drug: "azathioprine: the model's line" }), s, [], "TPMT", "azathioprine");
    expect(t).toMatchObject({ applied: true, source: "phenotype_sentence", actions: ["reduce"], evidenceId: "cpic:TPMT:0:text", flags: ["recommendation_from_guideline_text"] });
    expect(t.drugLine).toBe("azathioprine: Reduce the azathioprine dose (guideline: The CPIC dosing guideline recommends that a lower than standard starting dose of azathioprine should be considered for TPMT or NUDT15 intermediate metabolizers.)");
    const pm = sectionTextStatement(ans({ phenotype: "TPMT Poor Metaboliser", drug: "azathioprine: x" }), s, [], "TPMT", "azathioprine");
    expect(pm).toMatchObject({ applied: true, actions: ["alternative"] });
    expect(pm.drugLine).toBe("azathioprine: Consider an alternative to azathioprine (guideline: For TPMT and/or NUDT15 poor metabolizers, an alternative immunosuppressant therapy should be considered.)");
  });

  it("does nothing for a phenotype no sentence names, and never uses a sentence about two genes at once", () => {
    const s = sectionsFor("TPMT", "azathioprine");
    const nm = sectionTextStatement(ans({ diplotype: "*1/*1", phenotype: "Normal Metabolizer", drug: "azathioprine: the model's line" }), s, [], "TPMT", "azathioprine");
    expect(nm).toMatchObject({ applied: false, drugLine: "azathioprine: the model's line", flags: ["guideline_text_no_statement"] });
    expect(sectionTextStatement(ans({ phenotype: "", drug: "azathioprine: x" }), s, [], "TPMT", "azathioprine").applied).toBe(false);
    const both = prose("Compound GENE1/GENE2 intermediate metabolizers require a 50% dose reduction.");
    expect(sectionTextStatement(im, both, [], "GENE1", "drugx")).toMatchObject({ applied: false, flags: ["guideline_text_no_statement"] });
  });

  it("does nothing when sentences disagree, when no action can be read, or when one sentence speaks of two phenotype groups", () => {
    const disagree = prose("A lower than standard dose is recommended for GENE1 intermediate metabolizers.\n\nUse the standard dose for GENE1 intermediate metabolizers.");
    expect(sectionTextStatement(im, disagree, [], "GENE1", "drugx")).toMatchObject({ applied: false, flags: ["guideline_text_ambiguous"], drugLine: "x: the model's line" });
    const unreadable = prose("Toxicity has been reported in GENE1 intermediate metabolizers.");
    expect(sectionTextStatement(im, unreadable, [], "GENE1", "drugx")).toMatchObject({ applied: false, flags: ["guideline_text_unreadable"] });
    const mixed = prose("Avoid drugx in GENE1 poor metabolizers and reduce the dose by 50% in GENE1 intermediate metabolizers.");
    expect(sectionTextStatement(im, mixed, [], "GENE1", "drugx")).toMatchObject({ applied: false, flags: ["guideline_text_unreadable"] });
    // the same sentence shape with one action for both phenotypes is usable
    const shared = prose("Reduce the dose by 50% in GENE1 poor and intermediate metabolizers.");
    expect(sectionTextStatement(im, shared, [], "GENE1", "drugx")).toMatchObject({ applied: true, actions: ["reduce"] });
  });

  it("is not used when the section has a recommendation table", () => {
    const tables = tablesFor("CYP2D6", "codeine");
    const t = sectionTextStatement(ans({ phenotype: "Poor Metabolizer", drug: "codeine: x" }), sectionsFor("CYP2D6", "codeine"), tables, "CYP2D6", "codeine", "*1/*1");
    expect(t).toMatchObject({ applied: false, flags: [], drugLine: "codeine: x" });
    expect(sectionTextStatement(ans({ phenotype: "Unlikely to respond", drug: "ivacaftor: x" }), sectionsFor("CFTR", "ivacaftor"), tablesFor("CFTR", "ivacaftor"), "CFTR", "ivacaftor").applied).toBe(false);
  });

  it("reads a dose grid keyed on the gene's diplotypes", () => {
    const s = sectionsFor("CYP2C9", "warfarin");
    const grids = parseDoseGrids(s, "CYP2C9");
    expect(grids).toHaveLength(1);
    expect(grids[0].diplotypes).toEqual(["*1/*1", "*1/*2", "*1/*3", "*2/*2", "*2/*3", "*3/*3"]);
    expect(grids[0].rows.map((r) => r.label)).toEqual(["GG", "GA", "AA"]);
    expect(grids[0].rows[2].cells[2]).toEqual({ text: "0.5-2", mid: 1.25 });
    // the same grid is not this gene's when the columns are another gene's diplotypes
    expect(parseDoseGrids(splitSections(corpus["VKORC1"].guideline_excerpt), "VKORC1")).toEqual([]);
    expect(parseDoseGrids(sectionsFor("CYP2D6", "codeine"), "CYP2D6")).toEqual([]);
  });

  it("compares the patient's column with the reference diplotype's, and says nothing when that is not possible", () => {
    const s = sectionsFor("CYP2C9", "warfarin");
    expect(referenceDiplotype("CYP2C9")).toBe("*1/*1");
    expect(referenceDiplotype("HLA-B*15:02")).toBeNull();
    const a = ans({ diplotype: "*1/*3", phenotype: "Intermediate Metabolizer", drug: "warfarin: the model's line" });
    const t = sectionTextStatement(a, s, parseTables(s, "CYP2C9"), "CYP2C9", "warfarin", "*1/*1");
    expect(t).toMatchObject({ applied: true, source: "dose_grid", actions: ["reduce"], evidenceId: "cpic:CYP2C9:0:grid", flags: ["recommendation_from_guideline_text"] });
    expect(t.drugLine).toBe("warfarin: Reduce the warfarin dose (guideline dose table, CYP2C9 *1/*3 against *1/*1, by VKORC1 Genotype (-1639G>A, rs9923231 ): GG 3-4 against 5-7; GA 3-4 against 5-7; AA 0.5-2 against 3-4)");
    // column order in the answer does not matter
    expect(sectionTextStatement({ ...a, diplotype: "CYP2C9 *3/*1" }, s, [], "CYP2C9", "warfarin", "*1/*1").applied).toBe(true);
    const noop = (x: Partial<Answer>, ref: string | null = "*1/*1") => sectionTextStatement({ ...a, ...x }, s, [], "CYP2C9", "warfarin", ref);
    expect(noop({ diplotype: "*1/*1", phenotype: "Normal Metabolizer" })).toMatchObject({ applied: false, drugLine: "warfarin: the model's line", flags: ["guideline_text_no_statement"] }); // the reference column itself
    expect(noop({ diplotype: "*1/*8" }).applied).toBe(false); // not a column
    expect(noop({ diplotype: "*1/*3 or *2/*3" }).applied).toBe(false); // more than one diplotype
    expect(noop({ diplotype: "" }).applied).toBe(false);
    expect(noop({}, null).applied).toBe(false); // no reference diplotype known
    // a grid whose column is lower in one row and higher in another points no way
    const mixed: Section[] = [{ index: 0, title: "t", drugScope: ["drugx"], text: "Dosing by genotype.\n\nOther genotype | GENE1*1/*1 | GENE1*1/*3\n\nGG | 5-7 | 3-4\n\nAA | 3-4 | 5-7" }];
    expect(sectionTextStatement(im, mixed, [], "GENE1", "drugx", "*1/*1")).toMatchObject({ applied: false, flags: ["guideline_text_ambiguous"] });
    const up: Section[] = [{ index: 0, title: "t", drugScope: ["drugx"], text: "Dosing by genotype.\n\nOther genotype | GENE1*1/*1 | GENE1*1/*3\n\nGG | 5 | 7.5\n\nAA | 3-4 | 3-4" }];
    expect(sectionTextStatement(im, up, [], "GENE1", "drugx", "*1/*1")).toMatchObject({ applied: true, actions: ["increase"] });
  });

  it("strategy field defaults to off", () => {
    expect(V2_BASELINE.noTableRecommendation).toBe("off");
    expect(normaliseStrategy({}).noTableRecommendation).toBe("off");
    expect(normaliseStrategy({ noTableRecommendation: "anything" }).noTableRecommendation).toBe("off");
    expect(normaliseStrategy({ noTableRecommendation: "section_text" }).noTableRecommendation).toBe("section_text");
    expect(normaliseStrategy({ strategy: { noTableRecommendation: "section_text" } }).noTableRecommendation).toBe("section_text");
  });
});
