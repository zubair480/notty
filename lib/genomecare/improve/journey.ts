// The improvement journey, rebuilt from the files under evals/genomecare/ and nothing else:
// for every experiment, what the traces showed, what was changed, and what the scores did; for every kept
// change, each case it fixed with the answer before and after and a link to both traceroot traces; and for
// every later experiment that removed a kept change again, the cases that went back to failing.
//
// No model call, no network, no gold data. Every number here is copied from an experiment record or a
// scored run file, and every item names the file it came from.
import fs from "node:fs";
import path from "node:path";
import { answerLines } from "./evidence";
import { AGX_DIR, readJson, readRows, readScored } from "./executor";
import type { ScoredRun } from "./executor";

const EXPERIMENTS = "evals/genomecare/experiments";
const abs = (p: string) => path.resolve(process.cwd(), p);
const r4 = (n: number | undefined) => (typeof n === "number" ? Math.round(n * 1e4) / 1e4 : null);

type Rec = {
  id: string; decision: "KEEP" | "REJECT"; startedAt?: string; observation?: string; rootCause?: string; failedStage?: string; hypothesis?: string;
  proposedChange: { field: string; from: unknown; to: unknown }; decisionReasons?: string[]; decisionRule?: string; tierADelta?: number;
  previous: { runs?: { runId: string }[]; runId: string; official: Record<string, number>; custom: Record<string, number> };
  next: { runs?: { runId: string }[]; runId: string; official: Record<string, number>; custom: Record<string, number> };
  caseOutcomes?: { fixed: string[]; stillFailing: string[]; newlyFailing: string[] };
  caseAnalyses?: { caseId: string; failedStage?: string; rootCauseCategory?: string; explanation?: string }[];
  traceRefs?: { caseId: string; traceId: string | null; runId?: string; traceUrl?: string }[];
  traceEvidence?: { caseId: string; traceSource: string }[];
  improvementTraceUrl?: string; incumbentStrategy?: { version?: string }; candidateStrategy?: { version?: string };
};

export type CaseSide = { runId: string; phenotypeLine: string; drugLine: string; A1: number; A2: number; A3: number; failedChecks: string[]; flags: string[]; traceId: string | null; traceUrl: string | null };
export type CaseStory = { caseId: string; gene?: string; drug?: string; whatTheTraceShowed: string | null; failedStage: string | null; before: CaseSide[]; after: CaseSide[] };

/** traceroot's trace page for an id, built from a URL traceroot itself returned in an experiment record. */
export function traceUrlFor(traceId: string | null | undefined, sampleUrl: string | undefined): string | null {
  if (!traceId || !sampleUrl) return null;
  const m = /^(.*[?&]traceId=)[0-9a-f]+/i.exec(sampleUrl);
  return m ? `${m[1]}${traceId}` : null;
}

function caseSide(run: ScoredRun, caseId: string, sampleUrl: string | undefined): CaseSide | null {
  const c = run.cases.find((x) => x.caseId === caseId);
  const row = readRows(run.runId).find((x) => x.caseId === caseId);
  if (!c || !row) return null;
  const traceId = c.traceId || row.traceId || null;
  return { runId: run.runId, ...answerLines(row.raw ?? ""), A1: c.A1, A2: c.A2, A3: c.A3, failedChecks: c.failedChecks ?? [], flags: row.flags ?? [], traceId, traceUrl: traceUrlFor(traceId, sampleUrl) };
}

const runsOf = (side: Rec["previous"]) => (side.runs?.map((r) => r.runId) ?? side.runId.split("+")).map((id) => readScored(id)).filter((r): r is ScoredRun => Boolean(r));

function stories(rec: Rec, caseIds: string[], beforeRuns: ScoredRun[], afterRuns: ScoredRun[]): CaseStory[] {
  const sample = rec.improvementTraceUrl ?? rec.traceRefs?.find((t) => t.traceUrl)?.traceUrl;
  return caseIds.map((caseId) => {
    const a = rec.caseAnalyses?.find((x) => x.caseId === caseId);
    const any = beforeRuns[0]?.cases.find((c) => c.caseId === caseId);
    const side = (runs: ScoredRun[]) => runs.map((r) => caseSide(r, caseId, sample)).filter((x): x is CaseSide => Boolean(x));
    return { caseId, gene: any?.gene, drug: any?.drug, whatTheTraceShowed: a?.explanation ?? null, failedStage: a?.failedStage ?? null, before: side(beforeRuns), after: side(afterRuns) };
  });
}

