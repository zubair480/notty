// OBSERVE: pull each failed case's trace back from traceroot and reduce it to sanitized evidence.
// The trace is the primary source. If traceroot cannot return it, the case falls back to the runner's
// own stage log and is labelled "local-fallback": it is never presented as a traceroot read.
import { fetchTrace } from "../../tracing";

export const STAGES = ["genome_processing", "clinical_retrieval", "medication_check", "evidence_verification", "safety_validation"] as const;
export type Stage = (typeof STAGES)[number];

/** One line of the runner's JSONL (bench/agx/CONTRACT.md). */
export type RunRow = {
  runId: string; caseId: string; version: string; strategyVersion: string; model: string; raw: string;
  traceId?: string; ms?: number; tokensIn?: number; tokensOut?: number;
  stages?: Record<string, { ok?: boolean; ms?: number; note?: string }>;
  evidenceIds?: string[]; flags?: string[]; error?: string;
};
/** One case of the scored file. Only scores and check names are used: never gold strings. */
export type ScoredCase = { caseId: string; gene?: string; drug?: string; A1: number; A2: number; A3: number; tier_a: number; failedChecks: string[]; traceId?: string; ms?: number };

export type StageEvidence = { ok: boolean | null; status?: string; ms: number | null; note?: string; metadata?: unknown; output?: unknown };
export type CaseEvidence = {
  caseId: string;
  input: { gene?: string; drug?: string; genotype?: string };
  scores: { A1: number; A2: number; A3: number; tier_a: number };
  failedChecks: string[];
  traceId: string | null;
  traceSource: "traceroot" | "local-fallback";
  traceUrl?: string;
  fallbackReason?: string;
  fetchAttempts: number;
  spanNames: string[];
  stages: Record<string, StageEvidence>;
  modelCalls: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  /** From the runner's own output row: the agent's final answer and what it cited. */
  agentOutput: string;
  evidenceIds: string[];
  flags: string[];
  error?: string;
};

type Span = {
  span_id: string; parent_span_id: string | null; name: string; span_kind?: string; status?: string; status_message?: string | null;
  span_start_time?: string; span_end_time?: string | null; model_name?: string | null;
  input_tokens?: number | null; output_tokens?: number | null; input?: string | null; output?: string | null; metadata?: string | null;
};
export type TraceDetail = { trace_id: string; name?: string; trace_url?: string; spans?: Span[] };

// ---- sanitizing --------------------------------------------------------------------------------
/** Values of secret-looking environment variables. Used only to scrub; never logged or returned. */
function secretValues(): string[] {
  return Object.entries(process.env)
    .filter(([k, v]) => v && v.length >= 8 && /KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL/i.test(k))
    .map(([, v]) => v as string);
}
const TOKEN_SHAPED = /\b(sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})/g;

export function scrub(text: string, secrets: string[] = secretValues()): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join("[redacted]");
  return out.replace(TOKEN_SHAPED, "[redacted]");
}

/** Bounded copy of an arbitrary value: short strings, short arrays, shallow objects, secrets scrubbed. */
export function compact(value: unknown, secrets: string[] = secretValues(), depth = 0): unknown {
  if (typeof value === "string") {
    const s = scrub(value, secrets);
    return s.length > 300 ? `${s.slice(0, 300)}...` : s;
  }
  if (value === null || typeof value !== "object") return value;
  if (depth >= 3) return "[...]";
  if (Array.isArray(value)) return value.slice(0, 12).map((v) => compact(v, secrets, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 20).map(([k, v]) => [k, compact(v, secrets, depth + 1)]));
}

