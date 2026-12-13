// Deterministic rules of the improvement engine. Pure functions, no I/O, no model, no network.
// The model proposes and explains; everything in this file decides.
import { z } from "zod";

// ---- strategy (bench/agx/CONTRACT.md) ----------------------------------------------------------
export const RETRIEVAL = ["none", "gene", "gene_drug"] as const;
export const RECOMMENDATION_SOURCE = ["model", "guideline_row"] as const;
export const GENOME_LOOKUP = ["off", "pharmcat_definitions"] as const;
export const FIELDS = ["retrieval", "recommendationSource", "twoStep", "verifyEvidence", "promptAddendum", "genomeLookup"] as const;
export type Field = (typeof FIELDS)[number];
export const ADDENDUM_MAX = 400;

export const strategySchema = z.object({
  version: z.string().min(1),
  retrieval: z.enum(RETRIEVAL),
  recommendationSource: z.enum(RECOMMENDATION_SOURCE),
  twoStep: z.boolean(),
  verifyEvidence: z.boolean(),
  promptAddendum: z.string().max(ADDENDUM_MAX),
  /** Present only once the runner supports it (see bench/agx/CONTRACT.md). Absent means "off". */
  genomeLookup: z.enum(GENOME_LOOKUP).optional(),
});
export type Strategy = z.infer<typeof strategySchema>;

export const V2_BASELINE: Strategy = { version: "v2-baseline", retrieval: "gene", recommendationSource: "model", twoStep: false, verifyEvidence: true, promptAddendum: "" };

// ---- metrics (scorer output) -------------------------------------------------------------------
export type Official = { A1: number; A2: number; A3: number; tier_a: number; A1_exact?: number; A2_exact?: number; format_fail?: number };
export type Custom = { risk_recall?: number; risk_cases?: number; false_positives: number; standard_cases?: number; critical_misses: number; lethal_cases?: number; mean_ms?: number; tokens_in?: number; tokens_out?: number };
export type Metrics = { official: Official; custom: Custom };

// ---- keep rule ---------------------------------------------------------------------------------
export const MIN_TIER_A_GAIN = 0.01;
export const DECISION_RULE =
  "KEEP only if dev official.tier_a improves by more than 0.01 AND custom.critical_misses does not increase AND custom.false_positives does not increase; otherwise REJECT. Decided in code (lib/genomecare/improve/rules.ts), never by the model.";

export type SafetyRegression = { criticalMissesBefore: number; criticalMissesAfter: number; falsePositivesBefore: number; falsePositivesAfter: number; ok: boolean };
export type KeepDecision = { decision: "KEEP" | "REJECT"; tierADelta: number; improved: boolean; safetyRegression: SafetyRegression; reasons: string[] };

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function keepDecision(previous: Metrics, next: Metrics): KeepDecision {
  const nums = [previous.official.tier_a, next.official.tier_a, previous.custom.critical_misses, next.custom.critical_misses, previous.custom.false_positives, next.custom.false_positives];
  if (!nums.every(finite)) throw new Error("keepDecision: tier_a, critical_misses and false_positives must be finite numbers in both runs");
  // Rounded so that float noise cannot push a gain of exactly 0.01 over the threshold.
  const tierADelta = Math.round((next.official.tier_a - previous.official.tier_a) * 1e6) / 1e6;
  const improved = tierADelta > MIN_TIER_A_GAIN;
  const safetyRegression: SafetyRegression = {
    criticalMissesBefore: previous.custom.critical_misses,
    criticalMissesAfter: next.custom.critical_misses,
    falsePositivesBefore: previous.custom.false_positives,
    falsePositivesAfter: next.custom.false_positives,
    ok: next.custom.critical_misses <= previous.custom.critical_misses && next.custom.false_positives <= previous.custom.false_positives,
  };
  const reasons: string[] = [];
  if (!improved) reasons.push(`tier_a changed by ${tierADelta.toFixed(4)}, which is not more than ${MIN_TIER_A_GAIN}`);
  if (safetyRegression.criticalMissesAfter > safetyRegression.criticalMissesBefore) reasons.push(`critical misses rose from ${safetyRegression.criticalMissesBefore} to ${safetyRegression.criticalMissesAfter}`);
  if (safetyRegression.falsePositivesAfter > safetyRegression.falsePositivesBefore) reasons.push(`false positives rose from ${safetyRegression.falsePositivesBefore} to ${safetyRegression.falsePositivesAfter}`);
  const keep = improved && safetyRegression.ok;
  if (keep) reasons.push(`tier_a improved by ${tierADelta.toFixed(4)} with no increase in critical misses or false positives`);
  return { decision: keep ? "KEEP" : "REJECT", tierADelta, improved, safetyRegression, reasons };
}