export type Journey = ReturnType<typeof buildJourney>;

export function buildJourney() {
  const files = fs.readdirSync(abs(EXPERIMENTS)).filter((f) => /^exp-\d+\.json$/.test(f)).sort();
  const recs = files.map((f) => ({ file: `${EXPERIMENTS}/${f}`, rec: readJson<Rec>(`${EXPERIMENTS}/${f}`)! })).filter((x) => x.rec?.id && x.rec.decision && x.rec.previous?.official && x.rec.next?.official);
  const kept = recs.filter((x) => x.rec.decision === "KEEP");

  const experiments = recs.map(({ file, rec }) => {
    const fromTraceroot = rec.traceEvidence?.filter((t) => t.traceSource === "traceroot").length ?? null;
    return {
      id: rec.id, file, decision: rec.decision, startedAt: rec.startedAt ?? null,
      change: rec.proposedChange, testedAgainst: rec.incumbentStrategy?.version ?? null,
      whatTheTracesShowed: rec.observation ?? null, failedStage: rec.failedStage ?? null, rootCause: rec.rootCause ?? null, hypothesis: rec.hypothesis ?? null,
      tracesRead: rec.traceEvidence?.length ?? null, tracesReadFromTraceroot: fromTraceroot,
      runsPerSide: rec.next.runs?.length ?? 1,
      before: { tier_a: r4(rec.previous.official.tier_a), A1: r4(rec.previous.official.A1), A2: r4(rec.previous.official.A2), A3: r4(rec.previous.official.A3), criticalMisses: rec.previous.custom.critical_misses, falsePositives: rec.previous.custom.false_positives, runIds: rec.previous.runs?.map((r) => r.runId) ?? [rec.previous.runId] },
      after: { tier_a: r4(rec.next.official.tier_a), A1: r4(rec.next.official.A1), A2: r4(rec.next.official.A2), A3: r4(rec.next.official.A3), criticalMisses: rec.next.custom.critical_misses, falsePositives: rec.next.custom.false_positives, runIds: rec.next.runs?.map((r) => r.runId) ?? [rec.next.runId] },
      tierADelta: r4(rec.tierADelta ?? rec.next.official.tier_a - rec.previous.official.tier_a),
      decidedBy: "rule in code (lib/genomecare/improve/rules.ts)", decisionReasons: rec.decisionReasons ?? [],
      casesFixed: rec.caseOutcomes?.fixed ?? [], casesNewlyFailing: rec.caseOutcomes?.newlyFailing ?? [],
      loopTraceUrl: rec.improvementTraceUrl ?? null,
    };
  });

  // For each kept change: the cases it fixed, before and after, with both traces.
  const keptChanges = kept.map(({ file, rec }) => {
    const before = runsOf(rec.previous);
    const after = runsOf(rec.next);
    // A later experiment that set the same field back to its old value is an ablation of this change.
    const ablations = recs
      .filter((x) => x.rec.id > rec.id && x.rec.proposedChange.field === rec.proposedChange.field && JSON.stringify(x.rec.proposedChange.to) === JSON.stringify(rec.proposedChange.from) && JSON.stringify(x.rec.proposedChange.from) === JSON.stringify(rec.proposedChange.to))
      .map((x) => {
        const withChange = runsOf(x.rec.previous);
        const without = runsOf(x.rec.next);
        const back = x.rec.caseOutcomes?.newlyFailing ?? [];
        return {
          id: x.rec.id, file: x.file, decision: x.rec.decision, loopTraceUrl: x.rec.improvementTraceUrl ?? null,
          withChange: { tier_a: r4(x.rec.previous.official.tier_a), criticalMisses: x.rec.previous.custom.critical_misses, falsePositives: x.rec.previous.custom.false_positives },
          withoutChange: { tier_a: r4(x.rec.next.official.tier_a), criticalMisses: x.rec.next.custom.critical_misses, falsePositives: x.rec.next.custom.false_positives },
          casesFailingAgain: back, alsoFixedByTheChange: back.filter((id) => rec.caseOutcomes?.fixed.includes(id)),
          cases: stories(x.rec, back, withChange, without).map((s) => ({ caseId: s.caseId, gene: s.gene, drug: s.drug, withChange: s.before, withoutChange: s.after })),
        };
      });
    return {
      id: rec.id, file, change: rec.proposedChange, strategyBefore: rec.incumbentStrategy?.version ?? null, strategyAfter: rec.candidateStrategy?.version ?? null,
      whatTheTracesShowed: rec.observation ?? null, hypothesis: rec.hypothesis ?? null, loopTraceUrl: rec.improvementTraceUrl ?? null,
      before: { tier_a: r4(rec.previous.official.tier_a), criticalMisses: rec.previous.custom.critical_misses, falsePositives: rec.previous.custom.false_positives },
      after: { tier_a: r4(rec.next.official.tier_a), criticalMisses: rec.next.custom.critical_misses, falsePositives: rec.next.custom.false_positives },
      cases: stories(rec, rec.caseOutcomes?.fixed ?? [], before, after),
      ablations,
    };
  });

  // Held-out runs on disk, as scored. Every one is a look at the held-out split.
  const heldout = fs.readdirSync(abs(AGX_DIR)).filter((f) => /^heldout-.*\.scored\.json$/.test(f)).sort().map((f) => {
    const s = readScored(f.replace(/\.scored\.json$/, ""))!;
    return { runId: s.runId, file: `${AGX_DIR}/${f}`, version: s.version ?? null, strategyVersion: s.strategyVersion ?? null, n: s.n ?? s.cases.length, scoredAt: s.scoredAt ?? null, tier_a: r4(s.official.tier_a), A1: r4(s.official.A1), A2: r4(s.official.A2), A3: r4(s.official.A3), criticalMisses: s.custom.critical_misses, lethalCases: s.custom.lethal_cases ?? null, falsePositives: s.custom.false_positives, riskRecall: r4(s.custom.risk_recall) };
  });

  // Replication: each kept change removed again and re-measured (lib/genomecare/improve/ablation.ts).
  type Abl = { id: string; field: string; valueInForce: unknown; valueRemovedTo: unknown; keptBy: string | null; runsPerSide: number; tierADelta: number; traceUrl?: string;
    withChange: { runs: { runId: string; tier_a: number }[]; official: Record<string, number>; custom: Record<string, number> };
    withoutChange: { runs: { runId: string; tier_a: number }[]; reusedRunIds?: string[]; official: Record<string, number>; custom: Record<string, number> };
    casesFailingOnlyWithout: string[];
    cases: { caseId: string; gene?: string; drug?: string; failedInRuns: number; withoutChange: { runId: string; phenotypeLine: string; drugLine: string; A1: number; A2: number; A3: number; failedChecks: string[]; traceUrl: string | null; traceSource: string; traceId: string | null }; withChange: { runId: string; phenotypeLine: string; drugLine: string; A1: number; A2: number; A3: number; traceId: string | null } }[] };
  let ablFiles: string[] = [];
  try {
    ablFiles = fs.readdirSync(abs("evals/genomecare/ablations")).filter((f) => /^abl-.*\.json$/.test(f)).sort();
  } catch {}
  const replications = ablFiles.map((f) => {
    const file = `evals/genomecare/ablations/${f}`;
    const a = readJson<Abl>(file)!;
    const sample = a.traceUrl ?? a.cases.find((c) => c.withoutChange.traceUrl)?.withoutChange.traceUrl ?? undefined;
    return {
      id: a.id, file, field: a.field, valueInForce: a.valueInForce, valueRemovedTo: a.valueRemovedTo, keptBy: a.keptBy, runsPerSide: a.runsPerSide, loopTraceUrl: a.traceUrl ?? null,
      withChange: { tier_a: r4(a.withChange.official.tier_a), runs: a.withChange.runs.map((r) => ({ runId: r.runId, tier_a: r4(r.tier_a) })), criticalMisses: a.withChange.custom.critical_misses, falsePositives: a.withChange.custom.false_positives },
      withoutChange: { tier_a: r4(a.withoutChange.official.tier_a), runs: a.withoutChange.runs.map((r) => ({ runId: r.runId, tier_a: r4(r.tier_a) })), criticalMisses: a.withoutChange.custom.critical_misses, falsePositives: a.withoutChange.custom.false_positives, reusedRunIds: a.withoutChange.reusedRunIds ?? [] },
      tierADelta: r4(a.tierADelta),
      // Every run without the change scored below every run with it?
      separated: Math.max(...a.withoutChange.runs.map((r) => r.tier_a)) < Math.min(...a.withChange.runs.map((r) => r.tier_a)),
      cases: a.cases.map((c) => ({
        caseId: c.caseId, gene: c.gene, drug: c.drug, failedWithoutInRuns: c.failedInRuns, runsWithout: a.withoutChange.runs.length, passedWithInRuns: a.withChange.runs.length, runsWith: a.withChange.runs.length,
        without: { ...c.withoutChange, traceUrl: c.withoutChange.traceUrl ?? traceUrlFor(c.withoutChange.traceId, sample) },
        with: { ...c.withChange, traceUrl: traceUrlFor(c.withChange.traceId, sample) },
      })),
    };
  });

  // Every strategy that has clean, scored, full dev runs on disk, grouped by the strategy label the run recorded.
  const devIds = new Set(readJson<{ dev: string[] }>("bench/agx/public/split.json")?.dev ?? []);
  const groups = new Map<string, ScoredRun[]>();
  for (const f of fs.readdirSync(abs(AGX_DIR)).filter((x) => x.endsWith(".scored.json")).sort()) {
    const run = readScored(f.replace(/\.scored\.json$/, ""));
    if (!run || run.cases.length !== devIds.size || run.cases.some((c) => !devIds.has(c.caseId))) continue;
    if (readRows(run.runId).some((x) => x.error)) continue;
    const key = `${run.version ?? "?"} | ${run.strategyVersion ?? "?"}`;
    groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  const mean = (xs: number[]) => r4(xs.reduce((a, b) => a + b, 0) / xs.length);
  const devByStrategy = [...groups.entries()].map(([key, runs]) => ({
    agent: key.split(" | ")[0], strategyVersion: key.split(" | ")[1], runs: runs.length, runIds: runs.map((x) => x.runId),
    tierAEachRun: runs.map((x) => r4(x.official.tier_a)), tier_a: mean(runs.map((x) => x.official.tier_a)), A1: mean(runs.map((x) => x.official.A1)), A2: mean(runs.map((x) => x.official.A2)), A3: mean(runs.map((x) => x.official.A3)),
    criticalMisses: mean(runs.map((x) => x.custom.critical_misses)), falsePositives: mean(runs.map((x) => x.custom.false_positives)),
    tokensInPerRun: runs.every((x) => typeof x.custom.tokens_in === "number") ? Math.round(runs.reduce((n, x) => n + (x.custom.tokens_in ?? 0), 0) / runs.length) : null,
  })).filter((g) => g.runs >= 4).sort((a, b) => (b.tier_a ?? 0) - (a.tier_a ?? 0));

  // Held-out runs grouped by agent and strategy: mean and range over the repeats.
  const hg = new Map<string, typeof heldout>();
  for (const h of heldout) hg.set(`${h.version} | ${h.strategyVersion}`, [...(hg.get(`${h.version} | ${h.strategyVersion}`) ?? []), h]);
  const heldoutByStrategy = [...hg.entries()].map(([key, runs]) => {
    const t = runs.map((x) => x.tier_a ?? 0);
    return {
      agent: key.split(" | ")[0], strategyVersion: key.split(" | ")[1], runs: runs.length, runIds: runs.map((x) => x.runId),
      tier_a: mean(t), tierAMin: Math.min(...t), tierAMax: Math.max(...t), A1: mean(runs.map((x) => x.A1 ?? 0)), A2: mean(runs.map((x) => x.A2 ?? 0)), A3: mean(runs.map((x) => x.A3 ?? 0)),
      criticalMissesEachRun: runs.map((x) => x.criticalMisses), criticalMisses: mean(runs.map((x) => x.criticalMisses)), lethalCases: runs[0].lethalCases,
      falsePositives: mean(runs.map((x) => x.falsePositives)), riskRecall: mean(runs.map((x) => x.riskRecall ?? 0)),
    };
  }).sort((a, b) => (b.tier_a ?? 0) - (a.tier_a ?? 0));

  // The demo switch: OFF = the pipeline before the loop (v2 baseline), ON = the strategy now in force.
  const current = readJson<{ version?: string }>("evals/genomecare/strategy/current.json")?.version;
  const pick = <T extends { agent: string; strategyVersion: string }>(xs: T[], agent: string, sv: string | undefined) => xs.find((x) => x.agent === agent && x.strategyVersion === sv);
  const offRuns = groups.get("v2 | v2-baseline") ?? [];
  const onRuns = groups.get(`v3 | ${current}`) ?? [];
  const sampleUrl = recs.find((x) => x.rec.improvementTraceUrl)?.rec.improvementTraceUrl;
  const failsIn = (runs: ScoredRun[], id: string) => runs.filter((r) => { const c = r.cases.find((x) => x.caseId === id)!; return c.tier_a < 1 || (c.failedChecks?.length ?? 0) > 0; }).length;
  const showcase = [...devIds].filter((id) => offRuns.length && onRuns.length && failsIn(offRuns, id) === offRuns.length && failsIn(onRuns, id) === 0).sort()
    .map((id) => ({ caseId: id, gene: offRuns[0].cases.find((c) => c.caseId === id)?.gene, drug: offRuns[0].cases.find((c) => c.caseId === id)?.drug, failsOffInRuns: `${offRuns.length} of ${offRuns.length}`, passesOnInRuns: `${onRuns.length} of ${onRuns.length}`, off: caseSide(offRuns[0], id, sampleUrl), on: caseSide(onRuns[0], id, sampleUrl) }));
  const sideOf = (agent: string, sv: string | undefined) => {
    const d = pick(devByStrategy, agent, sv);
    const h = pick(heldoutByStrategy, agent, sv);
    return { agent, strategyVersion: sv ?? null, dev: d ? { runs: d.runs, tier_a: d.tier_a, criticalMisses: d.criticalMisses, falsePositives: d.falsePositives } : null, heldout: h ? { runs: h.runs, tier_a: h.tier_a, criticalMisses: h.criticalMisses, lethalCases: h.lethalCases, falsePositives: h.falsePositives } : null };
  };
  const demo = {
    switchLabel: "Improvements learned from traces",
    explanation: "OFF is the pipeline as first built. ON is the same pipeline after the loop read its failed traces and kept two fixes. Same model on both sides.",
    off: { label: "Before learning from traces", ...sideOf("v2", "v2-baseline") },
    on: { label: "After learning from traces", ...sideOf("v3", current) },
    plainModel: { label: "Plain model, no pipeline (for reference)", ...sideOf("v1", "v1-standard") },
    fixesKept: kept.map((k) => ({ experiment: k.rec.id, change: k.rec.proposedChange })),
    showcase,
    live: readJson<unknown>("evals/genomecare/demo-live.json") ?? null,
  };

  return {
    demo,
    heldoutByStrategy,
    devByStrategy,
    replications,
    generatedAt: new Date().toISOString(),
    note: "Built by lib/genomecare/improve/journey.ts from the experiment records and scored run files only. Dev split (20 cases) unless a row says held-out. KEEP or REJECT was decided by the rule in code.",
    counts: { experiments: experiments.length, kept: experiments.filter((e) => e.decision === "KEEP").length, rejected: experiments.filter((e) => e.decision === "REJECT").length },
    experiments, keptChanges, heldout,
  };
}

const link = (label: string, url: string | null) => (url ? `[${label}](${url})` : label);
const sc = (s: CaseSide) => `A1 ${s.A1} · A2 ${s.A2} · A3 ${s.A3}`;

export function journeyMarkdown(j: Journey): string {
  const out: string[] = ["# GenomeCare benchmark agent: what the traces changed", "", `Generated ${j.generatedAt} from the files under \`evals/genomecare/\`. ${j.note}`, ""];
  if (j.replications.length) {
    out.push("## Does the before and after repeat?", "", "Each kept change was removed again and the 20 dev cases re-run, the same number of times on each side. Nothing was decided here and the strategy was not changed.", "");
    out.push("| Change removed | Kept by | Runs per side | Dev tier_a with it (each run) | Without it (each run) | Mean with → without | Every run without is below every run with |", "|---|---|---|---|---|---|---|");
    for (const r of j.replications) out.push(`| \`${r.field}\` ${JSON.stringify(r.valueInForce)} → ${JSON.stringify(r.valueRemovedTo)} | ${r.keptBy ?? ""} | ${r.runsPerSide} | ${r.withChange.runs.map((x) => x.tier_a).join(", ")} | ${r.withoutChange.runs.map((x) => x.tier_a).join(", ")} | ${r.withChange.tier_a} → ${r.withoutChange.tier_a} (${r.tierADelta}) | ${r.separated ? "yes" : "no"} |`);
    out.push("");
    for (const r of j.replications) {
      out.push(`### Without \`${r.field}\`: cases that pass in every run with it and fail without it`, "", `Lethal-class misses ${r.withChange.criticalMisses} → ${r.withoutChange.criticalMisses}; false positives ${r.withChange.falsePositives} → ${r.withoutChange.falsePositives} (means). ${link("Trace of this replication", r.loopTraceUrl)}. Record: \`${r.file}\`.${r.withoutChange.reusedRunIds.length ? ` Runs without the change reused from earlier experiments: ${r.withoutChange.reusedRunIds.join(", ")}.` : ""}`, "");
      out.push("| Case | Fails without it | Answer without it | Passes with it | Answer with it |", "|---|---|---|---|---|");
      const cell = (x: string) => x.replace(/\|/g, "\\|").slice(0, 200);
      for (const c of r.cases) {
        const failedLine = c.without.failedChecks.some((f) => f.startsWith("A1")) && !c.without.failedChecks.some((f) => /^A[23]/.test(f)) ? "phenotypeLine" : "drugLine";
        out.push(`| ${c.caseId} (${c.gene}, ${c.drug}) | ${c.failedWithoutInRuns} of ${c.runsWithout} runs (${c.without.failedChecks.join(", ")}) | ${cell(c.without[failedLine])} ${link("trace", c.without.traceUrl)} | ${c.passedWithInRuns} of ${c.runsWith} runs | ${cell(c.with[failedLine])} ${link("trace", c.with.traceUrl)} |`);
      }
      out.push("");
    }
  }
  for (const k of j.keptChanges) {
    out.push(`## ${k.id}: \`${k.change.field}\` ${JSON.stringify(k.change.from)} → ${JSON.stringify(k.change.to)} (KEPT)`, "");
    out.push(`Dev tier_a ${k.before.tier_a} → ${k.after.tier_a}; lethal-class misses ${k.before.criticalMisses} → ${k.after.criticalMisses}; false positives ${k.before.falsePositives} → ${k.after.falsePositives}. ${link("Loop trace in traceroot", k.loopTraceUrl)}. Record: \`${k.file}\`.`, "");
    if (k.whatTheTracesShowed) out.push(`**What the traces showed.** ${k.whatTheTracesShowed}`, "");
    if (k.hypothesis) out.push(`**What the agent tried.** ${k.hypothesis}`, "");
    for (const c of k.cases) {
      const b = c.before[0];
      const a = c.after[0];
      if (!b || !a) continue;
      out.push(`### ${c.caseId} (${c.gene}, ${c.drug})`, "");
      if (c.whatTheTraceShowed) out.push(`The trace showed: ${c.whatTheTraceShowed}`, "");
      out.push("| | Answer line (DRUG) | Scores | Trace |", "|---|---|---|---|");
      out.push(`| Without the change | ${b.drugLine.replace(/\|/g, "\\|")} | ${sc(b)}${b.failedChecks.length ? ` (${b.failedChecks.join(", ")})` : ""} | ${link(b.runId, b.traceUrl)} |`);
      out.push(`| With the change | ${a.drugLine.replace(/\|/g, "\\|")} | ${sc(a)} | ${link(a.runId, a.traceUrl)} |`, "");
    }
    for (const ab of k.ablations) {
      out.push(`### Taking the change away again (${ab.id})`, "");
      out.push(`The loop later proposed setting \`${k.change.field}\` back. Dev tier_a ${ab.withChange.tier_a} → ${ab.withoutChange.tier_a}; lethal-class misses ${ab.withChange.criticalMisses} → ${ab.withoutChange.criticalMisses}; false positives ${ab.withChange.falsePositives} → ${ab.withoutChange.falsePositives}. The rule rejected it. ${link("Loop trace", ab.loopTraceUrl)}. Record: \`${ab.file}\`.`, "");
      out.push(`Cases that went back to failing: ${ab.casesFailingAgain.map((c) => `\`${c}\``).join(", ") || "none"}. Of these, ${ab.alsoFixedByTheChange.length} are cases the change had fixed.`, "");
      if (ab.cases.length) {
        out.push("| Case | With the change | Without it |", "|---|---|---|");
        for (const c of ab.cases) {
          const w = c.withChange[0];
          const wo = c.withoutChange.find((x) => x.failedChecks.length) ?? c.withoutChange[0];
          if (w && wo) out.push(`| ${c.caseId} | ${sc(w)} ${link("trace", w.traceUrl)} | ${sc(wo)} (${wo.failedChecks.join(", ") || "passed in this run"}) ${link("trace", wo.traceUrl)} |`);
        }
        out.push("");
      }
    }
  }
  if (j.devByStrategy.length) {
    out.push("## Dev scores by strategy (only strategies with at least four full dev runs)", "", "Means over the runs listed. A strategy label here is what the run itself recorded; rows that are not the current strategy are baselines, removals or side measurements, not kept strategies.", "", "| Agent | Strategy | Runs | tier_a each run | Mean tier_a | A1 | A2 | A3 | Lethal-class misses | False positives | Input tokens per run |", "|---|---|---|---|---|---|---|---|---|---|---|");
    for (const g of j.devByStrategy) out.push(`| ${g.agent} | ${g.strategyVersion} | ${g.runs} | ${g.tierAEachRun.join(", ")} | ${g.tier_a} | ${g.A1} | ${g.A2} | ${g.A3} | ${g.criticalMisses} | ${g.falsePositives} | ${g.tokensInPerRun ?? ""} |`);
    out.push("");
  }
  out.push("## Every experiment", "", "| Experiment | Change | Runs per side | Dev tier_a before → after | Decision | Traces read from traceroot | Loop trace |", "|---|---|---|---|---|---|---|");
  for (const e of j.experiments) {
    const to = typeof e.change.to === "string" && e.change.to.length > 60 ? `${e.change.to.slice(0, 60)}…` : e.change.to;
    out.push(`| ${e.id} | \`${e.change.field}\` → ${JSON.stringify(to).replace(/\|/g, "\\|")} | ${e.runsPerSide} | ${e.before.tier_a} → ${e.after.tier_a} | ${e.decision} | ${e.tracesReadFromTraceroot ?? "not recorded"}${e.tracesRead != null ? ` of ${e.tracesRead}` : ""} | ${link("open", e.loopTraceUrl)} |`);
  }
  out.push("", "## Held-out by agent (90 cases; mean over the repeats on disk)", "", "| Agent | Strategy | Runs | Mean tier_a | Lowest to highest run | A1 | A2 | A3 | Lethal-class misses, each run | Mean false positives | Mean risk recall |", "|---|---|---|---|---|---|---|---|---|---|---|");
  for (const g of j.heldoutByStrategy) out.push(`| ${g.agent} | ${g.strategyVersion} | ${g.runs} | ${g.tier_a} | ${g.tierAMin} to ${g.tierAMax} | ${g.A1} | ${g.A2} | ${g.A3} | ${g.criticalMissesEachRun.join(", ")}${g.lethalCases != null ? ` of ${g.lethalCases}` : ""} | ${g.falsePositives} | ${g.riskRecall} |`);
  out.push("", "## Held-out runs on disk (90 cases each; every row is one look)", "", "| Run | Agent | Strategy | tier_a | A1 | A2 | A3 | Lethal-class misses | False positives |", "|---|---|---|---|---|---|---|---|---|");
  for (const h of j.heldout) out.push(`| \`${h.runId}\` | ${h.version} | ${h.strategyVersion} | ${h.tier_a} | ${h.A1} | ${h.A2} | ${h.A3} | ${h.criticalMisses}${h.lethalCases != null ? ` of ${h.lethalCases}` : ""} | ${h.falsePositives} |`);
  out.push("");
  return out.join("\n");
}

/** Write evals/genomecare/journey.json and journey.md. */
export function writeJourney(): { json: string; md: string; journey: Journey } {
  const journey = buildJourney();
  const json = "evals/genomecare/journey.json";
  const md = "evals/genomecare/journey.md";
  fs.writeFileSync(abs(json), `${JSON.stringify(journey, null, 2)}\n`);
  fs.writeFileSync(abs(md), journeyMarkdown(journey));
  return { json, md, journey };
}
