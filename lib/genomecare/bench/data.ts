// Public benchmark inputs and the strategy file. Paths are relative to the repo root, so the same code runs
// locally and inside a microVM where the repo is copied to /app.
// This module never opens bench/agx/data or bench/agx/vendor (gold answers and scorer).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BENCHMARK = "agenticgenomics-v3";
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PUBLIC_DIR = path.join(REPO_ROOT, "bench", "agx", "public");
export const CURRENT_STRATEGY_PATH = path.join(REPO_ROOT, "evals", "genomecare", "strategy", "current.json");

export type BenchCase = { id: string; gene: string; drug: string; genotype: string };
export type Corpus = Record<string, { guideline_excerpt: string; drugs_covered?: string[] }>;
export type Split = { seed?: number; dev: string[]; heldout: string[] };
export type Version = "v1" | "v2" | "v3";

export type Strategy = {
  version: string;
  retrieval: "none" | "gene" | "gene_drug";
  /** model: written by the model. guideline_row: the matched row's text. guideline_action: the matched row's action in fixed words, then its text. */
  recommendationSource: "model" | "guideline_row" | "guideline_action";
  /** Call the diplotype/phenotype first, then produce the remaining lines. */
  twoStep: boolean;
  /** Check the answer against the retrieved guideline text. */
  verifyEvidence: boolean;
  /** Deterministic rsID -> diplotype -> phenotype from PharmCAT's allele definitions (genome_processing). */
  genomeLookup: "off" | "pharmcat_definitions";
  /** safety_validation: if the matched guideline row says to avoid the drug, the DRUG line must say so. */
  safetyCheck: "off" | "guideline_avoid";
  /** evidence_verification: when the phenotype matches no guideline row, find the row from the variant the case states. */
  variantRowMatch: "off" | "stated_variant";
  /** evidence_verification: when the drug's section has no recommendation table, bind the DRUG line to the sentence that names the phenotype, or to a diplotype dose grid. */
  noTableRecommendation: "off" | "section_text";
  /** <= 400 chars of extra instruction. */
  promptAddendum: string;
};

export const V2_BASELINE: Strategy = { version: "v2-baseline", retrieval: "gene", recommendationSource: "model", twoStep: false, verifyEvidence: true, genomeLookup: "off", safetyCheck: "off", variantRowMatch: "off", noTableRecommendation: "off", promptAddendum: "" };
/** v1 has no strategy; this label only fills the strategyVersion field. */
export const V1_STRATEGY_VERSION = "v1-standard";

const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, "utf8")) as T;
export const loadCases = () => readJson<BenchCase[]>(path.join(PUBLIC_DIR, "cases.json"));
export const loadCorpus = () => readJson<Corpus>(path.join(PUBLIC_DIR, "corpus.json"));
export const loadSplit = () => readJson<Split>(path.join(PUBLIC_DIR, "split.json"));

export function normaliseStrategy(raw: unknown): Strategy {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Strategy>;
  // A kept strategy may be wrapped ({strategy: {...}}) by the improvement engine.
  const s = ((r as { strategy?: Partial<Strategy> }).strategy && typeof (r as { strategy?: unknown }).strategy === "object" ? (r as { strategy: Partial<Strategy> }).strategy : r) as Partial<Strategy>;
  return {
    version: typeof s.version === "string" && s.version ? s.version : V2_BASELINE.version,
    retrieval: s.retrieval === "none" || s.retrieval === "gene" || s.retrieval === "gene_drug" ? s.retrieval : V2_BASELINE.retrieval,
    recommendationSource: s.recommendationSource === "guideline_row" || s.recommendationSource === "guideline_action" ? s.recommendationSource : "model",
    twoStep: s.twoStep === true,
    verifyEvidence: s.verifyEvidence !== false,
    genomeLookup: s.genomeLookup === "pharmcat_definitions" ? "pharmcat_definitions" : "off",
    safetyCheck: s.safetyCheck === "guideline_avoid" ? "guideline_avoid" : "off",
    variantRowMatch: s.variantRowMatch === "stated_variant" ? "stated_variant" : "off",
    noTableRecommendation: s.noTableRecommendation === "section_text" ? "section_text" : "off",
    promptAddendum: typeof s.promptAddendum === "string" ? s.promptAddendum.slice(0, 400) : "",
  };
}

/** v2: baseline unless --strategy. v3: evals/genomecare/strategy/current.json, falling back to the v2 baseline. */
export function loadStrategy(version: Version, strategyPath?: string): { strategy: Strategy; source: string } {
  if (version === "v1") return { strategy: { ...V2_BASELINE, version: V1_STRATEGY_VERSION, retrieval: "none", verifyEvidence: false }, source: "none (v1 has no strategy)" };
  if (strategyPath) {
    const p = path.isAbsolute(strategyPath) ? strategyPath : fs.existsSync(path.resolve(strategyPath)) ? path.resolve(strategyPath) : path.join(REPO_ROOT, strategyPath);
    return { strategy: normaliseStrategy(readJson(p)), source: strategyPath };
  }
  if (version === "v3") {
    try {
      return { strategy: normaliseStrategy(readJson(CURRENT_STRATEGY_PATH)), source: "evals/genomecare/strategy/current.json" };
    } catch {
      return { strategy: V2_BASELINE, source: "v2 baseline (no current.json)" };
    }
  }
  return { strategy: V2_BASELINE, source: "v2 baseline" };
}