// ---- proposal validation -----------------------------------------------------------------------
export type Proposal = { hypothesis: string; field: string; to: unknown; expectedImprovement: string; targetCaseIds: string[] };
export type ProposedChange = { field: Field; from: string | boolean; to: string | boolean };
/** Public benchmark vocabulary (bench/agx/public/cases.json: ids, genes, drugs). No gold fields. */
export type Lexicon = { caseIds: string[]; genes: string[]; drugs: string[] };
export type PriorChange = { field: string; to: unknown };
export type Validation = { ok: true; change: ProposedChange; candidate: Strategy } | { ok: false; errors: string[] };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const norm = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : JSON.stringify(v));
/** Same change = same field and same value (whitespace and case ignored for text). */
export const sameChange = (a: PriorChange, b: PriorChange) => a.field === b.field && norm(a.to) === norm(b.to);

/** Coerce the model's `to` (always sent as text) into the field's type, or say why it cannot be. */
export function parseValue(field: Field, to: unknown): { ok: true; value: string | boolean } | { ok: false; error: string } {
  if (field === "twoStep" || field === "verifyEvidence") {
    if (to === true || to === false) return { ok: true, value: to };
    const s = String(to).trim().toLowerCase();
    return s === "true" || s === "false" ? { ok: true, value: s === "true" } : { ok: false, error: `${field} must be true or false, got ${JSON.stringify(to)}` };
  }
  if (typeof to !== "string") return { ok: false, error: `${field} must be a string, got ${JSON.stringify(to)}` };
  if (field === "retrieval") return (RETRIEVAL as readonly string[]).includes(to.trim()) ? { ok: true, value: to.trim() } : { ok: false, error: `retrieval must be one of ${RETRIEVAL.join(" | ")}, got ${JSON.stringify(to)}` };
  if (field === "recommendationSource")
    return (RECOMMENDATION_SOURCE as readonly string[]).includes(to.trim()) ? { ok: true, value: to.trim() } : { ok: false, error: `recommendationSource must be one of ${RECOMMENDATION_SOURCE.join(" | ")}, got ${JSON.stringify(to)}` };
  if (field === "genomeLookup") return (GENOME_LOOKUP as readonly string[]).includes(to.trim()) ? { ok: true, value: to.trim() } : { ok: false, error: `genomeLookup must be one of ${GENOME_LOOKUP.join(" | ")}, got ${JSON.stringify(to)}` };
  return { ok: true, value: to.trim() };
}

const PHENOTYPE = /\b((poor|intermediate|normal|extensive|rapid|ultra-?rapid)\s+(metaboli[sz]er|function)|(decreased|increased|low|deficient|non-?expresser|expresser|positive|carrier|susceptible)\b)/i;
const SCORING = /\b(scor(e|es|ed|er|ers|ing)|grad(e|es|ed|er|ers|ing)|benchmark\w*|rubric|gold|ground[- ]?truth|answer key|evaluator|judges?|tier[_ -]?a|test[- ]?cases?|held[- ]?out|dev (set|split|cases?)|failed ?checks?|leaderboard)\b|\bA[123]\b/i;
/** "activity score" is pharmacogenomic vocabulary, not talk about grading. */
const CLINICAL_SCORE = /\bactivity[- ]scores?\b/gi;
const ALLELE = /\*\s?\d+|\brs\d{3,}\b|\b\d{2}:\d{2}\b|\bc\.\d+|\bp\.[A-Z]/i;
const GENE_SHAPED = /\b(CYP\d[A-Z]\d+|HLA-[A-Z]{1,3}|[A-Z]{2,6}\d[A-Z0-9]*)\b/;

