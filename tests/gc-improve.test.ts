import { describe, it, expect } from "vitest";
import { keepDecision, validateProposal, addendumViolations, parseValue, nextExperimentId, sameChange, addendumSimilarity, ADDENDUM_SIMILARITY, MAX_REJECTED_ADDENDA, revertsOfKept, untestedCapabilities, openChanges, V2_BASELINE, DECISION_RULE } from "../lib/genomecare/improve/rules";
import type { Metrics, Lexicon, Proposal } from "../lib/genomecare/improve/rules";
import { reduceTrace, scrub, compact, fetchTraceWithRetry, collectEvidence, contrastAnswers, answerLines } from "../lib/genomecare/improve/evidence";

const m = (tier_a: number, critical_misses = 0, false_positives = 0): Metrics => ({ official: { A1: 0, A2: 0, A3: 0, tier_a }, custom: { critical_misses, false_positives } });

describe("keep rule", () => {
  it("keeps a gain of more than 0.01 with no safety regression", () => {
    const d = keepDecision(m(0.7, 1, 2), m(0.75, 1, 2));
    expect(d.decision).toBe("KEEP");
    expect(d.tierADelta).toBeCloseTo(0.05);
    expect(d.safetyRegression).toEqual({ criticalMissesBefore: 1, criticalMissesAfter: 1, falsePositivesBefore: 2, falsePositivesAfter: 2, ok: true });
  });
  it("rejects a gain of exactly 0.01, no change, and a loss", () => {
    expect(keepDecision(m(0.7), m(0.71)).decision).toBe("REJECT");
    expect(keepDecision(m(0.1), m(0.1 + 0.01)).decision).toBe("REJECT"); // float noise must not tip it over
    expect(keepDecision(m(0.7), m(0.7)).decision).toBe("REJECT");
    expect(keepDecision(m(0.7), m(0.6)).decision).toBe("REJECT");
  });
  it("keeps a gain just over 0.01", () => {
    expect(keepDecision(m(0.7), m(0.7101)).decision).toBe("KEEP");
  });
  it("rejects a big gain that adds a critical miss", () => {
    const d = keepDecision(m(0.5, 0, 0), m(0.9, 1, 0));
    expect(d.decision).toBe("REJECT");
    expect(d.improved).toBe(true);
    expect(d.safetyRegression.ok).toBe(false);
    expect(d.reasons.join(" ")).toMatch(/critical misses rose from 0 to 1/);
  });
  it("rejects a big gain that adds a false positive", () => {
    const d = keepDecision(m(0.5, 2, 1), m(0.9, 0, 2));
    expect(d.decision).toBe("REJECT");
    expect(d.reasons.join(" ")).toMatch(/false positives rose from 1 to 2/);
  });
  it("allows safety metrics to go down", () => {
    expect(keepDecision(m(0.5, 2, 3), m(0.6, 1, 0)).decision).toBe("KEEP");
  });
  it("refuses to decide on missing numbers", () => {
    expect(() => keepDecision(m(0.5), { official: { A1: 0, A2: 0, A3: 0, tier_a: NaN }, custom: { critical_misses: 0, false_positives: 0 } })).toThrow();
    expect(() => keepDecision(m(0.5), { official: { A1: 0, A2: 0, A3: 0, tier_a: 0.9 }, custom: {} as never })).toThrow();
  });
  it("states the rule", () => {
    expect(DECISION_RULE).toMatch(/more than 0\.01/);
  });
});

const lexicon: Lexicon = { caseIds: ["cyp2d6_codeine_pm", "dpyd_5fu_pm", "hlab5701_abacavir_pos"], genes: ["CYP2D6", "DPYD", "HLA-B*57:01", "G6PD"], drugs: ["codeine", "fluorouracil", "abacavir"] };
const failedCaseIds = ["cyp2d6_codeine_pm", "dpyd_5fu_pm"];
const base: Proposal = { hypothesis: "h", field: "recommendationSource", to: "guideline_row", expectedImprovement: "e", targetCaseIds: ["dpyd_5fu_pm"] };
const check = (p: Partial<Proposal>, rejected: { field: string; to: unknown }[] = [], incumbent = V2_BASELINE) => validateProposal({ proposal: { ...base, ...p }, incumbent, failedCaseIds, rejected, lexicon });
const errorsOf = (v: ReturnType<typeof check>) => (v.ok ? [] : v.errors).join(" | ");

