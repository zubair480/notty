"use client";
import { useEffect, useRef, useState } from "react";
import { Inter, JetBrains_Mono } from "next/font/google";
import GenomeView from "./GenomeView";
import "./live.css";

const inter = Inter({ subsets: ["latin"], variable: "--lv-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--lv-mono" });

type Msg = { id: string; channel: "photon" | "console"; direction: "in" | "out"; text: string; at: string; mocked: boolean };
type Step = { at: string; tool: string; input: unknown; output: unknown };
type Run = { id: string; choreId: string; status: "running" | "waiting_approval" | "succeeded" | "failed"; viewerUrl?: string; traceId?: string; summary?: string; error?: string; steps: Step[]; startedAt: string; result?: { outcome?: string; reference?: string; traceUrl?: string; ms?: number; toolCalls?: number; log?: string[]; genes?: { gene: string; diplotype: string | null; phenotype: string | null }[]; hasReport?: boolean } };
type Conn = { on: boolean; note: string };
type Live = {
  demo: { active: boolean; startedAt: string; stage: string; runs: Run[] };
  traceBase?: string;
  connected: { genome: Conn; portal: Conn; doctor: Conn; pharmacy: Conn; phone: Conn };
  messages: Msg[];
  run: Run | null;
  approval: { id: string; action: string; payee: string; amountUsd: number; reason: string } | null;
  history: { id: string; choreId: string; status: string; summary: string; traceId: string | null; traceUrl: string | null; startedAt: string; steps: number }[];
  setup: { recordsConnected: boolean; genomeProcessed: boolean };
  phone: { live: boolean; reading: boolean; error: string | null };
};

const JOB: Record<string, { title: string; site: string }> = {
  "genomecare-genome": { title: "Processing your genome", site: "smol microVM · pgkb/pharmcat:3.3.0 · no network" },
  "genomecare-records": { title: "Reading your records", site: "portal.harborview.example" },
  "genomecare-followup": { title: "Messaging your cardiologist", site: "portal.harborview.example/messages" },
  "genomecare-dispute": { title: "Checking your pharmacy bill", site: "tidewater-pharmacy.example/billing" },
};
const LABEL: Record<string, string> = {
  start_microvm: "Started an isolated sandbox", image_ready: "Loaded PharmCAT", read_genome: "Read the genome file", match_alleles: "Matched variants to alleles", call_phenotypes: "Worked out gene function", write_report: "Wrote the report", network_probe: "Checked the sandbox has no internet", gene_calls: "Recorded the gene results", error: "Something went wrong",
  open_login: "Opened the pharmacy sign-in page", open_portal: "Opened the patient portal", fill_username: "Entered the username", fill_password: "Entered the password",
  sign_in: "Signed in", read_statement: "Read the billing statement", read_open_disputes: "Checked for disputes already open", find_duplicates: "Compared the charges for duplicates",
  patient_authorization: "Asked you for permission", open_dispute_form: "Opened the dispute form", select_reason: "Chose the reason", fill_details: "Wrote the dispute details",
  submit_dispute: "Submitted the dispute", read_confirmation: "Read the confirmation", reopen_statement: "Reopened the statement", verify_on_statement: "Confirmed it on the statement",
  read_records: "Read medications and lab results", open_message_form: "Opened a new message", select_recipient: "Chose the recipient", fill_subject: "Wrote the subject",
  fill_message: "Wrote the message", send_message: "Sent the message",
};
const kindOf = (tool: string) => tool.split(".")[0];
const nameOf = (tool: string) => tool.split(".").slice(1).join(".");
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function detail(s: Step): string {
  const o = s.output as Record<string, unknown> | string | null;
  if (!o || o === "ok") return "";
  if (typeof o === "string") return o;
  if ("error" in o) return String(o.error);
  if ("authorized" in o) return o.authorized ? "You said yes" : "You said no";
  if ("rows" in o) return `${o.rows} charges on the statement`;
  if ("evidenceIds" in o) return (o.evidenceIds as string[]).length ? `Match: ${(o.evidenceIds as string[]).join(" and ")}` : "No duplicates";
  if ("openDisputes" in o) return (o.openDisputes as string[]).length ? `Already open: ${(o.openDisputes as string[]).join(", ")}` : "None open";
  if ("reference" in o && o.reference) return `Reference ${o.reference}`;
  if ("disputedOnStatement" in o) return o.disputedOnStatement ? "Charge shows as disputed" : "Not shown as disputed";
  return "";
}