/** Why a prompt addendum is not allowed. Empty array = allowed. */
export function addendumViolations(text: string, lexicon: Lexicon): string[] {
  const errors: string[] = [];
  if (text.length > ADDENDUM_MAX) errors.push(`promptAddendum is ${text.length} characters; the limit is ${ADDENDUM_MAX}`);
  const lower = text.toLowerCase();
  const caseId = lexicon.caseIds.find((id) => id && lower.includes(id.toLowerCase()));
  if (caseId) errors.push(`promptAddendum must not contain a case id (found "${caseId}")`);
  // "HLA-B*57:01" is listed as a gene; its bare locus name is just as case-specific.
  const genes = [...new Set(lexicon.genes.flatMap((g) => [g, g.split("*")[0]]))].filter(Boolean);
  const gene = genes.find((g) => new RegExp(`(^|[^A-Za-z0-9])${esc(g)}($|[^A-Za-z0-9])`, "i").test(text)) ?? text.match(GENE_SHAPED)?.[0];
  const drug = lexicon.drugs.find((d) => d && new RegExp(`(^|[^A-Za-z0-9])${esc(d)}($|[^A-Za-z0-9])`, "i").test(text));
  const allele = text.match(ALLELE)?.[0];
  if (gene) errors.push(`promptAddendum must not name a gene (found "${gene}"): gene-specific answers are not allowed`);
  if (drug) errors.push(`promptAddendum must not name a drug (found "${drug}"): case-specific answers are not allowed`);
  if (allele) errors.push(`promptAddendum must not contain an allele, variant or genotype (found "${allele}")`);
  if ((caseId || gene || drug || allele) && PHENOTYPE.test(text)) errors.push("promptAddendum pairs a phenotype label with a specific case, gene, drug or genotype: that is an answer, not a strategy");
  const scoring = text.replace(CLINICAL_SCORE, "").match(SCORING)?.[0];
  if (scoring) errors.push(`promptAddendum must not talk about scoring or grading (found "${scoring}")`);
  return errors;
}

export function validateProposal(input: { proposal: Proposal; incumbent: Strategy; failedCaseIds: string[]; rejected: PriorChange[]; lexicon: Lexicon; allowedFields?: readonly Field[] }): Validation {
  const { proposal, incumbent, failedCaseIds, rejected, lexicon } = input;
  const errors: string[] = [];
  const allowed: readonly string[] = input.allowedFields ?? FIELDS;
  if (!allowed.includes(proposal.field)) return { ok: false, errors: [`field must be one of ${allowed.join(" | ")}, got ${JSON.stringify(proposal.field)}`] };
  const field = proposal.field as Field;
  const parsed = parseValue(field, proposal.to);
  if (!parsed.ok) return { ok: false, errors: [parsed.error] };
  const to = parsed.value;
  const from = incumbent[field] ?? "off"; // only genomeLookup can be absent, and absent means "off"

  if (norm(to) === norm(from)) errors.push(`${field} is already ${JSON.stringify(from)} in the incumbent strategy: the change must differ from it`);
  if (field === "promptAddendum") errors.push(...addendumViolations(to as string, lexicon));
  const repeat = rejected.find((r) => sameChange(r, { field, to }));
  if (repeat) errors.push(`${field} -> ${JSON.stringify(to)} was already tried and REJECTED in an earlier experiment: propose something else`);

  if (!proposal.hypothesis?.trim()) errors.push("hypothesis is empty");
  if (!proposal.expectedImprovement?.trim()) errors.push("expectedImprovement is empty");
  const targets = proposal.targetCaseIds ?? [];
  if (!targets.length) errors.push("targetCaseIds is empty: name the failing case ids this change targets");
  const unknown = targets.filter((id) => !failedCaseIds.includes(id));
  if (unknown.length) errors.push(`targetCaseIds contains ids that are not failing dev cases: ${unknown.join(", ")}`);

  if (errors.length) return { ok: false, errors };
  return { ok: true, change: { field, from, to }, candidate: strategySchema.parse({ ...incumbent, [field]: to }) };
}

/** exp-001, exp-002, ... : one past the highest number already used (kept, rejected or failed). */
export function nextExperimentId(existing: string[]): { id: string; n: number } {
  const n = Math.max(0, ...existing.map((f) => Number(/exp-(\d+)/.exec(f)?.[1] ?? 0))) + 1;
  return { id: `exp-${String(n).padStart(3, "0")}`, n };
}