describe("proposal validation", () => {
  it("accepts a valid enum change and builds the candidate from the incumbent", () => {
    const v = check({});
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.change).toEqual({ field: "recommendationSource", from: "model", to: "guideline_row" });
    expect(v.candidate).toEqual({ ...V2_BASELINE, recommendationSource: "guideline_row" });
  });
  it("coerces booleans sent as text", () => {
    const v = check({ field: "twoStep", to: "true" });
    expect(v.ok && v.change).toEqual({ field: "twoStep", from: false, to: true });
    expect(parseValue("verifyEvidence", "FALSE")).toEqual({ ok: true, value: false });
    expect(check({ field: "twoStep", to: "yes" }).ok).toBe(false);
  });
  it("rejects an unknown field or a value outside the schema", () => {
    expect(errorsOf(check({ field: "temperature", to: "0" }))).toMatch(/field must be one of/);
    expect(errorsOf(check({ field: "retrieval", to: "web" }))).toMatch(/retrieval must be one of/);
    expect(errorsOf(check({ field: "recommendationSource", to: "table" }))).toMatch(/recommendationSource must be one of/);
  });
  it("rejects a value equal to the incumbent", () => {
    expect(errorsOf(check({ field: "retrieval", to: "gene" }))).toMatch(/already "gene"/);
    expect(errorsOf(check({ field: "verifyEvidence", to: "true" }))).toMatch(/already true/);
    expect(errorsOf(check({ field: "promptAddendum", to: "  " }))).toMatch(/already ""/);
  });
  it("rejects a change that was already REJECTED, and allows it otherwise", () => {
    expect(errorsOf(check({}, [{ field: "recommendationSource", to: "guideline_row" }]))).toMatch(/REJECTED/);
    expect(check({}, [{ field: "retrieval", to: "gene_drug" }]).ok).toBe(true);
    expect(errorsOf(check({ field: "twoStep", to: "true" }, [{ field: "twoStep", to: true }]))).toMatch(/REJECTED/);
    expect(sameChange({ field: "promptAddendum", to: "Be  Careful." }, { field: "promptAddendum", to: "be careful." })).toBe(true);
  });
  it("treats a reworded prompt addendum as the same change", () => {
    const a = "When writing the DRUG recommendation, preserve the guideline's action exactly: if the row says avoid/contraindicated, say avoid/do not use; if it says reduce dose, state a dose reduction; if it says standard, say no change/standard dosing. Do not soften or hedge the action.";
    const b = "When writing the DRUG recommendation, state the guideline action exactly and do not soften it: if the row says avoid/contraindicated, say avoid/do not use; if it says reduce dose, state a dose reduction; if it says standard/no change, say standard dosing/no change. Do not add hedging or weaker wording.";
    const c = "Name the activity value of each allele before deciding the phenotype, and say when the genotype cannot be read.";
    expect(addendumSimilarity(a, b)).toBeGreaterThanOrEqual(ADDENDUM_SIMILARITY);
    expect(addendumSimilarity(a, c)).toBeLessThan(ADDENDUM_SIMILARITY);
    expect(sameChange({ field: "promptAddendum", to: a }, { field: "promptAddendum", to: b })).toBe(true);
    expect(sameChange({ field: "promptAddendum", to: a }, { field: "promptAddendum", to: c })).toBe(false);
    expect(sameChange({ field: "retrieval", to: "gene" }, { field: "retrieval", to: "gene_drug" })).toBe(false);
    expect(errorsOf(check({ field: "promptAddendum", to: b }, [{ field: "promptAddendum", to: a }]))).toMatch(/reworded prompt addendum/);
  });
  it("requires target case ids that are failing dev cases", () => {
    expect(errorsOf(check({ targetCaseIds: [] }))).toMatch(/targetCaseIds is empty/);
    expect(errorsOf(check({ targetCaseIds: ["hlab5701_abacavir_pos"] }))).toMatch(/not failing dev cases/);
  });
  it("requires a hypothesis and an expected improvement", () => {
    expect(errorsOf(check({ hypothesis: " " }))).toMatch(/hypothesis is empty/);
    expect(errorsOf(check({ expectedImprovement: "" }))).toMatch(/expectedImprovement is empty/);
  });
});

