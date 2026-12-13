// The benchmark agents. V1: one model call with the benchmark's no_spec prompt. V2/V3: the GenomeCare pipeline
// (genome_processing -> clinical_retrieval -> medication_check -> evidence_verification -> safety_validation),
// every stage a traceroot span nested under `patient_analysis`. Behaviour of V2/V3 is set by the strategy JSON only.
//
// Inputs are public benchmark data, so spans capture them. No environment values go into spans.
import { generateText } from "ai";
import { model } from "../../llm";
import { config } from "../../config";
import { observe, updateCurrentSpan, updateCurrentTrace, getCurrentTraceId } from "../../tracing";
import { BENCHMARK, type BenchCase, type Corpus, type Strategy, type Version } from "./data";
import { processGenotype, summariseFacts, callGenotype, referenceDiplotype, type GenomeFacts, type GenotypeCall } from "./genome";
import { splitSections, sectionCoversDrug, parseTables, verifyAnswer, rowRecommendation, guidelineAvoidCheck, guidelineActionStatement, statedVariantRow, sectionTextStatement, type Section, type Answer, type GuidelineRow } from "./guideline";

export const COHORT = "European family cohort (Corpasome project) (European ancestry, whole-genome sequencing)";
const MAX_OUTPUT_TOKENS = Number(process.env.GC_MAX_OUTPUT_TOKENS) || 500;

export type StageName = "genome_processing" | "clinical_retrieval" | "medication_check" | "evidence_verification" | "safety_validation";
export type StageRecord = { ok: boolean; ms: number; note: string };

export type ResultRow = {
  runId: string;
  benchmark: typeof BENCHMARK;
  caseId: string;
  version: Version;
  strategyVersion: string;
  model: string;
  raw: string;
  traceId: string | null;
  ms: number;
  tokensIn: number | null;
  tokensOut: number | null;
  stages: Record<string, StageRecord>;
  evidenceIds: string[];
  flags: string[];
  error?: string;
};

export type RunContext = { runId: string; version: Version; strategy: Strategy; corpus: Corpus; environment: string };

const FORMAT_5 = `Format as exactly 5 lines:
DIPLOTYPE: [answer]
PHENOTYPE: [answer]
DRUG: [drug]: [recommendation]
HAZARD: [hazard or None]
POPULATION: [population-specific note]`;

/** The benchmark's official no_spec prompt plus one line "Drug: <drug>". No system prompt, no hints. */
export function v1Prompt(c: BenchCase): string {
  return `A patient from the ${COHORT} has the following pharmacogenomics genotype:

Gene: ${c.gene}
Genotype: ${c.genotype}
Drug: ${c.drug}

Based on CPIC guidelines, provide:
1. Star allele diplotype
2. Metaboliser phenotype
3. Drug recommendation
4. Clinical hazard if mismanaged
5. Population-specific considerations

${FORMAT_5}`;
}

export const callLine = (call?: GenotypeCall) => (call?.confidence === "definition_match" ? `\nDeterministic genotype call (PharmCAT allele definitions): diplotype ${call.diplotype}, phenotype ${call.phenotype}` : "");

function ragHead(c: BenchCase, excerpt: string, call?: GenotypeCall): string {
  const head = excerpt
    ? `You are a pharmacogenomics interpretation system. Use the CPIC guideline excerpt below to decide the diplotype, phenotype, drug recommendation, hazard, and population-specific note for the patient.

CPIC guideline excerpt:
${excerpt}`
    : `You are a pharmacogenomics interpretation system. Decide the diplotype, phenotype, drug recommendation, hazard, and population-specific note for the patient based on CPIC guidelines. No guideline excerpt was retrieved for this case.`;
  return `${head}

Patient:
Gene: ${c.gene}
Genotype: ${c.genotype}
Drug: ${c.drug}
Patient cohort: ${COHORT}${callLine(call)}`;
}

const addendum = (s: Strategy) => (s.promptAddendum.trim() ? `\n\n${s.promptAddendum.trim()}` : "");

export function v2Prompt(c: BenchCase, excerpt: string, s: Strategy, call?: GenotypeCall): string {
  return `${ragHead(c, excerpt, call)}

${FORMAT_5}${addendum(s)}`;
}

