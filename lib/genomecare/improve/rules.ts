// Deterministic rules of the improvement engine. Pure functions, no I/O, no model, no network.
// The model proposes and explains; everything in this file decides.
import { z } from "zod";

// ---- strategy (bench/agx/CONTRACT.md) ----------------------------------------------------------
export const RETRIEVAL = ["none", "gene", "gene_drug"] as const;
export const RECOMMENDATION_SOURCE = ["model", "guideline_row", "guideline_action"] as const;
export const GENOME_LOOKUP = ["off", "pharmcat_definitions"] as const;
export const SAFETY_CHECK = ["off", "guideline_avoid"] as const;
export const VARIANT_ROW_MATCH = ["off", "stated_variant"] as const;
export const NO_TABLE_RECOMMENDATION = ["off", "section_text"] as const;
export const FIELDS = ["retrieval", "recommendationSource", "twoStep", "verifyEvidence", "promptAddendum", "genomeLookup", "safetyCheck", "variantRowMatch", "noTableRecommendation"] as const;
/** Fields that exist only once the runner supports them. Absent in a strategy means "off". */
export const OPTIONAL_FIELDS = ["genomeLookup", "safetyCheck", "variantRowMatch", "noTableRecommendation"] as const;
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
  safetyCheck: z.enum(SAFETY_CHECK).optional(),
  variantRowMatch: z.enum(VARIANT_ROW_MATCH).optional(),
  noTableRecommendation: z.enum(NO_TABLE_RECOMMENDATION).optional(),
});
export type Strategy = z.infer<typeof strategySchema>;

export const V2_BASELINE: Strategy = { version: "v2-baseline", retrieval: "gene", recommendationSource: "model", twoStep: false, verifyEvidence: true, promptAddendum: "" };

// ---- metrics (scorer output) -------------------------------------------------------------------
export type Official = { A1: number; A2: number; A3: number; tier_a: number; A1_exact?: number; A2_exact?: number; format_fail?: number };
export type Custom = { risk_recall?: number; risk_cases?: number; false_positives: number; standard_cases?: number; critical_misses: number; lethal_cases?: number; mean_ms?: number; tokens_in?: number; tokens_out?: number };
export type Metrics = { official: Official; custom: Custom };

// ---- keep rule ---------------------------------------------------------------------------------
export const MIN_TIER_A_GAIN = 0.01;
/** Four since exp-016. exp-015 showed two 20-case runs of one strategy can differ by 0.04 tier_a, four times the keep threshold. */
export const RUNS_PER_SIDE = 4;
export const DECISION_RULE =
  `The incumbent and the candidate are each run ${RUNS_PER_SIDE} times on the same 20 dev cases. KEEP only if the MEAN dev official.tier_a over the candidate's ${RUNS_PER_SIDE} runs exceeds the mean over the incumbent's ${RUNS_PER_SIDE} runs by more than 0.01 AND mean custom.critical_misses does not increase AND mean custom.false_positives does not increase; otherwise REJECT. Decided in code (lib/genomecare/improve/rules.ts), never by the model. (Experiments up to exp-015 used 2 runs per side. A change rejected with fewer runs per side than this, whose mean tier_a was nevertheless above the incumbent's with no safety regression, is inconclusive and is measured again under this rule; its earlier record stays REJECT.)`;

/** Mean of every numeric metric over several runs of the same strategy, plus the tier_a spread. */
export function meanMetrics(runs: Metrics[]): { mean: Metrics; spread: { tierAMin: number; tierAMax: number; tierARange: number } } {
  if (!runs.length) throw new Error("meanMetrics: no runs");
  const avg = <T extends Record<string, unknown>>(rows: T[]): T => {
    const out: Record<string, number> = {};
    for (const k of Object.keys(rows[0])) {
      const vals = rows.map((r) => r[k]);
      if (vals.every(finite)) out[k] = vals.reduce((a, b) => a + b, 0) / vals.length;
    }
    return out as T;
  };
  const tiers = runs.map((r) => r.official.tier_a);
  const [tierAMin, tierAMax] = [Math.min(...tiers), Math.max(...tiers)];
  return { mean: { official: avg(runs.map((r) => r.official)), custom: avg(runs.map((r) => r.custom)) }, spread: { tierAMin, tierAMax, tierARange: Math.round((tierAMax - tierAMin) * 1e6) / 1e6 } };
}

/** The strategy's behaviour, ignoring its version label; absent optional fields count as "off". */
export function strategyKey(s: Partial<Strategy> | undefined): string {
  if (!s) return "";
  return JSON.stringify({ retrieval: s.retrieval, recommendationSource: s.recommendationSource, twoStep: s.twoStep, verifyEvidence: s.verifyEvidence, promptAddendum: (s.promptAddendum ?? "").trim(), genomeLookup: s.genomeLookup ?? "off", safetyCheck: s.safetyCheck ?? "off", variantRowMatch: s.variantRowMatch ?? "off", noTableRecommendation: s.noTableRecommendation ?? "off" });
}