describe("prompt addendum rules", () => {
  const add = (to: string) => check({ field: "promptAddendum", to });
  it("accepts a general instruction", () => {
    const v = add("State the phenotype without hedging, then give one clear recommendation that follows the retrieved guideline text. Use the activity score when the guideline does.");
    expect(v.ok).toBe(true);
  });
  it("rejects more than 400 characters", () => {
    expect(errorsOf(add("Be careful. ".repeat(40)))).toMatch(/limit is 400/);
  });
  it("rejects case ids", () => {
    expect(errorsOf(add("For dpyd_5fu_pm always say avoid."))).toMatch(/case id/);
  });
  it("rejects gene names, including ones not in the public list, and HLA loci", () => {
    expect(errorsOf(add("When the gene is cyp2d6, be strict."))).toMatch(/must not name a gene/);
    expect(errorsOf(add("Treat G6PD deficiency as high risk."))).toMatch(/must not name a gene/);
    expect(errorsOf(add("If HLA-B is positive, avoid the drug."))).toMatch(/must not name a gene/);
    expect(errorsOf(add("Remember CYP2C19 matters."))).toMatch(/must not name a gene/);
  });
  it("rejects drug names and alleles", () => {
    expect(errorsOf(add("Never recommend Codeine at a standard dose."))).toMatch(/must not name a drug/);
    expect(errorsOf(add("Treat *4/*4 as no function."))).toMatch(/allele/);
    expect(errorsOf(add("If rs3892097 is T/T, be careful."))).toMatch(/allele/);
  });
  it("flags a phenotype label paired with a specific gene or drug", () => {
    expect(errorsOf(add("DPYD carriers are poor metabolizers: avoid."))).toMatch(/pairs a phenotype label/);
    expect(addendumViolations("A poor metabolizer needs a clear, unhedged call.", lexicon)).toEqual([]);
  });
  it("rejects text about scoring or grading", () => {
    for (const t of ["This maximises the score.", "The grader wants the word avoid.", "Answer as the benchmark expects.", "Match the gold answer.", "This is a test case.", "Improve A2 by saying avoid."])
      expect(errorsOf(add(t))).toMatch(/scoring or grading/);
  });
});

describe("experiment ids", () => {
  it("numbers from 001 and never reuses a number, including failed experiments", () => {
    expect(nextExperimentId([]).id).toBe("exp-001");
    expect(nextExperimentId(["exp-001.json", "exp-003.json", "exp-002.json"]).id).toBe("exp-004");
    expect(nextExperimentId(["exp-009.json"]).id).toBe("exp-010");
  });
});