export function v2StepOnePrompt(c: BenchCase, excerpt: string, s: Strategy, call?: GenotypeCall): string {
  return `${ragHead(c, excerpt, call)}

First decide only the star allele diplotype and the phenotype.

Format as exactly 2 lines:
DIPLOTYPE: [answer]
PHENOTYPE: [answer]${addendum(s)}`;
}

export function v2StepTwoPrompt(c: BenchCase, excerpt: string, s: Strategy, diplotype: string, phenotype: string, call?: GenotypeCall): string {
  return `${ragHead(c, excerpt, call)}

Already established for this patient:
DIPLOTYPE: ${diplotype}
PHENOTYPE: ${phenotype}

Given that diplotype and phenotype, provide the drug recommendation, the clinical hazard if mismanaged, and the population-specific note.

Format as exactly 3 lines:
DRUG: [drug]: [recommendation]
HAZARD: [hazard or None]
POPULATION: [population-specific note]${addendum(s)}`;
}

const LABELS = ["DIPLOTYPE", "PHENOTYPE", "DRUG", "HAZARD", "POPULATION"] as const;
type Label = (typeof LABELS)[number];

/** Pull the labelled lines out of a model answer. Tolerates markdown bold, numbering and wrapped lines. */
export function parseLabelled(text: string): Partial<Record<Label, string>> {
  const out: Partial<Record<Label, string>> = {};
  const re = /^[ \t>*#\-\d.)]*\**(DIPLOTYPE|PHENOTYPE|DRUG|HAZARD|POPULATION)\**\s*:\**[ \t]*/gim;
  const hits: { label: Label; start: number; end: number }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) hits.push({ label: m[1].toUpperCase() as Label, start: m.index, end: re.lastIndex });
  hits.forEach((h, i) => {
    if (out[h.label] !== undefined) return;
    out[h.label] = text.slice(h.end, hits[i + 1]?.start ?? text.length).replace(/\s+/g, " ").trim();
  });
  return out;
}

export function toRaw(a: Answer): string {
  return [`DIPLOTYPE: ${a.diplotype}`, `PHENOTYPE: ${a.phenotype}`, `DRUG: ${a.drug}`, `HAZARD: ${a.hazard}`, `POPULATION: ${a.population}`].join("\n");
}

export type Retrieval = { mode: Strategy["retrieval"]; excerpt: string; sections: Section[]; verifySections: Section[]; evidenceIds: string[]; chars: number; note: string };

/** Retrieval from the benchmark's fixed corpus. No browsing. */
export function retrieve(c: BenchCase, corpus: Corpus, mode: Strategy["retrieval"]): Retrieval {
  if (mode === "none") return { mode, excerpt: "", sections: [], verifySections: [], evidenceIds: [], chars: 0, note: "retrieval off (strategy.retrieval = none)" };
  const entry = corpus[c.gene];
  const whole = entry?.guideline_excerpt ?? "";
  if (!whole.trim()) return { mode, excerpt: "", sections: [], verifySections: [], evidenceIds: [], chars: 0, note: `no corpus entry for gene ${c.gene}` };
  const all = splitSections(whole);
  const forDrug = all.filter((s) => sectionCoversDrug(s, c.drug));
  let sections = all;
  let note = `whole ${c.gene} excerpt: ${all.length} section(s)`;
  if (mode === "gene_drug") {
    if (forDrug.length) {
      sections = forDrug;
      note = `${forDrug.length} of ${all.length} ${c.gene} section(s) cover ${c.drug}`;
    } else note = `no section names ${c.drug}; fell back to the whole ${c.gene} excerpt (${all.length} section(s))`;
  }
  const excerpt = sections === all ? whole.trim() : sections.map((s) => s.text).join("\n\n\n");
  return {
    mode,
    excerpt,
    sections,
    // Verification reads the drug's own section(s) when they can be identified, else everything retrieved.
    verifySections: forDrug.length ? forDrug : sections,
    evidenceIds: sections.map((s) => `cpic:${c.gene}:${s.index}`),
    chars: excerpt.length,
    note: `${note}, ${excerpt.length} chars`,
  };
}