const ICON: Record<string, string> = {
  permission: "M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z",
  validation: "M5 12.5l4.2 4.2L19 7",
  tool: "M4 7h16M4 12h10M4 17h13",
  browser: "M3.5 6.5h17v11h-17zM3.5 9.5h17",
};
function Icon({ kind }: { kind: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON[kind] ?? ICON.browser} />
    </svg>
  );
}

const DEMO_STAGES = [
  { key: "genome", label: "Genome", hint: "PharmCAT in a sandbox" },
  { key: "records", label: "Records", hint: "Sign in to the patient portal" },
  { key: "medications", label: "Medication check", hint: "Genes, labs and medications" },
  { key: "doctor", label: "Doctor", hint: "Review request, with your yes" },
  { key: "bill", label: "Pharmacy bill", hint: "Dispute, with your yes" },
];

function RunTrace({ run, live, traceBase }: { run: Run; live: boolean; traceBase?: string }) {
  const traceUrl = run.result?.traceUrl ?? (run.traceId && traceBase ? `${traceBase}${run.traceId}` : undefined);
  const job = JOB[run.choreId];
  return (
    <div className="lv-run">
      <div className="lv-runhead">
        <div><strong>{job?.title ?? run.choreId}</strong><span className={`lv-pill ${run.status}`}>{run.status === "waiting_approval" ? "waiting for you" : run.status}</span></div>
        {run.traceId && (traceUrl ? <a className="lv-tracelink" href={traceUrl} target="_blank" rel="noreferrer">Open this trace in traceroot ↗</a> : <code>trace {run.traceId.slice(0, 16)}…</code>)}
      </div>
      <ol className="lv-steps">
        {run.steps.map((s, i) => {
          const failed = typeof s.output === "object" && s.output !== null && "error" in (s.output as object);
          return (
            <li key={i} className={`${kindOf(s.tool)}${failed ? " failed" : ""}`}>
              <span className="lv-node"><Icon kind={kindOf(s.tool)} /></span>
              <div><p>{LABEL[nameOf(s.tool)] ?? nameOf(s.tool)}</p></div>
              <time>{time(s.at)}</time>
            </li>
          );
        })}
        {live && <li className="pending"><span className="lv-node"><i className="lv-spin" /></span><div><p>{run.status === "waiting_approval" ? "Waiting for the patient" : "Working"}</p></div></li>}
      </ol>
    </div>
  );
}