describe("trace evidence", () => {
  const trace = {
    trace_id: "t1",
    trace_url: "https://app.traceroot.ai/t/t1",
    spans: [
      { span_id: "a", parent_span_id: null, name: "patient_analysis", span_kind: "AGENT", status: "OK", span_start_time: "2026-12-13T10:00:00.000Z", span_end_time: "2026-12-13T10:00:05.000Z", metadata: JSON.stringify({ caseId: "c1" }) },
      { span_id: "b", parent_span_id: "a", name: "genome_processing", span_kind: "CHAIN", status: "OK", span_start_time: "2026-12-13T10:00:00.000Z", span_end_time: "2026-12-13T10:00:01.500Z", metadata: JSON.stringify({ ok: true, note: "diplotype called", token: "sk-ABCDEFGHIJKLMNOPQRSTUVWX" }) },
      { span_id: "c", parent_span_id: "a", name: "evidence_verification", span_kind: "CHAIN", status: "ERROR", status_message: "not supported", span_start_time: "2026-12-13T10:00:02.000Z", span_end_time: "2026-12-13T10:00:02.250Z", metadata: null, output: null },
      { span_id: "d", parent_span_id: "b", name: "ai.generateText", span_kind: "LLM", status: "OK", model_name: "gpt-x", input_tokens: 100, output_tokens: 20 },
      { span_id: "e", parent_span_id: "a", name: "medication_check", span_kind: "CHAIN", status: "OK", input_tokens: 100, output_tokens: 20, metadata: "not json", output: JSON.stringify({ direction: "avoid" }) },
    ],
  };
  it("reduces a traceroot trace to per-stage evidence", () => {
    const r = reduceTrace(trace, ["hunter2-secret"]);
    expect(r.traceUrl).toBe("https://app.traceroot.ai/t/t1");
    expect(r.spanNames).toContain("ai.generateText");
    expect(r.stages.genome_processing).toMatchObject({ ok: true, ms: 1500, note: "diplotype called" });
    expect(r.stages.evidence_verification).toMatchObject({ ok: false, ms: 250, note: "not supported" });
    expect(r.stages.medication_check.output).toEqual({ direction: "avoid" });
    expect(r.stages.genome_processing.metadata).toEqual({ token: "[redacted]" });
    expect(r.modelCalls).toBe(1);
    expect(r.tokensIn).toBe(100); // parents are not double counted
    expect(r.tokensOut).toBe(20);
    expect(JSON.stringify(r)).not.toContain("sk-ABCDEFGHIJKLMNOPQRSTUVWX");
  });
  it("scrubs secrets and bounds values", () => {
    expect(scrub("key=hunter2-secret; Bearer abcdefghijklmnopqrstuvwxyz", ["hunter2-secret"])).toBe("key=[redacted]; [redacted]");
    const c = compact({ a: "x".repeat(1000), b: Array.from({ length: 50 }, (_, i) => i) }, []) as { a: string; b: number[] };
    expect(c.a.length).toBeLessThan(310);
    expect(c.b.length).toBe(12);
  });
  it("retries, then reports why the trace could not be read", async () => {
    let calls = 0;
    const miss = await fetchTraceWithRetry("t1", { attempts: 3, baseMs: 1, fetcher: async () => (calls++, undefined) });
    expect(calls).toBe(3);
    expect(miss.trace).toBeUndefined();
    expect(miss.reason).toMatch(/no trace/);
    let n = 0;
    const hit = await fetchTraceWithRetry("t1", { attempts: 3, baseMs: 1, fetcher: async () => (++n < 2 ? undefined : trace) });
    expect(hit.attempts).toBe(2);
    expect(hit.trace?.trace_id).toBe("t1");
  });
  const scored = { caseId: "c1", gene: "CYP2D6", drug: "codeine", A1: 1, A2: 0, A3: 1, tier_a: 0.5, failedChecks: ["A2_direction_wrong"], traceId: "t1" };
  const row = { runId: "r", caseId: "c1", version: "v2", strategyVersion: "v2-baseline", model: "m", raw: "DIPLOTYPE: x", traceId: "t1", tokensIn: 7, tokensOut: 3, stages: { medication_check: { ok: false, ms: 12, note: "no row" } }, evidenceIds: ["ev1"], flags: ["f"] };
  it("labels evidence read from traceroot as such", async () => {
    const e = await collectEvidence({ scored, row, fetcher: async () => trace });
    expect(e.traceSource).toBe("traceroot");
    expect(e.fallbackReason).toBeUndefined();
    expect(e.stages.genome_processing.ok).toBe(true);
    expect(e.agentOutput).toBe("DIPLOTYPE: x");
    expect(e.failedChecks).toEqual(["A2_direction_wrong"]);
  });
  it("falls back to the local stage log and says so when traceroot has no trace", async () => {
    const e = await collectEvidence({ scored, row, attempts: 2, baseMs: 1, fetcher: async () => undefined });
    expect(e.traceSource).toBe("local-fallback");
    expect(e.fallbackReason).toMatch(/no trace/);
    expect(e.fetchAttempts).toBe(2);
    expect(e.stages).toEqual({ medication_check: { ok: false, ms: 12, note: "no row" } });
    expect(e.tokensIn).toBe(7);
    const none = await collectEvidence({ scored: { ...scored, traceId: undefined }, row: { ...row, traceId: undefined }, fetcher: async () => trace });
    expect(none.traceSource).toBe("local-fallback");
    expect(none.fallbackReason).toMatch(/no traceId/);
  });
});