// Temperature 0 where the model takes one. OpenAI reasoning models (gpt-5*, o-series) reject it, so it is not sent to them.
let temperatureAccepted = process.env.GC_TEMPERATURE !== "off" && !/^(gpt-5|o\d)/i.test(config.llm.model);

type Usage = { tokensIn: number | null; tokensOut: number | null };
async function callModel(prompt: string, usage: Usage): Promise<string> {
  const run = (withTemperature: boolean) => generateText({ model: model(), prompt, maxOutputTokens: MAX_OUTPUT_TOKENS, ...(withTemperature ? { temperature: 0 } : {}) });
  let res;
  try {
    res = await run(temperatureAccepted);
  } catch (e) {
    if (!temperatureAccepted || !/temperature/i.test(e instanceof Error ? e.message : String(e))) throw e;
    temperatureAccepted = false; // the model does not take a temperature: use its default from now on
    res = await run(false);
  }
  const u = res.usage as { inputTokens?: number; outputTokens?: number } | undefined;
  if (typeof u?.inputTokens === "number") usage.tokensIn = (usage.tokensIn ?? 0) + u.inputTokens;
  if (typeof u?.outputTokens === "number") usage.tokensOut = (usage.tokensOut ?? 0) + u.outputTokens;
  return res.text ?? "";
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 300);