export type PastRejection = { id: string; field: string; to: unknown; incumbent?: Partial<Strategy>; runsPerSide?: number; tierADelta?: number; safetyOk?: boolean };
/** Rejected with fewer runs per side than the rule now uses, although its mean was above the incumbent's and safety held: inconclusive. */
export const inconclusive = (r: PastRejection) => typeof r.runsPerSide === "number" && r.runsPerSide < RUNS_PER_SIDE && typeof r.tierADelta === "number" && r.tierADelta > 0 && r.safetyOk === true;
/**
 * A rejection only says the change did not help THAT incumbent. It blocks the same change while the
 * incumbent is unchanged; once the incumbent's behaviour differs, the change is open to be tested again.
 * A rejection with no recorded incumbent cannot be shown to be stale, so it stays blocked.
 */
export function splitRejections(rejections: PastRejection[], incumbent: Strategy): { blocked: PastRejection[]; reopened: PastRejection[] } {
  const now = strategyKey(incumbent);
  const sameIncumbent = (r: PastRejection) => !r.incumbent || strategyKey(r.incumbent) === now;
  // An inconclusive rejection stops blocking once measured again with the current number of runs (a later record of the same change).
  const remeasured = (r: PastRejection) => rejections.some((x) => x !== r && sameIncumbent(x) && sameChange(x, r) && !inconclusive(x));
  const blocked = rejections.filter((r) => sameIncumbent(r) && (!inconclusive(r) || remeasured(r)));
  const stillBlocked = (r: PastRejection) => blocked.some((b) => sameChange(b, r));
  return { blocked, reopened: rejections.filter((r) => !blocked.includes(r) && !stillBlocked(r)) };
}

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
const words = (v: unknown) => new Set(String(v).toLowerCase().match(/[a-z]{3,}/g) ?? []);
export const ADDENDUM_SIMILARITY = 0.6;
/** After this many prompt addenda were rejected against one incumbent, the loop must try another field. */
export const MAX_REJECTED_ADDENDA = 2;
/** Share of words two prompt addenda have in common (Jaccard over words of three letters or more). */
export function addendumSimilarity(a: unknown, b: unknown): number {
  const [A, B] = [words(a), words(b)];
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}
/**
 * Same change = same field and same value (whitespace and case ignored for text). A prompt addendum that
 * shares ${ADDENDUM_SIMILARITY * 100}% or more of its words with an earlier one is a rewording of it, not a new experiment.
 */
export const sameChange = (a: PriorChange, b: PriorChange) =>
  a.field === b.field && (norm(a.to) === norm(b.to) || (a.field === "promptAddendum" && Boolean(String(a.to).trim()) && addendumSimilarity(a.to, b.to) >= ADDENDUM_SIMILARITY));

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
  if (field === "safetyCheck") return (SAFETY_CHECK as readonly string[]).includes(to.trim()) ? { ok: true, value: to.trim() } : { ok: false, error: `safetyCheck must be one of ${SAFETY_CHECK.join(" | ")}, got ${JSON.stringify(to)}` };
  if (field === "variantRowMatch") return (VARIANT_ROW_MATCH as readonly string[]).includes(to.trim()) ? { ok: true, value: to.trim() } : { ok: false, error: `variantRowMatch must be one of ${VARIANT_ROW_MATCH.join(" | ")}, got ${JSON.stringify(to)}` };
  if (field === "noTableRecommendation")
    return (NO_TABLE_RECOMMENDATION as readonly string[]).includes(to.trim()) ? { ok: true, value: to.trim() } : { ok: false, error: `noTableRecommendation must be one of ${NO_TABLE_RECOMMENDATION.join(" | ")}, got ${JSON.stringify(to)}` };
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

/**
 * Changes that would undo a kept experiment: for every KEEP whose value is still in force, setting that field
 * back to what it was before. The loop measured that step once already, in the other direction.
 */
export function revertsOfKept(history: { proposedChange?: { field: string; from: unknown; to: unknown } }[], incumbent: Strategy): PriorChange[] {
  const out: PriorChange[] = [];
  for (const h of history) {
    const c = h.proposedChange;
    if (!c || !(FIELDS as readonly string[]).includes(c.field)) continue;
    if (norm(incumbent[c.field as Field] ?? "off") === norm(c.to)) out.push({ field: c.field, to: c.from });
  }
  return out;
}

const OPTIONAL_VALUES: Record<(typeof OPTIONAL_FIELDS)[number], readonly string[]> = { genomeLookup: GENOME_LOOKUP, safetyCheck: SAFETY_CHECK, variantRowMatch: VARIANT_ROW_MATCH, noTableRecommendation: NO_TABLE_RECOMMENDATION };
/**
 * Capabilities (values of the optional fields other than "off") that no experiment has ever measured, kept or
 * rejected, and that the incumbent does not already use. The loop measures these before it returns to fields
 * it has already tried: an unmeasured capability is the cheapest information available.
 */