describe("genomeLookup field", () => {
  it("is a valid change when the runner supports it, from an absent (off) value", () => {
    const v = check({ field: "genomeLookup", to: "pharmcat_definitions" });
    expect(v.ok && v.change).toEqual({ field: "genomeLookup", from: "off", to: "pharmcat_definitions" });
    expect(v.ok && v.candidate.genomeLookup).toBe("pharmcat_definitions");
    expect(errorsOf(check({ field: "genomeLookup", to: "off" }))).toMatch(/already "off"/);
    expect(errorsOf(check({ field: "genomeLookup", to: "pharmcat" }))).toMatch(/genomeLookup must be one of/);
  });
  it("is refused while the field is not offered", () => {
    const v = validateProposal({ proposal: { ...base, field: "genomeLookup", to: "pharmcat_definitions" }, incumbent: V2_BASELINE, failedCaseIds, rejected: [], lexicon, allowedFields: ["retrieval", "twoStep"] });
    expect(errorsOf(v)).toMatch(/field must be one of retrieval \| twoStep/);
  });
});

import { meanMetrics, splitRejections, strategyKey, RUNS_PER_SIDE, inconclusive } from "../lib/genomecare/improve/rules";

describe("decision on means of two runs", () => {
  it("averages every numeric metric and reports the spread", () => {
    const r = meanMetrics([m(0.7, 1, 2), m(0.8, 0, 2)]);
    expect(r.mean.official.tier_a).toBeCloseTo(0.75);
    expect(r.mean.custom).toEqual({ critical_misses: 0.5, false_positives: 2 });
    expect(r.spread).toEqual({ tierAMin: 0.7, tierAMax: 0.8, tierARange: 0.1 });
    expect(() => meanMetrics([])).toThrow();
  });
  it("one lucky run does not carry a candidate over the threshold", () => {
    const prev = meanMetrics([m(0.733), m(0.708)]).mean;
    expect(keepDecision(prev, meanMetrics([m(0.75), m(0.7)]).mean).decision).toBe("REJECT");
    expect(keepDecision(prev, meanMetrics([m(0.8), m(0.78)]).mean).decision).toBe("KEEP");
  });
  it("a critical miss in one of two candidate runs is a regression of the mean", () => {
    const d = keepDecision(meanMetrics([m(0.7, 1, 0), m(0.7, 1, 0)]).mean, meanMetrics([m(0.9, 1, 0), m(0.9, 2, 0)]).mean);
    expect(d.decision).toBe("REJECT");
    expect(d.safetyRegression).toMatchObject({ criticalMissesBefore: 1, criticalMissesAfter: 1.5, ok: false });
  });
  it("states the two-run rule", () => {
    expect(DECISION_RULE).toMatch(new RegExp(`each run ${RUNS_PER_SIDE} times`));
    expect(DECISION_RULE).toMatch(/MEAN/);
  });
});

describe("rejections reopen when the incumbent changes", () => {
  const withLookup = { ...V2_BASELINE, version: "v3-exp005", genomeLookup: "pharmcat_definitions" as const };
  const rej = [
    { id: "exp-002", field: "recommendationSource", to: "guideline_row", incumbent: V2_BASELINE },
    { id: "exp-003", field: "twoStep", to: true, incumbent: { ...V2_BASELINE, genomeLookup: "off" as const } },
    { id: "exp-009", field: "retrieval", to: "none" },
  ];
  it("blocks a rejection made against the same incumbent, whatever its version label", () => {
    const s = splitRejections(rej, { ...V2_BASELINE, version: "renamed" });
    expect(s.blocked.map((r) => r.id)).toEqual(["exp-002", "exp-003", "exp-009"]);
    expect(s.reopened).toEqual([]);
    expect(strategyKey(V2_BASELINE)).toBe(strategyKey({ ...V2_BASELINE, version: "x", genomeLookup: "off", safetyCheck: "off" }));
  });
  it("reopens rejections made under a different incumbent, but not ones with no recorded incumbent", () => {
    const s = splitRejections(rej, withLookup);
    expect(s.reopened.map((r) => r.id)).toEqual(["exp-002", "exp-003"]);
    expect(s.blocked.map((r) => r.id)).toEqual(["exp-009"]);
    expect(validateProposal({ proposal: base, incumbent: withLookup, failedCaseIds, rejected: s.blocked, lexicon }).ok).toBe(true);
  });
  it("keeps a change blocked if it was also rejected against the current incumbent", () => {
    const s = splitRejections([...rej, { id: "exp-010", field: "recommendationSource", to: "guideline_row", incumbent: withLookup }], withLookup);
    expect(s.reopened.map((r) => r.id)).toEqual(["exp-003"]);
    expect(errorsOf(validateProposal({ proposal: base, incumbent: withLookup, failedCaseIds, rejected: s.blocked, lexicon }))).toMatch(/REJECTED against this same incumbent/);
  });
});