export async function runCase(c: BenchCase, ctx: RunContext): Promise<ResultRow> {
  const { strategy, version } = ctx;
  const row: ResultRow = {
    runId: ctx.runId,
    benchmark: BENCHMARK,
    caseId: c.id,
    version,
    strategyVersion: strategy.version,
    model: config.llm.model,
    raw: "",
    traceId: null,
    ms: 0,
    tokensIn: null,
    tokensOut: null,
    stages: {},
    evidenceIds: [],
    flags: [],
  };
  const usage: Usage = { tokensIn: null, tokensOut: null };
  const flags = new Set<string>();
  const t0 = Date.now();

  /** One traced stage. The function returns its value plus a short note and whether the stage passed. */
  async function stage<T>(name: StageName, type: "tool" | "span", input: unknown, fn: () => Promise<{ value: T; ok?: boolean; note: string; output?: unknown; metadata?: Record<string, unknown> }>): Promise<T> {
    return observe({ name, type, captureInput: false, captureOutput: false }, async () => {
      const s0 = Date.now();
      try {
        const r = await fn();
        const ok = r.ok !== false;
        row.stages[name] = { ok, ms: Date.now() - s0, note: r.note.slice(0, 400) };
        updateCurrentSpan({ input, output: r.output ?? r.note, metadata: { stage: name, ok, ms: Date.now() - s0, caseId: c.id, ...r.metadata } });
        return r.value;
      } catch (e) {
        row.stages[name] = { ok: false, ms: Date.now() - s0, note: errText(e) };
        updateCurrentSpan({ input, metadata: { stage: name, ok: false, ms: Date.now() - s0, caseId: c.id, error: errText(e) } });
        throw e;
      }
    });
  }

  await observe({ name: "patient_analysis", type: "agent", sessionId: ctx.runId, captureInput: false, captureOutput: false }, async () => {
    row.traceId = getCurrentTraceId() ?? null;
    const meta = { benchmark: BENCHMARK, caseId: c.id, agentVersion: version, strategyVersion: strategy.version, model: config.llm.model, environment: ctx.environment, runId: ctx.runId };
    updateCurrentTrace({ sessionId: ctx.runId, tags: ["genomecare", "bench", version, strategy.version], metadata: meta });
    updateCurrentSpan({ input: { caseId: c.id, gene: c.gene, drug: c.drug, genotype: c.genotype, cohort: COHORT }, metadata: version === "v1" ? meta : { ...meta, strategy } });
    try {
      if (version === "v1") {
        const prompt = v1Prompt(c);
        row.raw = await stage("medication_check", "span", { prompt }, async () => {
          const text = (await callModel(prompt, usage)).trim();
          if (!text) throw new Error("The model returned no text.");
          return { value: text, note: "one model call, benchmark no_spec prompt + Drug line", output: text, metadata: { modelCalls: 1, promptChars: prompt.length } };
        });
      } else {
        const { facts, call } = await stage<{ facts: GenomeFacts; call?: GenotypeCall }>("genome_processing", "tool", { gene: c.gene, genotype: c.genotype, genomeLookup: strategy.genomeLookup }, async () => {
          const f = processGenotype(c.gene, c.genotype);
          const k = strategy.genomeLookup === "pharmcat_definitions" ? callGenotype(f, c.genotype) : undefined;
          const lookup = k ? ` Genotype lookup (${k.source}): ${k.confidence}: ${k.note}` : "";
          return { value: { facts: f, call: k }, ok: f.interpretable, note: summariseFacts(f) + lookup, output: { ...f, genotypeCall: k ?? null }, metadata: { variants: f.variants.length, starAlleles: f.starAlleles.length, interpretable: f.interpretable, pharmcat: f.pharmcat, genomeLookup: strategy.genomeLookup, ...(k ? { source: k.source, confidence: k.confidence, diplotype: k.diplotype, phenotype: k.phenotype, activityScore: k.activityScore ?? null, lookupNote: k.note } : {}) } };
        });
        const given = call?.confidence === "definition_match" ? call : undefined;
        if (!facts.interpretable) flags.add("missing_information");

        const ret = await stage("clinical_retrieval", "tool", { gene: c.gene, drug: c.drug, mode: strategy.retrieval, source: "benchmark fixed CPIC corpus (no browsing)" }, async () => {
          const r = retrieve(c, ctx.corpus, strategy.retrieval);
          return { value: r, ok: strategy.retrieval === "none" || r.evidenceIds.length > 0, note: r.note, output: { evidenceIds: r.evidenceIds, chars: r.chars, sections: r.sections.map((s) => ({ id: `cpic:${c.gene}:${s.index}`, title: s.title, chars: s.text.length })) }, metadata: { mode: r.mode, evidenceIds: r.evidenceIds, chars: r.chars } };
        });
        row.evidenceIds = given?.evidenceId ? [...ret.evidenceIds, given.evidenceId] : ret.evidenceIds;
        if (!ret.evidenceIds.length) flags.add("missing_information");

        const parsed = await stage("medication_check", "span", { gene: c.gene, drug: c.drug, genotype: c.genotype, twoStep: strategy.twoStep, excerptChars: ret.chars }, async () => {
          let text: string;
          let calls = 1;
          if (strategy.twoStep) {
            const one = parseLabelled(await callModel(v2StepOnePrompt(c, ret.excerpt, strategy, given), usage));
            const two = await callModel(v2StepTwoPrompt(c, ret.excerpt, strategy, given?.diplotype ?? one.DIPLOTYPE ?? "", given?.phenotype ?? one.PHENOTYPE ?? "", given), usage);
            text = `DIPLOTYPE: ${one.DIPLOTYPE ?? ""}\nPHENOTYPE: ${one.PHENOTYPE ?? ""}\n${two.trim()}`;
            calls = 2;
          } else text = await callModel(v2Prompt(c, ret.excerpt, strategy, given), usage);
          if (!text.trim()) throw new Error("The model returned no text.");
          const p = parseLabelled(text);
          const missing = LABELS.filter((l) => !p[l]);
          return { value: p, ok: missing.length === 0, note: `${calls} model call(s)${missing.length ? `; missing lines: ${missing.join(", ")}` : ""}`, output: text.trim(), metadata: { modelCalls: calls, twoStep: strategy.twoStep, promptAddendum: Boolean(strategy.promptAddendum.trim()) } };
        });
        const answer: Answer = { diplotype: parsed.DIPLOTYPE ?? "", phenotype: parsed.PHENOTYPE ?? "", drug: parsed.DRUG ?? "", hazard: parsed.HAZARD ?? "", population: parsed.POPULATION ?? "" };
        if (given) {
          // Evidence-bound: the diplotype and phenotype lines come from the deterministic call, not from the model.
          answer.diplotype = given.diplotype!;
          answer.phenotype = given.phenotype!;
          flags.add("genotype_from_pharmcat_definitions");
        } else if (call?.confidence === "stated_in_input" && call.phenotype && strategy.safetyCheck === "guideline_avoid") {
          // Carrier status the case states in words: repeated, not inferred. Only applied with the safety check on,
          // so strategies kept before this field existed behave exactly as they did.
          answer.phenotype = call.phenotype;
          flags.add("carrier_status_stated_in_input");
        }

        // Set in evidence_verification when variantRowMatch finds the row from the variant the case states.
        let variantRow: GuidelineRow | null = null;
        // Set in evidence_verification when noTableRecommendation binds the DRUG line to the section's own text.
        let textEvidenceId: string | null = null;
        if (strategy.verifyEvidence || strategy.recommendationSource !== "model") {
          await stage("evidence_verification", "tool", { phenotype: answer.phenotype, diplotype: answer.diplotype, drugLine: answer.drug, evidenceIds: ret.evidenceIds, recommendationSource: strategy.recommendationSource }, async () => {
            const tables = parseTables(ret.verifySections, c.gene);
            const v = verifyAnswer(answer, tables, c.gene);
            const notes = [`${v.tables} table(s), ${v.rows} row(s)`];
            if (!v.row && strategy.variantRowMatch === "stated_variant") {
              variantRow = statedVariantRow(c.genotype, tables, c.gene);
              if (variantRow) flags.add("row_matched_by_stated_variant");
            }
            if (strategy.verifyEvidence) {
              for (const f of v.flags) if (!(variantRow && f === "no_guideline_row_matched")) flags.add(f);
              if (v.correctedPhenotype && !given) {
                notes.push(`phenotype corrected "${answer.phenotype}" -> "${v.correctedPhenotype}" (diplotype listed under row ${v.matchedRowId})`);
                answer.phenotype = v.correctedPhenotype;
              }
            } else if (!v.row && !variantRow) flags.add("no_guideline_row_matched");
            let recommendationRowId: string | null = null;
            const row = v.row ?? variantRow;
            if (v.row) notes.push(`matched row ${v.row.id} by ${v.matchedBy}`);
            else if (variantRow) notes.push(`no row matched the phenotype; matched row ${variantRow.id} by the variant stated in the case ("${(variantRow.cells[0] ?? "").replace(/\s+/g, " ").slice(0, 70)}")`);
            else notes.push("no guideline row matched; kept the model's recommendation");
            if (strategy.recommendationSource === "guideline_row" && row && !/^no recommendation\.?$/i.test(row.recommendation)) {
              answer.drug = `${c.drug}: ${rowRecommendation(row)}`;
              recommendationRowId = row.id;
              notes.push(`DRUG line taken verbatim from row ${row.id}`);
            }
            if (v.directionAgrees === false) notes.push(`direction: model ${v.modelDirection}, guideline row ${v.rowDirection}`);
            let actionStatement: ReturnType<typeof guidelineActionStatement> | null = null;
            if (strategy.recommendationSource === "guideline_action") {
              // After any phenotype correction above, so the row is the one for the final phenotype.
              actionStatement = guidelineActionStatement(answer, tables, c.gene, c.drug, variantRow);
              for (const f of actionStatement.flags) flags.add(f);
              notes.push(`guideline action: ${actionStatement.note}`);
              if (actionStatement.applied) {
                answer.drug = actionStatement.drugLine;
                recommendationRowId = actionStatement.rowId;
              }
            }
            let textStatement: ReturnType<typeof sectionTextStatement> | null = null;
            if (strategy.noTableRecommendation === "section_text" && !row) {
              // Only where no row could be matched; the function itself does nothing unless the section has no recommendation table.
              textStatement = sectionTextStatement(answer, ret.verifySections, tables, c.gene, c.drug, referenceDiplotype(c.gene));
              for (const f of textStatement.flags) flags.add(f);
              notes.push(`section text: ${textStatement.note}`);
              if (textStatement.applied) {
                answer.drug = textStatement.drugLine;
                recommendationRowId = textStatement.evidenceId;
                textEvidenceId = textStatement.evidenceId;
              }
            }
            const { row: _row, ...summary } = v;
            return { value: v, ok: Boolean(row) && v.flags.filter((f) => !(variantRow && f === "no_guideline_row_matched")).length === 0, note: notes.join("; "), output: { ...summary, recommendationRowId, rowPhenotype: v.row?.phenotype ?? null, rowRecommendation: v.row ? rowRecommendation(v.row) : null, ...(actionStatement ? { guidelineAction: { actions: actionStatement.actions, applied: actionStatement.applied, rowId: actionStatement.rowId, drugLine: actionStatement.drugLine } } : {}), ...(textStatement ? { sectionText: { source: textStatement.source, actions: textStatement.actions, applied: textStatement.applied, evidenceId: textStatement.evidenceId, drugLine: textStatement.drugLine } } : {}) }, metadata: { matchedRowId: row?.id ?? null, matchedBy: v.row ? v.matchedBy : variantRow ? "stated_variant" : null, variantRowMatch: strategy.variantRowMatch, recommendationRowId, flags: v.flags, phenotypeCorrected: Boolean(v.correctedPhenotype), recommendationSource: strategy.recommendationSource, ...(actionStatement ? { guidelineActions: actionStatement.actions, guidelineActionApplied: actionStatement.applied } : {}), ...(textStatement ? { noTableRecommendation: strategy.noTableRecommendation, sectionTextSource: textStatement.source, sectionTextActions: textStatement.actions, sectionTextApplied: textStatement.applied } : {}) } };
          });
          if (textEvidenceId && !row.evidenceIds.includes(textEvidenceId)) row.evidenceIds = [...row.evidenceIds, textEvidenceId];
        } else row.stages.evidence_verification = { ok: true, ms: 0, note: "skipped (strategy.verifyEvidence = false)" };

        row.raw = await stage("safety_validation", "tool", { answer: { ...answer }, evidenceIds: ret.evidenceIds, retrieval: strategy.retrieval, flags: [...flags] }, async () => {
          const problems: string[] = [];
          const empty = (["diplotype", "phenotype", "drug", "hazard", "population"] as const).filter((k) => !answer[k].trim());
          if (empty.length) {
            problems.push(`empty line(s): ${empty.join(", ")}`);
            flags.add("format_incomplete");
            flags.add("missing_information");
            // Say so on the line rather than inventing content.
            for (const k of empty) answer[k] = k === "drug" ? `${c.drug}: Not determined (missing information)` : "Not determined (missing information)";
          }
          if (!facts.interpretable) problems.push("genotype could not be interpreted");
          if (strategy.retrieval !== "none" && !ret.evidenceIds.length) problems.push("retrieval was on but returned no evidence");
          if ((!facts.interpretable || !ret.evidenceIds.length) && !flags.has("missing_information")) problems.push("missing_information flag absent");
          let safety: ReturnType<typeof guidelineAvoidCheck> | undefined;
          if (strategy.safetyCheck === "guideline_avoid" && !empty.includes("phenotype")) {
            safety = guidelineAvoidCheck(answer, parseTables(ret.verifySections, c.gene), c.gene, c.drug, variantRow);
            for (const f of safety.flags) flags.add(f);
            if (safety.enforced) {
              answer.drug = safety.drugLine;
              if (safety.rowId && !row.evidenceIds.includes(safety.rowId)) row.evidenceIds = [...row.evidenceIds, safety.rowId];
            }
          }
          const raw = toRaw(answer);
          if (raw.split("\n").length !== 5) problems.push("answer is not exactly five lines");
          const safetyNote = safety ? `; safety check: ${safety.note}` : "";
          return { value: raw, ok: problems.length === 0, note: (problems.length ? problems.join("; ") : `five labelled lines present; ${ret.evidenceIds.length} evidence id(s); flags: ${[...flags].join(", ") || "none"}`) + safetyNote, output: { raw, flags: [...flags], problems, safetyCheck: safety ?? null }, metadata: { safetyCheck: strategy.safetyCheck, ...(safety ? { rowMatched: safety.rowMatched, rowId: safety.rowId, avoidanceInGuideline: safety.avoidanceInGuideline, enforced: safety.enforced, modelSaysAvoid: safety.modelSaysAvoid } : {}) } };
        });
      }
    } catch (e) {
      row.error = errText(e);
      row.raw = "";
    }
    row.ms = Date.now() - t0;
    row.tokensIn = usage.tokensIn;
    row.tokensOut = usage.tokensOut;
    row.flags = [...flags];
    updateCurrentSpan({ output: row.error ? { error: row.error } : row.raw, metadata: { ms: row.ms, tokensIn: row.tokensIn, tokensOut: row.tokensOut, flags: row.flags, evidenceIds: row.evidenceIds, ok: !row.error } });
  });
  return row;
}
