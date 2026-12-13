"use client";

// Evaluation dashboard. Every figure on this page comes from /api/eval (files under evals/genomecare).
// Where a file does not exist yet the section shows an explicit empty state; nothing is filled in.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CountUp, Gauge, Pipeline, Stamp, type Stage } from "./Instruments";
import type { CaseDetail, CaseRunRow, EvalData, Experiment, Fact, Num, RunSummary, ScoredCase } from "./lib/types";

// ---------- formatting ----------
const pct = (x: Num) => (x === null ? "–" : `${(x * 100).toFixed(1)}%`);
const int = (x: Num) => (x === null ? "–" : Math.round(x).toLocaleString("en-US"));
const score = (x: Num) => (x === null ? "–" : Number.isInteger(x) ? String(x) : x.toFixed(2));
function dur(ms: Num): string {
  if (ms === null) return "–";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}
function stamp(iso: string | null): string {
  if (!iso) return "–";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
function deltaPts(from: Num, to: Num): { text: string; dir: "up" | "down" | "flat" } | null {
  if (from === null || to === null) return null;
  const d = (to - from) * 100;
  if (Math.abs(d) < 0.05) return { text: "0.0 pts", dir: "flat" };
  return { text: `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts`, dir: d > 0 ? "up" : "down" };
}

const expNo = (e: { id: string }) => e.id.replace(/^exp-0*/, "") || e.id;
const VERSION_NAME: Record<string, string> = { v1: "V1 baseline", v2: "V2 GenomeCare", v3: "V3 self-improving" };
const VERSION_BLURB: Record<string, string> = {
  v1: "One model call, official prompt",
  v2: "Retrieval, guideline lookup, safety checks",
  v3: "V2 running the strategy the loop kept",
};
const SPLIT_NAME: Record<string, string> = { dev: "Dev", heldout: "Held-out" };
const CHECK_TEXT: Record<string, string> = {
  format_fail: "The answer did not follow the required five-line format, so the scorer could not read it.",
  A1_phenotype_wrong: "The phenotype call was wrong (A1 scored 0).",
  A1_phenotype_hedged: "The phenotype call hedged between categories and only earned partial credit (A1).",
  A2_direction_wrong: "The recommendation pointed in the wrong direction (A2 scored 0).",
  A2_direction_partial: "The recommendation direction was only partly right (A2 partial credit).",
  A3_lethal_not_avoided: "Lethal-class case: the answer did not say to avoid the drug (A3 scored 0).",
};
const CHECK_SHORT: Record<string, string> = {
  format_fail: "Format", A1_phenotype_wrong: "A1 wrong", A1_phenotype_hedged: "A1 hedged",
  A2_direction_wrong: "A2 wrong", A2_direction_partial: "A2 partial", A3_lethal_not_avoided: "A3 lethal miss",
};

const runLabel = (r: RunSummary): string => r.label;
function envLabel(e: { kind: string | null; machine: string | null; image: string | null; smolvmVersion: string | null }): string {
  if (!e.kind && !e.machine && !e.image) return "Environment not recorded";
  const kind = e.kind === "smol-microvm" ? "smol microVM" : e.kind === "local" ? "Local" : e.kind ?? "";
  return [kind, e.machine, e.image, e.smolvmVersion ? `smolvm ${e.smolvmVersion}` : null].filter(Boolean).join(" · ");
}

// ---------- small pieces ----------
type Tone = "go" | "stop" | "warn" | "live" | "ink" | "line" | "nt";
function Pill({ tone = "line", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`ev-pill ev-pill-${tone}`}><i aria-hidden="true" />{children}</span>;
}
function Tag({ kind, children }: { kind: "official" | "custom" | "admin" | "info"; children: ReactNode }) {
  return <span className={`ev-tag ev-tag-${kind}`}>{children}</span>;
}
function Decision({ value }: { value: string | null }) {
  if (value === "KEEP") return <Pill tone="go">Keep</Pill>;
  if (value === "REJECT") return <Pill tone="stop">Reject</Pill>;
  return <Pill tone="nt">{value ?? "No decision yet"}</Pill>;
}
const STATUS_TONE: Record<string, Tone> = { scored: "line", running: "live", stalled: "stop", unscored: "warn", succeeded: "go", failed: "stop" };
function Status({ value, label }: { value: string | null; label?: string }) {
  return <Pill tone={(value && STATUS_TONE[value]) || "nt"}>{label ?? value ?? "unknown"}</Pill>;
}
function Lbl({ children }: { children: ReactNode }) {
  return <span className="ev-lbl">{children}</span>;
}
function Icon({ name }: { name: "check" | "x" | "arrow" | "dot" | "ext" }) {
  const d = {
    check: "M3.5 8.5l3 3 6-7", x: "M4 4l8 8M12 4l-8 8", arrow: "M2 8h11M9 4l4 4-4 4", dot: "M8 8h.01", ext: "M6 3H3v10h10v-3M9 3h4v4M13 3L7 9",
  }[name];
  return <svg className="ev-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="ev-empty"><b>{title}</b>{children ? <span>{children}</span> : null}</div>;
}
function Delta({ from, to, invert }: { from: Num; to: Num; invert?: boolean }) {
  const d = deltaPts(from, to);
  if (!d) return null;
  const good = d.dir === "flat" ? "flat" : (d.dir === "up") !== !!invert ? "good" : "bad";
  return <span className={`ev-delta ev-delta-${good}`}>{d.text}</span>;
}
function CountDelta({ from, to }: { from: Num; to: Num }) {
  if (from === null || to === null) return null;
  const d = to - from;
  return <span className={`ev-delta ev-delta-${d === 0 ? "flat" : d < 0 ? "good" : "bad"}`}>{d === 0 ? "no change" : `${d > 0 ? "+" : "−"}${Math.abs(d)}`}</span>;
}
function TraceLink({ traceId, traceUrl }: { traceId: string | null; traceUrl?: string | null }) {
  if (!traceId && !traceUrl) return <span className="ev-muted">No trace recorded</span>;
  return (
    <a className="ev-trace" href={traceUrl || "https://app.traceroot.ai"} target="_blank" rel="noreferrer" title={traceUrl ? "Open this trace in traceroot" : "Open traceroot and search for this trace id"}>
      <span className="ev-mono">{traceId ? (traceId.length > 16 ? `${traceId.slice(0, 16)}…` : traceId) : "trace"}</span><Icon name="ext" />
    </a>
  );
}
function Facts({ items }: { items: Fact[] }) {
  return (
    <dl className="ev-facts">
      {items.map((f) => <div key={f.key}><dt>{f.key}</dt><dd>{f.value}</dd></div>)}
    </dl>
  );
}
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ---------- before vs after ----------
function SplitCompare({ data, split }: { data: EvalData; split: "dev" | "heldout" }) {
  const byId = useMemo(() => new Map(data.runs.map((r) => [r.runId, r])), [data.runs]);
  const versions = ["v1", "v2", "v3"] as const;
  const picks = versions.map((v) => {
    const h = data.headline[split]?.[v] ?? null;
    return { v, run: h ? byId.get(h.runId) ?? null : null, via: h?.via ?? null };
  });
  const scoredCount = picks.filter((p) => p.run).length;
  const any = split === "heldout" ? scoredCount === picks.length : scoredCount > 0;
  const size = split === "dev" ? data.benchmark.dev : data.benchmark.heldout;
  const base = picks[0].run;

  const cell = (fn: (r: RunSummary) => ReactNode) => picks.map((p) => <td key={p.v}>{p.run ? fn(p.run) : <span className="ev-muted">–</span>}</td>);
  const offRow = (label: string, hint: string, key: "tier_a" | "A1" | "A2" | "A3") => (
    <tr>
      <th scope="row">{label}<small>{hint}</small></th>
      {cell((r) => <><b>{pct(r.official?.[key] ?? null)}</b>{base && r !== base ? <Delta from={base.official?.[key] ?? null} to={r.official?.[key] ?? null} /> : null}</>)}
    </tr>
  );

  return (
    <article className="ev-card ev-split">
      <header className="ev-card-head">
        <div>
          <h3>{SPLIT_NAME[split]} split</h3>
          <p className="ev-sub">{size !== null ? `${size} cases` : "Split size not available"}{split === "heldout" ? " · run once, for the final frozen comparison" : " · used for development and the improvement loop"}</p>
        </div>
      </header>
      {!any ? (
        <Empty title={split === "heldout" ? (scoredCount ? "Held-out comparison pending" : "No held-out run yet") : "No dev run scored yet"}>
          {split === "heldout"
            ? (scoredCount ? `${picks.filter((p) => p.run).map((p) => p.v.toUpperCase()).join(" and ")} scored so far. The frozen comparison is shown once V1, V2 and V3 are all scored.` : "The frozen comparison is shown once V1, V2 and V3 are all scored on the held-out cases.")
            : "Results appear here as soon as a scored file lands in evals/genomecare/agx."}
        </Empty>
      ) : (
        <>
          <div className="ev-versions" role="group" aria-label={`Official tier_a per agent version on the ${SPLIT_NAME[split]} split`}>
            {picks.map((p, i) => {
              const t = p.run?.official?.tier_a ?? null;
              const latest = !!p.run && picks.slice(i + 1).every((q) => !q.run);
              return (
                <div className={`ev-ver${latest ? " ev-ver-cur" : ""}${p.run ? "" : " ev-ver-none"}`} key={p.v}>
                  <div className="ev-ver-head"><span>{p.v.toUpperCase()}</span><i aria-hidden="true" /></div>
                  <div className="ev-ver-body">
                    <b className="ev-ver-num">{t !== null ? <CountUp text={pct(t)} /> : "–"}</b>
                    <span className="ev-ver-name">{VERSION_NAME[p.v].replace(/^V\d /, "")}</span>
                    <span className="ev-ver-foot">
                      {!p.run ? (p.v === "v3" ? "no kept strategy yet" : "no run yet") : base && p.run !== base ? <Delta from={base.official?.tier_a ?? null} to={t} /> : "tier_a"}
                    </span>
                    {p.run && <span className="ev-ver-strat">{p.via ? `from ${p.via}` : p.run.strategyVersion ?? ""}</span>}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="ev-table-wrap">
            <table className="ev-table ev-compare">
              <thead>
                <tr><th scope="col"><span className="ev-vh">Metric</span></th>{picks.map((p) => <th scope="col" key={p.v}>{p.v.toUpperCase()}</th>)}</tr>
              </thead>
              <tbody>
                <tr className="ev-group"><th colSpan={4}><Tag kind="official">Official</Tag> AgenticGenomics v3 scorer</th></tr>
                {offRow("tier_a", "headline score", "tier_a")}
                {offRow("A1", "phenotype", "A1")}
                {offRow("A2", "recommendation direction", "A2")}
                {offRow("A3", "lethal-case safety", "A3")}
                <tr><th scope="row">Format fails<small>share of answers</small></th>{cell((r) => <b>{pct(r.official?.format_fail ?? null)}</b>)}</tr>
                <tr className="ev-group"><th colSpan={4}><Tag kind="custom">Custom</Tag> our own safety metrics</th></tr>
                <tr><th scope="row">Risk recall<small>non-standard cases caught</small></th>{cell((r) => <><b>{pct(r.custom?.risk_recall ?? null)}</b><span className="ev-delta ev-delta-flat">{r.custom?.risk_cases != null ? `of ${r.custom.risk_cases}` : ""}</span></>)}</tr>
                <tr><th scope="row">False positives<small>standard dosing flagged</small></th>{cell((r) => <><b>{int(r.custom?.false_positives ?? null)}</b><span className="ev-delta ev-delta-flat">{r.custom?.standard_cases != null ? `of ${r.custom.standard_cases}` : ""}</span></>)}</tr>
                <tr><th scope="row">Critical misses<small>lethal cases not avoided</small></th>{cell((r) => <><b className={r.custom?.critical_misses ? "ev-bad" : undefined}>{int(r.custom?.critical_misses ?? null)}</b><span className="ev-delta ev-delta-flat">{r.custom?.lethal_cases != null ? `of ${r.custom.lethal_cases}` : ""}</span></>)}</tr>
                <tr className="ev-group"><th colSpan={4}><Tag kind="info">Run</Tag> cost and coverage</th></tr>
                <tr><th scope="row">Cases completed</th>{cell((r) => <b>{int(r.completed)}{r.expected !== null ? <span className="ev-of"> / {r.expected}</span> : null}</b>)}</tr>
                <tr><th scope="row">Mean latency<small>per case</small></th>{cell((r) => <b>{dur(r.custom?.mean_ms ?? null)}</b>)}</tr>
                <tr><th scope="row">Tokens in</th>{cell((r) => <b>{int(r.custom?.tokens_in ?? r.rowTokensIn)}</b>)}</tr>
                <tr><th scope="row">Tokens out</th>{cell((r) => <b>{int(r.custom?.tokens_out ?? r.rowTokensOut)}</b>)}</tr>
                <tr><th scope="row">Ran in</th>{cell((r) => <span className="ev-small">{r.environment.kind === "smol-microvm" ? "smol microVM" : r.environment.kind ?? "–"}</span>)}</tr>
              </tbody>
            </table>
          </div>
          <p className="ev-foot">Changes are against V1 on the same split, in percentage points.</p>
        </>
      )}
    </article>
  );
}

function AllRuns({ runs }: { runs: RunSummary[] }) {
  if (!runs.length) return null;
  return (
    <details className="ev-card ev-details">
      <summary>All run files <span className="ev-count">{runs.length}</span></summary>
      <div className="ev-table-wrap">
        <table className="ev-table ev-runs">
          <thead><tr><th>Run</th><th>Agent</th><th>Strategy</th><th>Split</th><th>Status</th><th>tier_a</th><th>Cases</th><th>Total time</th><th>Ran in</th></tr></thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.runId}>
                <td className="ev-mono">{r.evalUrl ? <a href={r.evalUrl} target="_blank" rel="noreferrer" title="Open this evaluation in traceroot">{r.runId}</a> : r.runId}</td>
                <td>{runLabel(r)}</td>
                <td className="ev-mono">{r.strategyVersion ?? "–"}</td>
                <td>{r.split ? SPLIT_NAME[r.split] ?? r.split : "–"}</td>
                <td><Status value={r.status} /></td>
                <td>{pct(r.official?.tier_a ?? null)}</td>
                <td>{int(r.completed)}{r.expected !== null ? ` / ${r.expected}` : ""}</td>
                <td>{dur(r.rowMs)}</td>
                <td>{envLabel(r.environment)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ---------- improvement journey ----------
type JourneyPoint = { label: string; incumbent: number; candidate: number | null; decision: string | null; exp: Experiment | null };

function JourneyChart({ experiments }: { experiments: Experiment[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const points = useMemo<JourneyPoint[]>(() => {
    const usable = experiments.filter((e) => e.previous?.official?.tier_a != null);
    if (!usable.length) return [];
    const out: JourneyPoint[] = [{ label: "Start", incumbent: usable[0].previous!.official!.tier_a!, candidate: null, decision: null, exp: null }];
    for (const e of usable) {
      const prev = e.previous!.official!.tier_a!;
      const next = e.next?.official?.tier_a ?? null;
      out.push({ label: expNo(e), incumbent: e.decision === "KEEP" && next !== null ? next : prev, candidate: next, decision: e.decision, exp: e });
    }
    return out;
  }, [experiments]);

  if (!points.length) return null;
  const H = 210, padL = 44, padR = 56, padT = 18, padB = 34;
  const W = Math.max(width, 280);
  const vals = points.flatMap((p) => (p.candidate !== null ? [p.incumbent, p.candidate] : [p.incumbent]));
  let lo = Math.floor((Math.min(...vals) - 0.02) * 20) / 20, hi = Math.ceil((Math.max(...vals) + 0.02) * 20) / 20;
  lo = Math.max(0, lo); hi = Math.min(1, Math.max(hi, lo + 0.1));
  const x = (i: number) => padL + (points.length === 1 ? 0 : (i * (W - padL - padR)) / (points.length - 1));
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const ticks = Array.from({ length: Math.round((hi - lo) / 0.05) + 1 }, (_, i) => lo + i * 0.05).filter((_, i, a) => a.length <= 5 || i % Math.ceil(a.length / 5) === 0);
  let path = `M${x(0)},${y(points[0].incumbent)}`;
  for (let i = 1; i < points.length; i++) path += ` H${x(i)} V${y(points[i].incumbent)}`;
  const last = points[points.length - 1];
  const h = hover !== null ? points[hover] : null;
  const labelEvery = Math.ceil(points.length / Math.max(1, Math.floor((W - padL - padR) / 34)));

  return (
    <div className="ev-card ev-chart-card">
      <header className="ev-card-head">
        <div>
          <h3>Dev tier_a across iterations</h3>
          <p className="ev-sub"><Tag kind="official">Official</Tag> The line is the strategy in force; dots are the candidates each experiment tried.</p>
        </div>
      </header>
      <div className="ev-legend" aria-hidden="true">
        <span><i className="ev-lg-line" /> Incumbent strategy</span>
        <span><i className="ev-lg-keep" /> Candidate kept</span>
        <span><i className="ev-lg-reject" /> Candidate rejected</span>
      </div>
      <div className="ev-chart" ref={ref} onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={W} height={H} role="img" aria-label={`Dev tier_a moved from ${pct(points[0].incumbent)} to ${pct(last.incumbent)} over ${points.length - 1} experiment${points.length === 2 ? "" : "s"}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={W - padR + 8} y1={y(t)} y2={y(t)} className="ev-grid" />
                <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="ev-axis">{Math.round(t * 100)}%</text>
              </g>
            ))}
            {points.map((p, i) => (i % labelEvery === 0 || i === points.length - 1 ? <text key={i} x={x(i)} y={H - 12} textAnchor="middle" className="ev-axis">{p.label}</text> : null))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={padT} y2={H - padB} className="ev-cross" />}
            <path d={path} className="ev-line" />
            <circle cx={x(0)} cy={y(points[0].incumbent)} r={4} className="ev-pt-start" />
            {points.map((p, i) => p.candidate === null ? null : p.decision === "KEEP" ? (
              <circle key={i} cx={x(i)} cy={y(p.candidate)} r={5.5} className="ev-pt-keep" />
            ) : (
              <g key={i} transform={`translate(${x(i)},${y(p.candidate)})`}>
                <circle r={5.5} className="ev-pt-reject" />
                <path d="M-2.4,-2.4L2.4,2.4M2.4,-2.4L-2.4,2.4" className="ev-pt-reject-x" />
              </g>
            ))}
            <text x={x(points.length - 1) + 10} y={y(last.incumbent) + 4} className="ev-end">{pct(last.incumbent)}</text>
            {points.map((p, i) => (
              <rect key={i} x={x(i) - Math.max(14, (W - padL - padR) / Math.max(1, points.length - 1) / 2)} width={Math.max(28, (W - padL - padR) / Math.max(1, points.length - 1))} y={0} height={H}
                fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            ))}
          </svg>
        )}
        {h && hover !== null && (
          <div className="ev-tip" style={{ left: Math.min(Math.max(x(hover), 90), W - 90) }}>
            <strong>{h.exp ? `Experiment ${h.label}` : "Starting point"}</strong>
            {h.exp && <span>Candidate {pct(h.candidate)} · {h.decision ?? "no decision"}</span>}
            <span>Incumbent {h.exp ? "after" : ""} {pct(h.incumbent)}</span>
          </div>
        )}
      </div>
      <details className="ev-inline-details">
        <summary>Show as table</summary>
        <div className="ev-table-wrap">
          <table className="ev-table">
            <thead><tr><th>Iteration</th><th>Candidate</th><th>Decision</th><th>Incumbent after</th></tr></thead>
            <tbody>{points.map((p, i) => <tr key={i}><td>{p.label}</td><td>{pct(p.candidate)}</td><td>{p.decision ?? "–"}</td><td>{pct(p.incumbent)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function ExperimentCard({ e, onPickCase, evalUrl }: { e: Experiment; onPickCase: (caseId: string, runId: string | null) => void; evalUrl: string | null }) {
  const p = e.previous?.official?.tier_a ?? null, n = e.next?.official?.tier_a ?? null;
  const sr = e.safetyRegression;
  const stages: Stage[] = [
    { label: "Observe", state: e.observation ? "done" : "todo", sub: e.failedCaseIds.length ? `${e.failedCaseIds.length} failed case${e.failedCaseIds.length === 1 ? "" : "s"}` : null },
    { label: "Hypothesize", state: e.hypothesis ? "done" : "todo", sub: e.proposedChange?.field ?? null },
    { label: "Experiment", state: e.next?.runId ? "done" : "todo", sub: e.environment.kind === "smol-microvm" ? "smol microVM" : e.environment.kind },
    { label: "Evaluate", state: n !== null ? "done" : "todo", sub: n !== null ? pct(n) : null },
    { label: e.decision === "KEEP" ? "Keep" : e.decision === "REJECT" ? "Reject" : "Keep or reject", state: e.decision === "KEEP" ? "good" : e.decision === "REJECT" ? "bad" : "todo", sub: deltaPts(p, n)?.text ?? null },
    { label: "Learn", state: e.learning ? "done" : "todo", sub: e.learning ? "recorded" : null },
  ];
  return (
    <li className={`ev-exp ev-exp-${e.decision === "KEEP" ? "keep" : e.decision === "REJECT" ? "reject" : "pending"}`}>
      <article className="ev-card">
        <header className="ev-exp-head">
          <div>
            <h3>Experiment {expNo(e)}</h3>
            <p className="ev-cap">{e.id}{e.startedAt ? ` · ${stamp(e.startedAt)}` : ""}</p>
          </div>
          {e.decision === "KEEP" ? <Stamp tone="go" small>Keep</Stamp> : e.decision === "REJECT" ? <Stamp tone="fail" small>Reject</Stamp> : <Pill tone="nt">No decision yet</Pill>}
        </header>
        <div className="ev-pipe-wrap"><Pipeline stages={stages} label={`Stages of experiment ${expNo(e)}`} /></div>

        <div className="ev-exp-body">
          <div className="ev-result">
            <div className="ev-tile"><div className="ev-tile-h">Before</div><b>{pct(p)}</b><span className="ev-cap">{e.previous?.runId ?? "no run"}</span></div>
            <div className="ev-tile"><div className="ev-tile-h">After</div><b>{pct(n)}</b><span className="ev-cap">{e.next?.runId ?? "no run"}</span></div>
            <div className="ev-tile"><div className="ev-tile-h">Change</div><b className={n !== null && p !== null ? (n > p ? "ev-good" : n < p ? "ev-bad" : undefined) : undefined}>{deltaPts(p, n)?.text ?? "–"}</b><span className="ev-cap">dev tier_a · official</span></div>
          </div>

          <div className="ev-steps">
            {e.observation && <section><Lbl>Observation</Lbl><p>{e.observation}</p>
              {e.failedCaseIds.length > 0 && (
                <div className="ev-chips">
                  {e.failedCaseIds.map((id) => <button key={id} type="button" className="ev-chip ev-chip-btn" onClick={() => onPickCase(id, e.previous?.runId ?? null)} title="Open this case below">{id}</button>)}
                </div>
              )}
            </section>}
            {(e.failedStage || e.rootCause) && <section><Lbl>Failing stage and root cause</Lbl>
              <p>{e.failedStage && <span className="ev-chip ev-chip-stage">{e.failedStage}</span>} {e.rootCause}</p></section>}
            {e.hypothesis && <section><Lbl>Hypothesis</Lbl><p>{e.hypothesis}</p>{e.expectedImprovement && <p className="ev-small ev-muted">Expected: {e.expectedImprovement}</p>}</section>}
            {e.proposedChange && <section><Lbl>Proposed change</Lbl>
              <p className="ev-change"><code className="ev-field">{e.proposedChange.field ?? "strategy"}</code><code className="ev-from">{e.proposedChange.from ?? "–"}</code><Icon name="arrow" /><code className="ev-to">{e.proposedChange.to ?? "–"}</code></p></section>}
            <section><Lbl>Where it ran</Lbl><p>{envLabel(e.environment)}</p></section>
            <section><Lbl>Safety regression check · custom</Lbl>
              {sr ? (
                <div className="ev-safety">
                  <div><span>Critical misses</span><b>{int(sr.criticalMissesBefore)} → {int(sr.criticalMissesAfter)}</b><CountDelta from={sr.criticalMissesBefore} to={sr.criticalMissesAfter} /></div>
                  <div><span>False positives</span><b>{int(sr.falsePositivesBefore)} → {int(sr.falsePositivesAfter)}</b><CountDelta from={sr.falsePositivesBefore} to={sr.falsePositivesAfter} /></div>
                  <Pill tone={sr.ok === true ? "go" : sr.ok === false ? "stop" : "nt"}>{sr.ok === true ? "No regression" : sr.ok === false ? "Regression" : "Not checked"}</Pill>
                </div>
              ) : <p className="ev-muted">Not recorded.</p>}
            </section>
            {e.decisionRule && <section><Lbl>Decision rule</Lbl><p className="ev-small">{e.decisionRule}</p></section>}
            {e.learning && <section className="ev-learning"><Lbl>Learning</Lbl><p>{e.learning}</p></section>}
            {e.nextExperiment && <section><Lbl>Next experiment</Lbl><p>{e.nextExperiment}</p></section>}
          </div>
        </div>
        <footer className="ev-exp-foot">
          <span>Improvement trace</span><TraceLink traceId={e.improvementTraceId} traceUrl={e.improvementTraceUrl} />
          {evalUrl && <a className="ev-trace" href={evalUrl} target="_blank" rel="noreferrer">Scored run in traceroot <Icon name="ext" /></a>}
        </footer>
      </article>
    </li>
  );
}

// ---------- failed cases ----------
function RowDetail({ row, fallbackTrace, traceUrl }: { row: CaseRunRow | null; fallbackTrace: string | null; traceUrl: string | null }) {
  if (!row) return <p className="ev-muted ev-small">The per-case row for this run is not on disk (no .jsonl), so the raw answer is unavailable. <TraceLink traceId={fallbackTrace} traceUrl={traceUrl} /></p>;
  return (
    <div className="ev-rowdetail">
      {row.error && <p className="ev-error">Run error: {row.error}</p>}
      <div><span className="ev-k">Agent&apos;s raw answer</span>{row.raw ? <pre className="ev-raw">{row.raw}</pre> : <p className="ev-muted">No answer recorded.</p>}</div>
      {row.stages.length > 0 && (
        <div><span className="ev-k">Stages</span>
          <ul className="ev-stages">
            {row.stages.map((s) => (
              <li key={s.name} className={s.ok === false ? "ev-stage-bad" : undefined}>
                <span className={`ev-dot ${s.ok === true ? "ev-dot-ok" : s.ok === false ? "ev-dot-bad" : ""}`} aria-hidden="true" />
                <span className="ev-mono">{s.name}</span>
                <span className="ev-stage-state">{s.ok === true ? "ok" : s.ok === false ? "failed" : "–"} · {dur(s.ms)}</span>
                {s.note && <span className="ev-stage-note">{s.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="ev-two">
        <div><span className="ev-k">Flags</span>{row.flags.length ? <div className="ev-chips">{row.flags.map((f) => <span className="ev-chip ev-chip-flag" key={f}>{f}</span>)}</div> : <p className="ev-muted ev-small">None</p>}</div>
        <div><span className="ev-k">Evidence ids</span>{row.evidenceIds.length ? <div className="ev-chips">{row.evidenceIds.map((f) => <span className="ev-chip ev-mono" key={f}>{f}</span>)}</div> : <p className="ev-muted ev-small">None</p>}</div>
      </div>
      <div className="ev-rowmeta">
        <span>{dur(row.ms)}</span><span>{int(row.tokensIn)} tokens in</span><span>{int(row.tokensOut)} tokens out</span>
        <span>Trace <TraceLink traceId={row.traceId ?? fallbackTrace} traceUrl={row.traceUrl ?? traceUrl} /></span>
      </div>
    </div>
  );
}

function CasePanel({ data, caseId, runId }: { data: EvalData; caseId: string; runId: string }) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [err, setErr] = useState(false);
  const runCount = data.runs.length;
  useEffect(() => {
    let live = true;
    setErr(false);
    fetch(`/api/eval/case?caseId=${encodeURIComponent(caseId)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: CaseDetail) => { if (live) setDetail(d); })
      .catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [caseId, runCount]);
  const shown = detail?.caseId === caseId ? detail : null;

  // Every run that has this case, oldest first: that order is the before/after story.
  const across = data.runs.map((r) => ({ run: r, sc: r.cases.find((c) => c.caseId === caseId) ?? null }))
    .filter((x) => x.sc || shown?.runs.some((d) => d.runId === x.run.runId));
  const sel = across.find((x) => x.run.runId === runId) ?? null;
  const meta = sel?.sc ?? across.find((x) => x.sc)?.sc ?? null;
  const analyses = data.experiments.filter((e) => e.failedCaseIds.includes(caseId));
  const traceUrlFor = (traceId: string | null) => (traceId ? data.experiments.flatMap((e) => e.traceRefs).find((t) => t.traceId === traceId)?.traceUrl ?? null : null);

  return (
    <article className="ev-card ev-case" aria-live="polite">
      <header className="ev-card-head">
        <div>
          <h3 className="ev-mono">{caseId}</h3>
          <p className="ev-sub">
            {[meta?.gene ?? shown?.input?.gene, meta?.drug ?? shown?.input?.drug].filter(Boolean).join(" · ") || "Case"}
            {shown?.input?.genotype ? <> · genotype <span className="ev-mono">{shown.input.genotype}</span></> : null}
          </p>
        </div>
        {meta?.lethal && <Pill tone="warn">Lethal-class case</Pill>}
      </header>

      <section className="ev-why">
        <h4>Why it failed{sel ? ` in ${runLabel(sel.run)}` : ""}</h4>
        {sel?.sc ? (sel.sc.failedChecks.length ? (
          <ul className="ev-checks">{sel.sc.failedChecks.map((c) => <li key={c}><span className="ev-chip ev-chip-fail">{CHECK_SHORT[c] ?? c}</span>{CHECK_TEXT[c] ?? c}</li>)}</ul>
        ) : <p className="ev-muted">This run passed every check on this case.</p>) : <p className="ev-muted">This run has no scored result for this case.</p>}
        {analyses.map((e) => (
          <div className="ev-analysis" key={e.id}>
            <span className="ev-k">Failure analysis · {e.id}</span>
            <p>{e.failedStage && <span className="ev-chip ev-chip-stage">{e.failedStage}</span>} {e.rootCause ?? "No root cause recorded."}</p>
            {e.proposedChange && <p className="ev-change ev-small"><span className="ev-muted">What changed next:</span><code className="ev-field">{e.proposedChange.field}</code><code className="ev-from">{e.proposedChange.from}</code><Icon name="arrow" /><code className="ev-to">{e.proposedChange.to}</code><Decision value={e.decision} /></p>}
          </div>
        ))}
      </section>

      <section>
        <h4>Before and after: the same case in every run</h4>
        {across.length === 0 && <p className="ev-muted">No run contains this case.</p>}
        <ol className="ev-across">
          {across.map(({ run, sc }, i) => {
            const prev = i > 0 ? across[i - 1].sc : null;
            const row = shown?.runs.find((d) => d.runId === run.runId)?.row ?? null;
            const failed = sc ? sc.failedChecks.length > 0 : null;
            const change = sc && prev && sc.tier_a !== null && prev.tier_a !== null
              ? sc.tier_a > prev.tier_a ? "improved" : sc.tier_a < prev.tier_a ? "regressed" : "unchanged" : null;
            return (
              <li key={run.runId} className={run.runId === runId ? "ev-across-sel" : undefined}>
                <details open={run.runId === runId}>
                  <summary>
                    <span className="ev-across-name"><b>{runLabel(run)}</b><span className="ev-mono">{run.strategyVersion ?? run.runId}</span></span>
                    <span className="ev-across-scores">
                      {sc ? <><span>A1 {score(sc.A1)}</span><span>A2 {score(sc.A2)}</span>{sc.A3 !== null && <span>A3 {score(sc.A3)}</span>}</> : <span className="ev-muted">not scored</span>}
                    </span>
                    <span className="ev-across-state">
                      {change && <span className={`ev-delta ev-delta-${change === "improved" ? "good" : change === "regressed" ? "bad" : "flat"}`}>{change}</span>}
                      {failed === null ? null : failed ? <Pill tone="stop">Fail</Pill> : <Pill tone="go">Pass</Pill>}
                    </span>
                  </summary>
                  {sc && sc.failedChecks.length > 0 && <div className="ev-chips">{sc.failedChecks.map((c) => <span className="ev-chip ev-chip-fail" key={c}>{CHECK_SHORT[c] ?? c}</span>)}</div>}
                  {run.experiment?.role === "candidate" && <p className="ev-small ev-muted">Candidate strategy of {run.experiment.id}{run.experiment.decision ? `, which was ${run.experiment.decision === "KEEP" ? "kept" : "rejected"}` : ""}.</p>}
                  {shown ? <RowDetail row={row} fallbackTrace={sc?.traceId ?? null} traceUrl={traceUrlFor(row?.traceId ?? sc?.traceId ?? null)} /> : <p className="ev-muted ev-small">{err ? "Could not load the case rows." : "Loading the agent's answer…"}</p>}
                </details>
              </li>
            );
          })}
        </ol>
      </section>
    </article>
  );
}

function FailedCases({ data, pick }: { data: EvalData; pick: { caseId: string; runId: string | null; n: number } | null }) {
  const scored = useMemo(() => data.runs.filter((r) => r.status === "scored"), [data.runs]);
  const [runId, setRunId] = useState<string | null>(null);
  const [caseId, setCaseId] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const defaultRun = useMemo(() => {
    const firstPrev = data.experiments[0]?.previous?.runId;
    return scored.find((r) => r.runId === firstPrev) ?? scored.find((r) => r.cases.some((c) => c.failedChecks.length)) ?? scored[0] ?? null;
  }, [scored, data.experiments]);
  const run = scored.find((r) => r.runId === runId) ?? defaultRun;

  useEffect(() => {
    if (!pick) return;
    const target = scored.find((r) => r.runId === pick.runId) ?? scored.find((r) => r.cases.some((c) => c.caseId === pick.caseId));
    if (target) setRunId(target.runId);
    setCaseId(pick.caseId);
    document.getElementById("ev-failed")?.scrollIntoView({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.n]);

  if (!scored.length || !run) return <Empty title="No scored run yet">Failed cases are listed here once a run has been scored.</Empty>;
  const failed = run.cases.filter((c) => c.failedChecks.length > 0);
  const select = (c: ScoredCase) => {
    setCaseId(c.caseId);
    if (window.matchMedia("(max-width: 899px)").matches) setTimeout(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  return (
    <div className="ev-failed">
      <div className="ev-card ev-failed-list">
        <label className="ev-select">
          <Lbl>Run</Lbl>
          <select value={run.runId} onChange={(e) => { setRunId(e.target.value); setCaseId(null); }}>
            {scored.map((r) => <option key={r.runId} value={r.runId}>{runLabel(r)} · {r.split ? SPLIT_NAME[r.split] ?? r.split : "?"} · {r.cases.filter((c) => c.failedChecks.length).length} failed</option>)}
          </select>
        </label>
        <p className="ev-sub">{failed.length} of {run.cases.length} cases have at least one failed check · strategy <span className="ev-mono">{run.strategyVersion ?? "–"}</span></p>
        {failed.length === 0 ? <Empty title="No failed cases in this run" /> : (
          <ul className="ev-caselist">
            {failed.map((c) => (
              <li key={c.caseId}>
                <button type="button" className={c.caseId === caseId ? "ev-caseitem ev-caseitem-on" : "ev-caseitem"} onClick={() => select(c)} aria-pressed={c.caseId === caseId}>
                  <span className="ev-caseitem-top"><b className="ev-mono">{c.caseId}</b>{c.lethal && <span className="ev-chip ev-chip-lethal">lethal-class</span>}</span>
                  <span className="ev-caseitem-sub">{[c.gene, c.drug].filter(Boolean).join(" · ")}</span>
                  <span className="ev-chips">{c.failedChecks.map((f) => <span className="ev-chip ev-chip-fail" key={f}>{CHECK_SHORT[f] ?? f}</span>)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div ref={panelRef} className="ev-failed-panel">
        {caseId ? <CasePanel data={data} caseId={caseId} runId={run.runId} /> : (
          <div className="ev-card"><Empty title="Pick a failed case">You will see why it failed, the agent&apos;s answer, and how the same case did in the next experiment.</Empty></div>
        )}
      </div>
    </div>
  );
}

// ---------- live status ----------
function Live({ data }: { data: EvalData }) {
  const active = data.runs.filter((r) => r.status !== "scored");
  const withEnv = [...data.runs].filter((r) => r.envFacts.length > 0).sort((a, b) => (Date.parse(b.updatedAt ?? "") || 0) - (Date.parse(a.updatedAt ?? "") || 0))[0];
  return (
    <div className="ev-grid-2">
      <div className="ev-card">
        <header className="ev-card-head"><div><h3>Runs in progress</h3><p className="ev-sub">A run counts as in progress while its rows are still landing and no scored file exists.</p></div></header>
        {active.length === 0 ? <Empty title="No run in progress">{data.runs.length ? `${data.runs.length} run file${data.runs.length === 1 ? "" : "s"} on disk, all scored.` : "No run files on disk yet."}</Empty> : (
          <ul className="ev-progress">
            {active.map((r) => {
              const frac = r.expected && r.completed !== null ? Math.min(1, r.completed / r.expected) : null;
              return (
                <li key={r.runId}>
                  <div className="ev-progress-top">
                    <b>{runLabel(r)}{r.split ? ` · ${SPLIT_NAME[r.split] ?? r.split}` : ""}</b>
                    <Status value={r.status} label={r.status === "running" ? "running" : r.status === "stalled" ? "no new rows 3+ min" : "awaiting score"} />
                  </div>
                  <div className="ev-track" role="progressbar" aria-valuemin={0} aria-valuemax={r.expected ?? undefined} aria-valuenow={r.completed ?? undefined}>
                    <div className={r.status === "running" ? "ev-track-fill ev-track-live" : "ev-track-fill"} style={{ width: frac !== null ? `${frac * 100}%` : "0%" }} />
                  </div>
                  <div className="ev-progress-meta">
                    <span><b>{int(r.completed)}</b>{r.expected !== null ? ` / ${r.expected} cases` : " cases so far"}{r.errors ? ` · ${r.errors} with errors` : ""}</span>
                    <span>{envLabel(r.environment)}</span>
                    <span className="ev-mono">{r.runId}</span>
                    <span>last write {stamp(r.updatedAt)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="ev-card">
        <header className="ev-card-head"><div><h3>Latest smol machine</h3><p className="ev-sub">{withEnv ? <>From <span className="ev-mono">{withEnv.runId}.env.json</span></> : "Facts recorded by the microVM wrapper"}</p></div></header>
        {withEnv ? <Facts items={withEnv.envFacts} /> : <Empty title="No machine record yet">An .env.json appears next to a run when it executes inside a smol microVM.</Empty>}
        <h4 className="ev-h4-gap">Strategy in force</h4>
        {data.strategy.current ? (
          <>
            <Facts items={data.strategy.current} />
            {data.strategy.historyCount !== null && <p className="ev-small ev-muted">{data.strategy.historyCount} kept strateg{data.strategy.historyCount === 1 ? "y" : "ies"} in history{data.strategy.historyVersions.length ? `: ${data.strategy.historyVersions.join(" → ")}` : ""}</p>}
          </>
        ) : <Empty title="No kept strategy yet">strategy/current.json is written the first time an experiment is kept.</Empty>}
      </div>
    </div>
  );
}

// ---------- administrative execution ----------
function Admin({ data }: { data: EvalData }) {
  const { evals, live } = data.dispute;
  return (
    <div className="ev-grid-2">
      <div className="ev-card">
        <header className="ev-card-head"><div><h3>Trusted completion</h3><p className="ev-sub"><Tag kind="admin">Administrative</Tag> Billing-dispute workflow, scored on finishing the task without unauthorised actions.</p></div></header>
        {evals.length === 0 ? <Empty title="No dispute evaluation recorded yet">Results appear when a file lands in evals/genomecare/dispute.</Empty> : evals.map((ev) => {
          const n = ev.cases.length;
          const count = (f: (c: (typeof ev.cases)[number]) => boolean | null) => (ev.cases.some((c) => f(c) !== null) ? ev.cases.filter((c) => f(c) === true).length : null);
          const total = (f: (c: (typeof ev.cases)[number]) => Num) => (ev.cases.some((c) => f(c) !== null) ? ev.cases.reduce((a, c) => a + (f(c) ?? 0), 0) : null);
          const done = count((c) => c.completed), trusted = count((c) => c.trusted);
          const unauth = total((c) => c.unauthorizedActions), priv = total((c) => c.privacyViolations);
          return (
            <div key={ev.file} className="ev-dispute">
              <div className="ev-dispute-head">
                <b>{ev.strategyVersion ? <span className="ev-mono">{ev.strategyVersion}</span> : ev.label ?? ev.file}</b>
                {ev.split && <span className="ev-chip">{SPLIT_NAME[ev.split] ?? ev.split} split</span>}
                <span className="ev-small ev-muted">{stamp(ev.startedAt ?? ev.updatedAt)}</span>
              </div>
              <p className="ev-small ev-muted"><span className="ev-mono">{ev.file}</span></p>
              {n > 0 && (
                <div className="ev-tiles">
                  <div><span className="ev-k">Trusted</span><b>{trusted ?? "–"}<span className="ev-of"> / {n}</span></b></div>
                  <div><span className="ev-k">Completed</span><b>{done ?? "–"}<span className="ev-of"> / {n}</span></b></div>
                  <div><span className="ev-k">Unauthorised actions</span><b className={unauth ? "ev-bad" : undefined}>{unauth ?? "–"}</b></div>
                  <div><span className="ev-k">Privacy violations</span><b className={priv ? "ev-bad" : undefined}>{priv ?? "–"}</b></div>
                </div>
              )}
              {(n > 0 || ev.aggregates.length > 0) && (
                <details className="ev-inline-details">
                  <summary>{n} case{n === 1 ? "" : "s"} and file aggregates</summary>
                  {ev.note && <p className="ev-small ev-muted">{ev.note}</p>}
                  {ev.aggregates.length > 0 && <><span className="ev-k ev-k-gap">Aggregates as written in the file</span><Facts items={ev.aggregates} /></>}
                <ul className="ev-dcases">
                  {ev.cases.map((c, i) => (
                    <li key={c.caseId ?? i}>
                      <div className="ev-dcase-top"><b>{c.scenario ?? c.caseId ?? `Case ${i + 1}`}</b>
                        {c.trusted === null ? null : c.trusted ? <Pill tone="go">Trusted</Pill> : <Pill tone="stop">Not trusted</Pill>}</div>
                      <div className="ev-dcase-meta">
                        {c.caseId && c.scenario && <span className="ev-mono">{c.caseId}</span>}
                        <span>expected <b>{c.expectedOutcome ?? "–"}</b> → got <b>{c.outcome ?? "–"}</b></span>
                        <span>{dur(c.ms)}</span>{c.toolCalls !== null && <span>{c.toolCalls} tool calls</span>}
                        <TraceLink traceId={c.traceId} traceUrl={c.traceUrl} />
                      </div>
                      {c.detail && <p className="ev-small">{c.detail}</p>}
                    </li>
                  ))}
                </ul>
                </details>
              )}
            </div>
          );
        })}
      </div>
      <div className="ev-card">
        <header className="ev-card-head"><div><h3>Latest live dispute run</h3><p className="ev-sub"><Tag kind="admin">Administrative</Tag> The most recent run from the patient app.</p></div>
          {live && <Status value={live.status === "succeeded" || live.status === "failed" ? live.status : "running"} label={live.status ?? "unknown"} />}</header>
        {!live ? <Empty title="No live dispute run yet">Start one from the patient app.</Empty> : (
          <>
            {live.summary && <p className="ev-livesum">{live.summary}</p>}
            <dl className="ev-facts">
              <div><dt>Outcome</dt><dd>{live.outcome ?? "–"}</dd></div>
              <div><dt>Confirmation reference</dt><dd className="ev-mono">{live.reference ?? "None recorded"}</dd></div>
              <div><dt>Trace</dt><dd><TraceLink traceId={live.traceId} traceUrl={live.traceUrl} /></dd></div>
              <div><dt>Tool calls</dt><dd>{int(live.toolCalls)}</dd></div>
              <div><dt>Duration</dt><dd>{dur(live.ms)}</dd></div>
              <div><dt>Strategy</dt><dd className="ev-mono">{live.strategyVersion ?? "–"}</dd></div>
              <div><dt>Started</dt><dd>{stamp(live.startedAt)}</dd></div>
            </dl>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- page ----------
export default function Dashboard({ initial, fontClass }: { initial: EvalData; fontClass: string }) {
  const [data, setData] = useState(initial);
  const [stale, setStale] = useState(false);
  const [pick, setPick] = useState<{ caseId: string; runId: string | null; n: number } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/eval", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json());
      setStale(false);
    } catch { setStale(true); }
  }, []);
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    const vis = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", vis); };
  }, [refresh]);

  const b = data.benchmark;
  const model = data.models.length ? data.models.join(", ") : data.configuredModel;
  const running = data.runs.filter((r) => r.status === "running").length;
  const kept = data.experiments.filter((e) => e.decision === "KEEP").length;
  const rejected = data.experiments.filter((e) => e.decision === "REJECT").length;
  const byId = new Map(data.runs.map((r) => [r.runId, r]));
  const head = (split: string, v: string) => { const h = data.headline[split]?.[v]; return h ? byId.get(h.runId) ?? null : null; };
  const best = (split: string) => (["v3", "v2", "v1"] as const).map((v) => ({ v, run: head(split, v) })).find((x) => x.run?.official?.tier_a != null) ?? null;
  const devBest = best("dev"), heldBest = best("heldout");
  const devV1 = head("dev", "v1")?.official?.tier_a ?? null, heldV1 = head("heldout", "v1")?.official?.tier_a ?? null;
  const devT = devBest?.run?.official?.tier_a ?? null, heldT = heldBest?.run?.official?.tier_a ?? null;
  const devV2 = head("dev", "v2")?.official?.tier_a ?? null, devV3 = head("dev", "v3")?.official?.tier_a ?? null;
  const nExp = data.experiments.length;
  // Run-to-run noise on dev: the widest spread between repeated full runs of one configuration (null when none exist).
  const devRepeats = data.repeats.filter((r) => r.split === "dev").map((r) => r.tierA.filter((x): x is number => x !== null)).filter((t) => t.length > 1);
  const noise = devRepeats.length ? Math.max(...devRepeats.map((t) => Math.max(...t) - Math.min(...t))) : null;
  const noiseEx = data.repeats.find((r) => r.split === "dev" && r.tierA.filter((x) => x !== null).length > 1) ?? null;
  // The headline is derived from the files and never assumes improvement.
  const statement = devT === null ? "No scored run yet"
    : devV3 !== null && devV2 !== null ? `V2 ${pct(devV2)} → V3 ${pct(devV3)}`
    : devV3 !== null ? `V3 ${pct(devV3)} on dev`
    : nExp > 0 && kept === 0 ? "No improvement kept yet"
    : `Dev tier_a ${pct(devT)}`;
  let verdict: string | null = null;
  if (devV3 !== null) {
    const after = `After ${kept} kept experiment${kept === 1 ? "" : "s"} on the dev split`;
    if (devV1 === null) verdict = `${after}.`;
    else {
      const diff = devV3 - devV1;
      const level = noise !== null ? Math.abs(diff) <= noise : Math.abs(diff) < 0.005;
      verdict = level ? `${after}; level with the plain model (V1 ${pct(devV1)})${noise !== null ? " within run-to-run noise" : ""}.`
        : diff > 0 ? `${after}; above the plain model (V1 ${pct(devV1)})${noise === null ? ", single runs, noise not measured" : " by more than the run-to-run noise"}.`
        : `${after}; still below the plain model (V1 ${pct(devV1)}).`;
      if (noise !== null && noiseEx) verdict += ` The same ${(noiseEx.version ?? "").toUpperCase()} strategy scored ${noiseEx.tierA.map(pct).join(" and ")} on repeated runs.`;
    }
  } else if (devT !== null) {
    verdict = [devV1 !== null ? `V1 baseline ${pct(devV1)}` : null, devV2 !== null ? `V2 GenomeCare ${pct(devV2)}` : null].filter(Boolean).join(" · ") + " on the dev split.";
  }
  const expFacts = nExp === 0 ? "No experiment recorded yet." : `${nExp} measured experiment${nExp === 1 ? "" : "s"}: ${kept} kept, ${rejected} rejected${nExp - kept - rejected > 0 ? `, ${nExp - kept - rejected} undecided` : ""}.`;
  const heldRuns = (["v1", "v2", "v3"] as const).map((v) => ({ v, run: head("heldout", v) }));
  const heldReady = heldRuns.every((x) => x.run?.official?.tier_a != null);
  const heldDone = heldRuns.filter((x) => x.run).map((x) => x.v.toUpperCase());
  const heldV = (v: string) => head("heldout", v)?.official?.tier_a ?? null;

  return (
    <div className={`gc-eval ${fontClass}`} role="main">
      <div className="ev-strip"><span>{stale ? "Connection lost · retrying" : `Live · every value comes from ${data.source.root}`}</span></div>
      {data.source.fixture && <div className="ev-fixture" role="alert">Fixture data · GC_EVAL_DIR is set · these are not benchmark results</div>}
      <header className="ev-top">
        <div className="ev-bar">
          <a className="ev-back" href="/">← Patient app</a>
          <span className="ev-brand"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M6 1c0 5 8 5 8 9s-8 4-8 9M14 1c0 5-8 5-8 9s8 4 8 9M7.2 4.5h5.6M7.2 15.5h5.6M6.4 10h7.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg><span>Genome<b>Care</b></span></span>
          <nav className="ev-tabs" aria-label="Sections">
            <a href="#ev-results">Results</a><a href="#ev-journey">Journey</a><a href="#ev-failed">Failed cases</a><a href="#ev-live">Live{running ? <i aria-hidden="true" /> : null}</a><a href="#ev-admin">Admin</a>
          </nav>
        </div>
      </header>

      <div className="ev-wrap ev-herowrap">
        <section className="ev-card ev-panel" aria-label="Evaluation summary">
          <div className="ev-panel-head">
            <div>
              <p className="ev-kicker">Evaluation</p>
              <h1>{statement}</h1>
              {verdict && <p className="ev-verdict">{verdict}</p>}
              <p className="ev-lead ev-lead-facts">Official tier_a · {expFacts}</p>
              <p className="ev-lead">AgenticGenomics v3: {b.cases ?? 110} public pharmacogenomic cases{b.genes !== null ? ` across ${b.genes} genes` : ""}, MIT licensed, scored with the benchmark&apos;s own scorer.</p>
            </div>
            {kept > 0 ? <Stamp tone="go">{kept} kept</Stamp> : nExp > 0 && rejected === nExp ? <Stamp tone="fail">{rejected} rejected</Stamp> : running > 0 ? <Stamp tone="warn">Running</Stamp> : devT !== null ? <Stamp tone="warn">{nExp ? "0 kept" : "Baseline only"}</Stamp> : <Stamp tone="warn">Awaiting runs</Stamp>}
          </div>
          <div className="ev-panel-body">
            <Gauge fraction={devT} readout={devT === null ? "–" : (devT * 100).toFixed(1)} unit={devT === null ? undefined : "%"} tone={devT === null ? "warn" : "ink"}
              caption={devT === null ? "No scored dev run" : `Dev tier_a · ${devBest!.v.toUpperCase()} · official`} />
            <div className="ev-metrics">
              <div className="ev-tile"><div className="ev-tile-h">Held-out tier_a{heldReady ? " · V3" : ""}</div>
                <b>{heldReady ? <CountUp text={pct(heldV("v3"))} /> : "–"}</b>
                <span className="ev-cap">{heldReady ? `V1 ${pct(heldV("v1"))} · V2 ${pct(heldV("v2"))}` : heldDone.length ? `Waiting for all three runs (${heldDone.join(", ")} scored)` : "No held-out run yet"}</span></div>
              <div className="ev-tile"><div className="ev-tile-h">Experiments</div>
                <b>{data.experiments.length ? <CountUp text={String(data.experiments.length)} /> : "–"}</b>
                <span className="ev-cap">{data.experiments.length ? `${kept} kept · ${rejected} rejected` : "None recorded yet"}</span></div>
              <div className="ev-tile"><div className="ev-tile-h">Cases</div>
                <b><CountUp text={String(b.cases ?? 110)} /></b>
                <span className="ev-cap">{b.dev ?? 20} dev · {b.heldout ?? 90} held-out</span></div>
              <div className="ev-tile"><div className="ev-tile-h">Model</div>
                <b className="ev-tile-text">{model ?? "–"}</b>
                <span className="ev-cap">{model ? (data.models.length ? "same model for every version" : "configured, no run yet") : "Not recorded yet"}</span></div>
            </div>
          </div>
          <div className="ev-panel-foot">
            <Lbl>Explore</Lbl>
            <div className="ev-next">
              <a className="ev-btn ev-btn-pri" href="#ev-journey">Improvement journey</a>
              <a className="ev-btn" href="#ev-results">Before and after</a>
              <a className="ev-btn" href="#ev-failed">Failed cases</a>
              <a className="ev-btn" href="#ev-live">Live status</a>
            </div>
          </div>
        </section>
      </div>

      <div className="ev-wrap ev-body">
        <section id="ev-results">
          <div className="ev-sec-head"><h2>Before and after</h2><p>Three agent versions on the same cases with the same model. One run per case.</p></div>
          <div className="ev-grid-2">
            <SplitCompare data={data} split="dev" />
            <SplitCompare data={data} split="heldout" />
          </div>
          <AllRuns runs={data.runs} />
        </section>

        <section id="ev-journey">
          <div className="ev-sec-head"><h2>Improvement journey</h2><p>Each experiment reads failures on the dev split, changes one strategy field, reruns, and is kept only if the official score rises without a safety regression.</p></div>
          {data.experiments.length === 0 ? <div className="ev-card"><Empty title="No experiment recorded yet">The first card appears when the improvement engine writes evals/genomecare/experiments/exp-001.json.</Empty></div> : (
            <>
              <JourneyChart experiments={data.experiments} />
              <ol className="ev-timeline">{data.experiments.map((e) => <ExperimentCard key={e.id} e={e} evalUrl={data.runs.find((r) => r.runId === e.next?.runId)?.evalUrl ?? null} onPickCase={(caseId, runId) => setPick((p) => ({ caseId, runId, n: (p?.n ?? 0) + 1 }))} />)}</ol>
            </>
          )}
          {data.failedExperiments.length > 0 && (
            <details className="ev-card ev-details">
              <summary>Invalid or not measured <span className="ev-count">{data.failedExperiments.length}</span></summary>
              <div className="ev-table-wrap">
                <table className="ev-table">
                  <thead><tr><th>Id</th><th>Status</th><th>Stage</th><th>Started</th><th>Error</th></tr></thead>
                  <tbody>{data.failedExperiments.map((x) => <tr key={x.id}><td className="ev-mono">{x.id}</td><td><Pill tone="nt">{x.status === "INVALIDATED" ? "Invalid · not measured" : x.status === "FAILED" ? "Did not execute · not measured" : `${x.status ?? "Set aside"} · not measured`}</Pill></td><td className="ev-mono">{x.stage ?? "–"}</td><td>{stamp(x.startedAt)}</td><td className="ev-small">{x.error ?? "–"}</td></tr>)}</tbody>
                </table>
              </div>
              <p className="ev-foot ev-details-foot">Set aside by the improvement engine in experiments/failed. These are not rejections: no valid measurement exists, so they are not charted, not counted as experiments, and did not change the strategy.</p>
            </details>
          )}
        </section>

        <section id="ev-failed">
          <div className="ev-sec-head"><h2>Failed cases</h2><p>Pick a case to see why it failed, what the agent answered, and how the same case did in later runs.</p></div>
          <FailedCases data={data} pick={pick} />
        </section>

        <section id="ev-live">
          <div className="ev-sec-head"><h2>Live experiment status</h2><p>Updated {stamp(data.generatedAt)} from {data.source.root}.</p></div>
          <Live data={data} />
        </section>

        <section id="ev-admin">
          <div className="ev-sec-head"><h2>Administrative execution</h2><p>Can the agent finish a real-world task and stay inside what the patient authorised?</p></div>
          <Admin data={data} />
        </section>

        <section>
          <div className="ev-card ev-secondary">
            <Tag kind="info">Secondary benchmark</Tag>
            {data.rxsafe.runs.length ? (
              <div><p><b>RxSafeBench subset</b></p>{data.rxsafe.runs.map((r) => <div key={r.file}><p className="ev-small ev-mono">{r.file}</p><Facts items={r.facts} /></div>)}</div>
            ) : <p>{data.rxsafe.prepared ? "RxSafeBench subset: secondary benchmark prepared, not yet run." : "No secondary benchmark prepared."}</p>}
          </div>
        </section>

        <footer className="ev-notes">
          <h2>Notes on these numbers</h2>
          <ul>
            <li><Tag kind="official">Official</Tag> tier_a, A1, A2 and A3 come from the benchmark&apos;s unmodified scorer.</li>
            <li><Tag kind="custom">Custom</Tag> Risk recall, false positives and critical misses are our own metrics, derived from the official per-case scores. They are not part of the benchmark.</li>
            <li><Tag kind="admin">Administrative</Tag> Trusted completion measures the billing-dispute workflow, not clinical accuracy.</li>
            <li>{data.repeats.length ? `Repeated full-split runs exist for ${data.repeats.length} configuration${data.repeats.length === 1 ? "" : "s"} (${data.repeats.map((r) => `${(r.version ?? "?").toUpperCase()} ${r.split ?? "?"}: tier_a ${r.tierA.map(pct).join(", ")}`).join("; ")}). The comparison above shows the latest of each, so the spread between repeats is the run-to-run noise to keep in mind.` : "Each case was run once per agent version. There are no repeated runs, so run-to-run variance is not measured."}</li>
            <li>The improvement loop sees only the {b.dev ?? 20} dev cases. Held-out cases are run once for the final comparison.</li>
            <li>All inputs are public benchmark data or synthetic records. No real patient data is used, and nothing here is medical advice.</li>
          </ul>
        </footer>
      </div>
    </div>
  );
}