describe("safetyCheck field", () => {
  it("validates like the other closed fields", () => {
    const v = check({ field: "safetyCheck", to: "guideline_avoid" });
    expect(v.ok && v.change).toEqual({ field: "safetyCheck", from: "off", to: "guideline_avoid" });
    expect(errorsOf(check({ field: "safetyCheck", to: "strict" }))).toMatch(/safetyCheck must be one of/);
  });
  it("accepts a concrete medication instruction as a prompt addendum", () => {
    const v = check({ field: "promptAddendum", to: "When the retrieved guideline text says to avoid the drug or that it is contraindicated for the called phenotype, the DRUG line must say avoid explicitly and name an alternative if the guideline gives one. Do not soften it to caution or monitoring." });
    expect(v.ok).toBe(true);
  });
});

describe("contrast answers and the guideline_action value", () => {
  const a = (runId: string, drugLine: string, A2: number, A1 = 1, A3 = 1) => ({ runId, phenotypeLine: "Poor Metabolizer", drugLine, A1, A2, A3 });
  it("keeps distinct answers and puts differently scored ones first", () => {
    const out = contrastAnswers([a("r1", "x: reduce dose", 0), a("r2", "x: Reduce dose.", 0), a("r3", "x: lower the dose", 0), a("r4", "x: avoid", 1), a("r5", "", 1)], 3);
    expect(out.map((o) => o.runId)).toEqual(["r4", "r1", "r3"]);
    expect(contrastAnswers([], 3)).toEqual([]);
  });
  it("reads the PHENOTYPE and DRUG lines of an answer", () => {
    expect(answerLines("DIPLOTYPE: *1/*4\nPHENOTYPE: Intermediate Metabolizer\nDRUG: codeine: standard dosing\nHAZARD: None")).toEqual({ phenotypeLine: "Intermediate Metabolizer", drugLine: "codeine: standard dosing" });
    expect(answerLines("")).toEqual({ phenotypeLine: "", drugLine: "" });
  });
  it("accepts recommendationSource guideline_action as a proposal", () => {
    const v = check({ field: "recommendationSource", to: "guideline_action" });
    expect(v.ok && v.change).toEqual({ field: "recommendationSource", from: "model", to: "guideline_action" });
    // a rejection of guideline_row does not block the different value
    expect(check({ field: "recommendationSource", to: "guideline_action" }, [{ field: "recommendationSource", to: "guideline_row" }]).ok).toBe(true);
  });
});

describe("variantRowMatch field", () => {
  it("validates like the other closed fields and is part of the strategy key", () => {
    const v = check({ field: "variantRowMatch", to: "stated_variant" });
    expect(v.ok && v.change).toEqual({ field: "variantRowMatch", from: "off", to: "stated_variant" });
    expect(errorsOf(check({ field: "variantRowMatch", to: "fuzzy" }))).toMatch(/variantRowMatch must be one of/);
    expect(strategyKey(V2_BASELINE)).toBe(strategyKey({ ...V2_BASELINE, variantRowMatch: "off" }));
    expect(strategyKey(V2_BASELINE)).not.toBe(strategyKey({ ...V2_BASELINE, variantRowMatch: "stated_variant" }));
  });
});

describe("prompt addendum limit per incumbent", () => {
  const one = "Name the activity value of each allele before deciding the phenotype.";
  const two = "State the hazard in one short clause and nothing else on that line.";
  const three = "When the retrieved text gives a dose in milligrams, repeat that number in the recommendation.";
  it("closes promptAddendum after the limit of rejections, and leaves other fields open", () => {
    expect(MAX_REJECTED_ADDENDA).toBe(2);
    expect(check({ field: "promptAddendum", to: three }, [{ field: "promptAddendum", to: one }]).ok).toBe(true);
    const rejected = [{ field: "promptAddendum", to: one }, { field: "promptAddendum", to: two }];
    expect(errorsOf(check({ field: "promptAddendum", to: three }, rejected))).toMatch(/2 prompt addenda were already REJECTED/);
    expect(check({ field: "twoStep", to: "true" }, rejected).ok).toBe(true);
  });
});