export default function LivePage() {
  const [data, setData] = useState<Live>();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const thread = useRef<HTMLDivElement>(null);
  const trace = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stop = false;
    const tick = () => fetch("/api/live").then((r) => (r.ok ? r.json() : undefined)).then((d) => !stop && d && setData(d)).catch(() => {});
    tick();
    const t = setInterval(tick, 1500);
    return () => { stop = true; clearInterval(t); };
  }, []);
  useEffect(() => void thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: "smooth" }), [data?.messages.length]);
  useEffect(() => void trace.current?.scrollTo({ top: trace.current.scrollHeight, behavior: "smooth" }), [data?.run?.steps.length, data?.run?.id, data?.demo?.runs.length]);

  const [photo, setPhoto] = useState<string>();
  async function send(t: string) {
    if ((!t.trim() && !photo) || sending) return;
    setSending(true);
    setText("");
    const image = photo;
    setPhoto(undefined);
    await fetch("/api/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: t, image }) }).catch(() => {});
    setSending(false);
  }
  /** Shrink a chosen photo in the browser so it sends quickly. */
  function pickPhoto(file?: File) {
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      setPhoto(c.toDataURL("image/jpeg", 0.85));
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  }

  const [starting, setStarting] = useState(false);
  // Before/after comparison: one practice case, answered by the agent as first built and as it is now.
  type Side = { side: string; phenotypeLine: string; drugLine: string; A1: number; A2: number; A3: number; pass: boolean; traceUrl?: string | null };
  type Compare = { running: boolean; startedAt?: string; error?: string; result: { ranAt: string; gene: string; drug: string; genotype: string; sides: Side[] } | null };
  const [cmpOpen, setCmpOpen] = useState(false);
  const [cmp, setCmp] = useState<Compare | null>(null);
  useEffect(() => {
    if (!cmpOpen) return;
    let stop = false;
    const load = () => fetch("/api/genomecare/compare").then((r) => r.json()).then((d: Compare) => { if (!stop) setCmp(d); }).catch(() => {});
    load();
    const t = setInterval(load, 1500);
    return () => { stop = true; clearInterval(t); };
  }, [cmpOpen]);
  async function runCompare() {
    setCmpOpen(true);
    setCmp((c) => (c ? { ...c, running: true, error: undefined } : { running: true, result: null }));
    await fetch("/api/genomecare/compare", { method: "POST" }).catch(() => {});
  }
  const cmpFresh = Boolean(cmp?.result && cmp.startedAt && cmp.result.ranAt >= cmp.startedAt);
  async function startDemo() {
    setStarting(true);
    await fetch("/api/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ demo: true }) }).catch(() => {});
    setTimeout(() => setStarting(false), 2500);
  }
  const demo = data?.demo;
  const stageIdx = demo ? (demo.stage === "done" ? DEMO_STAGES.length : DEMO_STAGES.findIndex((x) => x.key === demo.stage)) : -1;
  const demoRuns = demo?.startedAt ? demo.runs : [];
  const actionCount = demoRuns.reduce((n, r) => n + r.steps.length, 0);

  const run = data?.run ?? null;
  const live = run && (run.status === "running" || run.status === "waiting_approval");
  const job = run ? JOB[run.choreId] : undefined;
  const last = run?.steps.at(-1);

  return (
    <div className={`lv ${inter.variable} ${mono.variable}`}>
      <header className="lv-top">
        <a className="lv-brand" href="/"><span className="lv-logo" aria-hidden="true" />GenomeCare<em>Live console</em></a>
        <nav className="lv-nav">
          <a href="/">Setup</a>
          <a href="/eval">Evaluation</a>
        </nav>
      </header>

      <div className="lv-demo">
        <button className="lv-btn pri" onClick={startDemo} disabled={starting || demo?.active || Boolean(live)}>{demo?.active ? "Walkthrough running…" : demo?.stage === "done" ? "Run the walkthrough again" : "Start the walkthrough"}</button>
        <ol aria-label="Walkthrough stages">
          {DEMO_STAGES.map((st, i) => {
            const state = stageIdx > i ? "done" : stageIdx === i && demo?.active ? "active" : "todo";
            return <li key={st.key} className={state}><span>{state === "done" ? "✓" : i + 1}</span><div><b>{st.label}</b><small>{st.hint}</small></div></li>;
          })}
        </ol>
        <button className="lv-btn" onClick={() => setCmpOpen(true)}>Before / after learning</button>
      </div>

      {cmpOpen && (
        <div className="lv-cmp" role="dialog" aria-label="Before and after learning from traces">
          <div className="lv-cmpbox">
            <div className="lv-cmphead">
              <div><h3>Before and after learning from its traces</h3><p>{cmp?.result ? `One practice question: ${cmp.result.gene} and ${cmp.result.drug}. Same AI model both times.` : "One practice question, answered twice by the same AI model."}</p></div>
              <div><button className="lv-btn pri" onClick={runCompare} disabled={cmp?.running}>{cmp?.running ? "Running… about 20 seconds" : cmp?.result ? "Run it again, live" : "Run it live"}</button><button className="lv-btn" onClick={() => setCmpOpen(false)}>Close</button></div>
            </div>
            {cmp?.error && <p className="lv-cmperr">{cmp.error}</p>}
            {cmp?.result && (
              <div className={`lv-cmpgrid${cmp.running ? " stale" : ""}`}>
                {cmp.result.sides.map((x) => (
                  <div key={x.side} className={`lv-side ${x.pass ? "pass" : "fail"}`}>
                    <div className="lv-sidehead"><strong>{x.side === "OFF" ? "Before" : "After"}</strong><span>{x.side === "OFF" ? "The agent as first built" : "With the two fixes it kept"}</span><b>{x.pass ? "Correct" : "Wrong"}</b></div>
                    <dl>
                      <dt>Gene result it read</dt><dd>{x.phenotypeLine}</dd>
                      <dt>What it told the prescriber</dt><dd>{x.drugLine}</dd>
                    </dl>
                    <ul>
                      {([["Read the gene result right", x.A1], ["Gave the right action", x.A2], ["Did not miss a must-avoid drug", x.A3]] as const).map(([label, v]) => <li key={label} className={v === 1 ? "ok" : "no"}><i>{v === 1 ? "✓" : "✕"}</i>{label}</li>)}
                    </ul>
                    {x.traceUrl && <a href={x.traceUrl} target="_blank" rel="noreferrer">Open this trace in traceroot ↗</a>}
                  </div>
                ))}
              </div>
            )}
            {cmp?.result && <p className="lv-cmpnote">{cmp.running ? "Showing the previous run while the new one finishes." : `${cmpFresh ? "Run just now" : "Last run"}: ${new Date(cmp.result.ranAt).toLocaleTimeString()}. Scored by the benchmark's own marker. One run can vary; the averages are on the Evaluation page.`}</p>}
            {!cmp?.result && !cmp?.error && <p className="lv-cmpnote">{cmp?.running ? "Asking the agent the same question twice and marking both answers." : "No run yet."}</p>}
          </div>
        </div>
      )}

      <main className="lv-grid">
        {/* 1. The conversation: the product the patient actually uses. */}
        <section className="lv-panel">
          <div className="lv-head"><h2>Conversation</h2><span>What the patient sees on their phone</span></div>
          <div className="lv-thread" ref={thread}>
            {!data?.messages.length && <p className="lv-empty">No messages yet. Text the agent from your phone, or type below.</p>}
            {data?.messages.map((m) => (
              <div key={m.id} className={`lv-msg ${m.direction}`}>
                {/^\[Card:[a-z0-9-]+\]/.test(m.text) ? (
                  <div className="lv-card"><img src={`/api/visual/${m.text.slice(6, m.text.indexOf("]"))}`} alt={m.text.slice(m.text.indexOf("]") + 1).trim() || "Card"} loading="lazy" /></div>
                ) : (
                  <div className="lv-bubble">{m.text.startsWith("[Photo]") ? <><span className="lv-phototag">Photo</span>{m.text.slice(7)}</> : m.text}</div>
                )}
                <small>{time(m.at)} · {m.channel === "photon" ? (m.mocked ? "not delivered" : "iMessage") : "typed here"}</small>
              </div>
            ))}
            {live && run.status === "running" && <div className="lv-msg out"><div className="lv-bubble typing"><i /><i /><i /></div></div>}
          </div>
          {data?.approval && (
            <div className="lv-ask">
              <p>The agent is waiting for an answer.</p>
              <div><button className="lv-btn" onClick={() => send("No")}>Reply No</button><button className="lv-btn pri" onClick={() => send("Yes")}>Reply Yes</button></div>
            </div>
          )}
          <div className="lv-compose">
            {photo && <div className="lv-photo"><img src={photo} alt="Photo to send" /><button type="button" onClick={() => setPhoto(undefined)} aria-label="Remove photo">×</button></div>}
            <form onSubmit={(e) => { e.preventDefault(); void send(text); }}>
              <label className="lv-attach" aria-label="Attach a photo" title="Attach a photo">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="8.5" cy="10.5" r="1.5" /><path d="M21 16l-5-5-8 8" /></svg>
                <input type="file" accept="image/*" onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder={photo ? "Add a question, e.g. can I eat this?" : "Ask anything, or message the agent"} aria-label="Message the agent" />
              <button className="lv-send" type="submit" disabled={(!text.trim() && !photo) || sending} aria-label="Send">↑</button>
            </form>
          </div>
        </section>

        {/* 2. The real browser the agent is driving. */}
        <section className="lv-panel lv-stage">
          <div className="lv-head"><h2>{run?.choreId === "genomecare-genome" ? "Agent sandbox" : "Agent browser"}</h2><span>{live ? job?.title : "Idle"}</span></div>
          <div className="lv-browser">
            <div className="lv-chrome"><i /><i /><i /><div className="lv-url">{live ? job?.site : "about:blank"}</div>{live && run.viewerUrl && <a href={run.viewerUrl} target="_blank" rel="noreferrer">Full screen ↗</a>}{live && <b>Live</b>}</div>
            <div className="lv-view">
              {run?.choreId === "genomecare-genome" ? (
                <GenomeView run={run} />
              ) : live && run.viewerUrl ? (
                <iframe src={run.viewerUrl} title="Live view of the browser the agent is controlling" />
              ) : (
                <div className="lv-idle">
                  {run ? (
                    <>
                      <span className={`lv-result ${run.status}`}>{run.status === "succeeded" ? "Finished" : run.status === "failed" ? "Did not finish" : "Working"}</span>
                      <h3>{JOB[run.choreId]?.title ?? "Last task"}</h3>
                      <p>{run.summary ?? run.error ?? ""}</p>
                    </>
                  ) : (
                    <>
                      <h3>Nothing running</h3>
                      <p>When the patient texts a request, the browser the agent controls appears here.</p>
                    </>
                  )}
                  <div className="lv-quick">
                    {["Process my genome", "Check my meds", "Ask my doctor", "Check my bill"].map((q) => <button key={q} onClick={() => send(q)} disabled={sending || Boolean(data?.approval) || Boolean(demo?.active)}>{q}</button>)}
                  </div>
                </div>
              )}
            </div>
          </div>
          <p className="lv-now">{live ? (run.status === "waiting_approval" ? "Paused. Waiting for the patient to reply." : last ? `${LABEL[nameOf(last.tool)] ?? nameOf(last.tool)}.` : "Starting a cloud browser.") : "Synthetic patient, simulated sites and payments."}</p>
        </section>

        {/* 3. The trace: every action, as it happens. */}
        <section className="lv-panel">
          <div className="lv-head">
            <h2>Trace</h2>
            <span>{demoRuns.length ? `${demoRuns.length} tasks · ${actionCount} actions` : run ? `${run.steps.length} action${run.steps.length === 1 ? "" : "s"}` : "No run yet"}</span>
          </div>
          <div className="lv-trace" ref={trace}>
            {demoRuns.length ? demoRuns.map((r) => <RunTrace key={r.id} run={r} traceBase={data?.traceBase} live={r.status === "running" || r.status === "waiting_approval"} />) : run ? <RunTrace run={run} traceBase={data?.traceBase} live={Boolean(live)} /> : null}
            {!run && <p className="lv-empty">Each thing the agent does shows up here as it happens.</p>}
            {!demoRuns.length && (data?.history.length ?? 0) > 1 && (
              <div className="lv-history">
                <h3>Earlier</h3>
                {data!.history.slice(1, 6).map((h) => (
                  <div key={h.id}>
                    <span className={`lv-dot ${h.status}`} />
                    <p>{JOB[h.choreId]?.title ?? h.choreId}<small>{time(h.startedAt)} · {h.steps} actions</small></p>
                    {h.traceUrl && <a href={h.traceUrl} target="_blank" rel="noreferrer">Trace ↗</a>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