function parseJson(s: string | null | undefined): unknown {
  if (!s) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
const duration = (s: Span) => (s.span_start_time && s.span_end_time ? Math.max(0, Date.parse(s.span_end_time) - Date.parse(s.span_start_time)) : null);
const isError = (s: Span) => /error|fail/i.test(s.status ?? "");
const isModelCall = (s: Span) => /llm/i.test(s.span_kind ?? "") || Boolean(s.model_name);

/** Reduce a traceroot trace (GET /api/v1/public/traces/{id}?fields=full) to per-stage evidence. Pure. */
export function reduceTrace(trace: TraceDetail, secrets: string[] = []): Pick<CaseEvidence, "spanNames" | "stages" | "modelCalls" | "tokensIn" | "tokensOut" | "traceUrl"> {
  const spans = trace.spans ?? [];
  const stages: Record<string, StageEvidence> = {};
  for (const s of spans) {
    if (!(STAGES as readonly string[]).includes(s.name) && s.name !== "patient_analysis") continue;
    const meta = parseJson(s.metadata);
    const m = (meta && typeof meta === "object" ? meta : {}) as Record<string, unknown>;
    const out = parseJson(s.output);
    // Keep what the stage recorded about itself; drop SDK bookkeeping and fields repeated below.
    const own = Object.fromEntries(Object.entries(m).filter(([k]) => !/^(traceroot\.|ai\.|gen_ai\.)/.test(k) && !["stage", "ok", "ms", "caseId", "note"].includes(k)));
    const note = typeof m.note === "string" ? m.note : typeof out === "string" ? out : (s.status_message ?? undefined);
    stages[s.name] = {
      ok: typeof m.ok === "boolean" ? m.ok : s.status ? !isError(s) : null,
      status: s.status,
      ms: typeof m.ms === "number" ? m.ms : duration(s),
      ...(note ? { note: compact(note, secrets) as string } : {}),
      ...(Object.keys(own).length ? { metadata: compact(own, secrets) } : {}),
      ...(out !== undefined && typeof out !== "string" ? { output: compact(out, secrets) } : {}),
    };
  }
  const llm = spans.filter(isModelCall);
  // Token counts are reported on model-call spans; summing every span would double count parents.
  const sum = (k: "input_tokens" | "output_tokens") => llm.reduce((n, s) => n + (s[k] ?? 0), 0);
  return { spanNames: [...new Set(spans.map((s) => s.name))].slice(0, 40), stages, modelCalls: llm.length, tokensIn: sum("input_tokens"), tokensOut: sum("output_tokens"), traceUrl: trace.trace_url };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetchTrace with retries: ingestion can lag behind the run by a few seconds. */
export async function fetchTraceWithRetry(traceId: string, opts: { attempts?: number; baseMs?: number; fetcher?: (id: string) => Promise<unknown | undefined> } = {}): Promise<{ trace?: TraceDetail; attempts: number; reason?: string }> {
  const attempts = opts.attempts ?? 4;
  const fetcher = opts.fetcher ?? fetchTrace;
  let reason = "traceroot returned no trace";
  for (let i = 1; i <= attempts; i++) {
    try {
      const t = (await fetcher(traceId)) as TraceDetail | undefined;
      if (t?.spans?.length) return { trace: t, attempts: i };
      reason = t ? "traceroot returned the trace with no spans" : "traceroot returned no trace (not found, not ingested yet, or tracing disabled)";
    } catch (e) {
      reason = `traceroot request failed: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`;
    }
    if (i < attempts) await sleep((opts.baseMs ?? 2000) * 2 ** (i - 1));
  }
  return { attempts, reason };
}

export async function collectEvidence(input: { scored: ScoredCase; row?: RunRow; genotype?: string; attempts?: number; baseMs?: number; fetcher?: (id: string) => Promise<unknown | undefined> }): Promise<CaseEvidence> {
  const { scored, row } = input;
  const secrets = secretValues();
  const traceId = scored.traceId || row?.traceId || null;
  const base: CaseEvidence = {
    caseId: scored.caseId,
    input: { gene: scored.gene, drug: scored.drug, genotype: input.genotype },
    scores: { A1: scored.A1, A2: scored.A2, A3: scored.A3, tier_a: scored.tier_a },
    failedChecks: scored.failedChecks ?? [],
    traceId,
    traceSource: "local-fallback",
    fetchAttempts: 0,
    spanNames: [],
    stages: {},
    modelCalls: null,
    tokensIn: row?.tokensIn ?? null,
    tokensOut: row?.tokensOut ?? null,
    agentOutput: scrub(row?.raw ?? "", secrets).slice(0, 1200),
    evidenceIds: (row?.evidenceIds ?? []).slice(0, 20),
    flags: (row?.flags ?? []).slice(0, 20),
    ...(row?.error ? { error: scrub(row.error, secrets).slice(0, 300) } : {}),
  };
  const fallback = (reason: string, attempts: number): CaseEvidence => ({
    ...base,
    fallbackReason: reason,
    fetchAttempts: attempts,
    spanNames: Object.keys(row?.stages ?? {}),
    stages: Object.fromEntries(Object.entries(row?.stages ?? {}).map(([k, v]) => [k, { ok: v.ok ?? null, ms: v.ms ?? null, note: v.note ? (compact(v.note, secrets) as string) : undefined }])),
  });
  if (!traceId) return fallback("the run recorded no traceId for this case", 0);
  const got = await fetchTraceWithRetry(traceId, input);
  if (!got.trace) return fallback(got.reason ?? "traceroot returned no trace", got.attempts);
  const reduced = reduceTrace(got.trace, secrets);
  return { ...base, ...reduced, traceSource: "traceroot", fetchAttempts: got.attempts, tokensIn: reduced.tokensIn || base.tokensIn, tokensOut: reduced.tokensOut || base.tokensOut };
}

// ---- contrast: what the same case was answered in other dev runs ---------------------------------
/** One answer a dev case received in some scored dev run. Scores only: never the expected answer. */
export type OtherAnswer = { runId: string; strategyVersion?: string; phenotypeLine: string; drugLine: string; A1: number; A2: number; A3: number };

const lineOf = (raw: string, label: string) => (new RegExp(`^${label}:[ \\t]*(.*)$`, "m").exec(raw)?.[1] ?? "").trim().slice(0, 260);
export const answerLines = (raw: string) => ({ phenotypeLine: lineOf(raw, "PHENOTYPE"), drugLine: lineOf(raw, "DRUG") });

/**
 * Distinct answers, at most `max`, chosen so that differently scored ones come first: the analyst can then
 * see which wording or call scored and which did not. Pure.
 */
export function contrastAnswers(all: OtherAnswer[], max = 5): OtherAnswer[] {
  const seen = new Set<string>();
  const groups = new Map<string, OtherAnswer[]>();
  for (const a of all) {
    const key = `${a.phenotypeLine}|${a.drugLine}`.toLowerCase().replace(/[^a-z0-9|]+/g, " ").trim();
    if (!a.drugLine || seen.has(key)) continue;
    seen.add(key);
    const g = `${a.A1}/${a.A2}/${a.A3}`;
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  const ordered = [...groups.values()].sort((x, y) => y[0].A1 + y[0].A2 + y[0].A3 - (x[0].A1 + x[0].A2 + x[0].A3));
  const out: OtherAnswer[] = [];
  for (let i = 0; out.length < max && ordered.some((g) => g[i]); i++) for (const g of ordered) if (g[i] && out.length < max) out.push(g[i]);
  return out;
}