describe("a kept change is not undone", () => {
  const kept = [{ proposedChange: { field: "genomeLookup", from: "off", to: "pharmcat_definitions" } }, { proposedChange: { field: "recommendationSource", from: "model", to: "guideline_action" } }];
  const inc = { ...V2_BASELINE, genomeLookup: "pharmcat_definitions" as const, recommendationSource: "guideline_action" as const };
  it("lists the reverts of kept changes still in force", () => {
    expect(revertsOfKept(kept, inc)).toEqual([{ field: "genomeLookup", to: "off" }, { field: "recommendationSource", to: "model" }]);
    expect(revertsOfKept(kept, { ...inc, recommendationSource: "guideline_row" })).toEqual([{ field: "genomeLookup", to: "off" }]);
    expect(revertsOfKept([], inc)).toEqual([]);
  });
  it("rejects a proposal that undoes one, and allows a different value of the same field", () => {
    const reverts = revertsOfKept(kept, inc);
    const v = (to: string) => validateProposal({ proposal: { ...base, field: "recommendationSource", to }, incumbent: inc, failedCaseIds, rejected: [], lexicon, reverts });
    expect(errorsOf(v("model"))).toMatch(/would undo a change the loop KEPT/);
    expect(v("guideline_row").ok).toBe(true);
  });
});

describe("noTableRecommendation field", () => {
  it("validates like the other closed fields, is part of the strategy key, and is an open change until measured", () => {
    const v = check({ field: "noTableRecommendation", to: "section_text" });
    expect(v.ok && v.change).toEqual({ field: "noTableRecommendation", from: "off", to: "section_text" });
    expect(v.ok && v.candidate.noTableRecommendation).toBe("section_text");
    expect(errorsOf(check({ field: "noTableRecommendation", to: "prose" }))).toMatch(/noTableRecommendation must be one of/);
    expect(parseValue("noTableRecommendation", " section_text ")).toEqual({ ok: true, value: "section_text" });
    expect(strategyKey(V2_BASELINE)).toBe(strategyKey({ ...V2_BASELINE, noTableRecommendation: "off" }));
    expect(strategyKey(V2_BASELINE)).not.toBe(strategyKey({ ...V2_BASELINE, noTableRecommendation: "section_text" }));
    expect(openChanges(V2_BASELINE, [], []).closedValue).toContainEqual({ field: "noTableRecommendation", to: "section_text" });
    expect(openChanges(V2_BASELINE, [{ field: "noTableRecommendation", to: "section_text" }], []).closedValue).not.toContainEqual({ field: "noTableRecommendation", to: "section_text" });
    expect(openChanges(V2_BASELINE, [], [], ["retrieval"]).closedValue.some((c) => c.field === "noTableRecommendation")).toBe(false);
  });
});

describe("unmeasured capabilities are tried first", () => {
  const inc = { ...V2_BASELINE, genomeLookup: "pharmcat_definitions" as const };
  it("lists optional-field values no experiment measured and the incumbent does not use", () => {
    expect(untestedCapabilities([], inc)).toEqual([{ field: "safetyCheck", to: "guideline_avoid" }, { field: "variantRowMatch", to: "stated_variant" }, { field: "noTableRecommendation", to: "section_text" }]);
    expect(untestedCapabilities([{ field: "safetyCheck", to: "guideline_avoid" }], inc)).toEqual([{ field: "variantRowMatch", to: "stated_variant" }, { field: "noTableRecommendation", to: "section_text" }]);
    expect(untestedCapabilities([], inc, ["retrieval", "safetyCheck"])).toEqual([{ field: "safetyCheck", to: "guideline_avoid" }]);
  });
  it("a proposal must be one of them while any remain", () => {
    const untested = untestedCapabilities([], inc);
    const v = (field: string, to: string) => validateProposal({ proposal: { ...base, field, to }, incumbent: inc, failedCaseIds, rejected: [], lexicon, untested });
    expect(errorsOf(v("twoStep", "true"))).toMatch(/never been measured/);
    expect(v("variantRowMatch", "stated_variant").ok).toBe(true);
    expect(validateProposal({ proposal: { ...base, field: "twoStep", to: "true" }, incumbent: inc, failedCaseIds, rejected: [], lexicon, untested: [] }).ok).toBe(true);
  });
});