export function untestedCapabilities(tested: PriorChange[], incumbent: Strategy, allowedFields: readonly string[] = FIELDS): PriorChange[] {
  const out: PriorChange[] = [];
  for (const f of OPTIONAL_FIELDS) {
    if (!allowedFields.includes(f)) continue;
    for (const v of OPTIONAL_VALUES[f]) {
      if (v === "off" || (incumbent[f] ?? "off") === v) continue;
      if (!tested.some((t) => t.field === f && norm(t.to) === norm(v))) out.push({ field: f, to: v });
    }
  }
  return out;
}

/**
 * Every closed-value change still open against this incumbent (not its current value, not rejected against it,
 * not undoing a kept change), and whether a prompt addendum may still be proposed. Given to the proposer so it
 * does not spend its attempts on closed changes; when nothing is open the search of this incumbent is exhausted.
 */
export function openChanges(incumbent: Strategy, rejected: PriorChange[], reverts: PriorChange[], allowedFields: readonly string[] = FIELDS): { closedValue: PriorChange[]; promptAddendumOpen: boolean } {
  const values: Record<string, readonly (string | boolean)[]> = { retrieval: RETRIEVAL, recommendationSource: RECOMMENDATION_SOURCE, twoStep: [true, false], verifyEvidence: [true, false], genomeLookup: GENOME_LOOKUP, safetyCheck: SAFETY_CHECK, variantRowMatch: VARIANT_ROW_MATCH, noTableRecommendation: NO_TABLE_RECOMMENDATION };
  const closedValue: PriorChange[] = [];
  for (const [field, vs] of Object.entries(values)) {
    if (!allowedFields.includes(field)) continue;
    for (const to of vs) {
      if (norm(incumbent[field as Field] ?? "off") === norm(to)) continue;
      if (rejected.some((r) => sameChange(r, { field, to })) || reverts.some((r) => r.field === field && norm(r.to) === norm(to))) continue;
      closedValue.push({ field, to });
    }
  }
  return { closedValue, promptAddendumOpen: allowedFields.includes("promptAddendum") && rejected.filter((r) => r.field === "promptAddendum").length < MAX_REJECTED_ADDENDA };
}

export function validateProposal(input: { proposal: Proposal; incumbent: Strategy; failedCaseIds: string[]; rejected: PriorChange[]; lexicon: Lexicon; allowedFields?: readonly Field[]; reverts?: PriorChange[]; untested?: PriorChange[] }): Validation {
  const { proposal, incumbent, failedCaseIds, rejected, lexicon } = input;
  const errors: string[] = [];
  const allowed: readonly string[] = input.allowedFields ?? FIELDS;
  if (!allowed.includes(proposal.field)) return { ok: false, errors: [`field must be one of ${allowed.join(" | ")}, got ${JSON.stringify(proposal.field)}`] };
  const field = proposal.field as Field;
  const parsed = parseValue(field, proposal.to);
  if (!parsed.ok) return { ok: false, errors: [parsed.error] };
  const to = parsed.value;
  const from = incumbent[field] ?? "off"; // only the optional fields can be absent, and absent means "off"

  if (norm(to) === norm(from)) errors.push(`${field} is already ${JSON.stringify(from)} in the incumbent strategy: the change must differ from it`);
  if (field === "promptAddendum") errors.push(...addendumViolations(to as string, lexicon));
  const repeat = rejected.find((r) => sameChange(r, { field, to }));
  if (repeat) errors.push(`${field} -> ${JSON.stringify(to)} was already tried and REJECTED against this same incumbent strategy${field === "promptAddendum" && norm(repeat.to) !== norm(to) ? " (a reworded prompt addendum counts as the same change)" : ""}: propose a different kind of change`);

  if (!repeat && (input.reverts ?? []).some((r) => r.field === field && norm(r.to) === norm(to))) errors.push(`${field} -> ${JSON.stringify(to)} would undo a change the loop KEPT (that step was already measured, in the other direction): propose something else`);
  const untested = input.untested ?? [];
  if (untested.length && !untested.some((u) => u.field === field && norm(u.to) === norm(to)))
    errors.push(`these capabilities have never been measured by any experiment and must be tried first: ${untested.map((u) => `${u.field} -> ${JSON.stringify(u.to)}`).join(", ")}. Propose one of them, the one the trace evidence supports best`);
  const rejectedAddenda = rejected.filter((r) => r.field === "promptAddendum").length;
  if (field === "promptAddendum" && !repeat && rejectedAddenda >= MAX_REJECTED_ADDENDA)
    errors.push(`${rejectedAddenda} prompt addenda were already REJECTED against this same incumbent strategy (the limit is ${MAX_REJECTED_ADDENDA}): propose a change to a different field`);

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