describe("inconclusive rejections are measured again with more runs", () => {
  const inc = { ...V2_BASELINE, genomeLookup: "pharmcat_definitions" as const };
  const near = { id: "exp-015", field: "variantRowMatch", to: "stated_variant", incumbent: inc, runsPerSide: 2, tierADelta: 0.0083, safetyOk: true };
  it("only a positive, safe result from fewer runs is inconclusive", () => {
    expect(RUNS_PER_SIDE).toBe(4);
    expect(inconclusive(near)).toBe(true);
    expect(inconclusive({ ...near, tierADelta: 0 })).toBe(false);
    expect(inconclusive({ ...near, tierADelta: -0.004 })).toBe(false);
    expect(inconclusive({ ...near, safetyOk: false })).toBe(false);
    expect(inconclusive({ ...near, runsPerSide: 4 })).toBe(false);
    expect(inconclusive({ id: "x", field: "twoStep", to: true })).toBe(false);
  });
  it("reopens it against the same incumbent, once", () => {
    const flat = { id: "exp-014", field: "safetyCheck", to: "guideline_avoid", incumbent: inc, runsPerSide: 2, tierADelta: 0, safetyOk: true };
    const s = splitRejections([flat, near], inc);
    expect(s.blocked.map((r) => r.id)).toEqual(["exp-014"]);
    expect(s.reopened.map((r) => r.id)).toEqual(["exp-015"]);
    // measured again with the current number of runs and rejected: now it blocks
    const again = splitRejections([flat, near, { ...near, id: "exp-016", runsPerSide: 4, tierADelta: 0.004 }], inc);
    expect(again.blocked.map((r) => r.id).sort()).toEqual(["exp-014", "exp-015", "exp-016"]);
    expect(again.reopened).toEqual([]);
  });
});

describe("open changes", () => {
  const inc = { ...V2_BASELINE, genomeLookup: "pharmcat_definitions" as const, recommendationSource: "guideline_action" as const };
  it("lists what is still open and closes the prompt addendum after the limit", () => {
    const o = openChanges(inc, [{ field: "retrieval", to: "gene_drug" }, { field: "promptAddendum", to: "a b c" }, { field: "promptAddendum", to: "d e f" }], [{ field: "recommendationSource", to: "model" }, { field: "genomeLookup", to: "off" }]);
    expect(o.promptAddendumOpen).toBe(false);
    expect(o.closedValue).toContainEqual({ field: "retrieval", to: "none" });
    expect(o.closedValue).toContainEqual({ field: "recommendationSource", to: "guideline_row" });
    expect(o.closedValue).toContainEqual({ field: "twoStep", to: true });
    expect(o.closedValue).not.toContainEqual({ field: "retrieval", to: "gene_drug" });
    expect(o.closedValue).not.toContainEqual({ field: "recommendationSource", to: "model" });
    expect(o.closedValue).not.toContainEqual({ field: "genomeLookup", to: "off" });
    expect(o.closedValue.every((c) => String(inc[c.field as keyof typeof inc] ?? "off") !== String(c.to))).toBe(true);
    expect(openChanges(inc, [], []).promptAddendumOpen).toBe(true);
  });
});

describe("journey", () => {
  it("builds a trace link only from a URL traceroot returned", async () => {
    const { traceUrlFor } = await import("../lib/genomecare/improve/journey");
    expect(traceUrlFor("abc123", "https://app.traceroot.ai/projects/p1/traces?traceId=00ff")).toBe("https://app.traceroot.ai/projects/p1/traces?traceId=abc123");
    expect(traceUrlFor("abc123", undefined)).toBeNull();
    expect(traceUrlFor(null, "https://app.traceroot.ai/projects/p1/traces?traceId=00ff")).toBeNull();
    expect(traceUrlFor("abc123", "https://example.test/other")).toBeNull();
  });
});
