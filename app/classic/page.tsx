"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import "../components/genomecare.css";
import {
  IconActivity, IconAlert, IconArrow, IconBrowser, IconChart, IconCheck, IconChevron, IconDna, IconDot, IconExternal, IconFlask,
  IconLock, IconMessage, IconMinus, IconPill, IconPlay, IconShield, IconUpload, IconWrench, Logo,
} from "../components/icons";
import { CountUp, Helix, reducedMotion } from "../components/motion";
import { SystemMap } from "../components/SystemMap";
import { GeneMap } from "../components/GeneMap";
import { GenomeOrbitLazy, orbitModel } from "../components/orbit3d";

type Med = { id: string; name: string; strength: string; directions: string; rxNumber: string };
type Lab = { code: string; name: string; value: number; unit: string; range: string; date: string };
type Gene = { gene: string; diplotype: string | null; phenotype: string | null; source: string };
type Finding = { id: string; kind: "review" | "missing_genetic" | "missing_lab" | "no_rule"; medicationId: string; title: string; detail: string; evidenceIds: string[] };
type Evidence = { id: string; source: string; title: string; url: string };
type Charge = { id: string; date: string; rxNumber: string; description: string; amountUsd: number; status: string };
type PortalStep = { step: string; ok: boolean; ms: number; note?: string };
type RecordsSource = { kind: string; retrievedAt?: string; traceId?: string; ms?: number; steps?: PortalStep[] };
const RULE_GENES = ["CYP2C19", "SLCO1B1", "CYP2D6", "CYP2C9", "VKORC1"];
type Data = {
  patient: { id: string; name: string; age: number; summary: string };
  medications: Med[];
  labs: Lab[];
  recordsSource?: RecordsSource;
  genotype: Gene[];
  genotypeSource?: { kind: string; image?: string; vcf?: string; seconds?: number; smolvmVersion?: string; guestNetworkProbe?: string };
  findings: Finding[];
  evidence: Record<string, Evidence>;
  billing: { charges: Charge[]; duplicates: { keep: Charge; duplicate: Charge; reason: string }[]; disputes: { id: string; chargeId: string }[] };
  integrations: { id: string; name: string; state: "live" | "pending"; note: string }[];
};

const kindLabel: Record<Finding["kind"], string> = {
  review: "For your doctor to review",
  missing_genetic: "Missing genetic coverage",
  missing_lab: "Missing lab result",
  no_rule: "Not checked",
};
const kindIcon: Record<Finding["kind"], typeof IconAlert> = { review: IconAlert, missing_genetic: IconDna, missing_lab: IconFlask, no_rule: IconMinus };
const usd = (n: number) => `$${n.toFixed(2)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fetchData = () => fetch("/api/genomecare").then((r) => r.json() as Promise<Data>);
const STEP_KEY = "gc-step";

/** Smooth height open/close (grid rows 0fr to 1fr); content leaves the tab order while closed. */
function Collapse({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return <div id={id} className={`gc-collapse${open ? " open" : ""}`}><div>{children}</div></div>;
}

/** One collapsed line that opens secondary content. */
function Fold({ id, title, children }: { id: string; title: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`gc-fold${open ? " open" : ""}`}>
      <button type="button" className="gc-fold-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span>{title}</span><IconChevron size={18} className={open ? "flip" : ""} />
      </button>
      <Collapse open={open} id={id}><div className="gc-fold-body">{children}</div></Collapse>
    </div>
  );
}

function Sources({ sources }: { sources: Evidence[] }) {
  return (
    <ul className="gc-evidence">
      {sources.map((e) => (
        <li key={e.id}>
          <span className={`gc-source ${e.source.startsWith("CPIC") ? "cpic" : "fda"}`}>{e.source}</span>
          <a href={e.url} target="_blank" rel="noreferrer">{e.title}<IconExternal size={14} /></a>
        </li>
      ))}
    </ul>
  );
}

function FindingCard({ f, evidence, medName, i }: { f: Finding; evidence: Data["evidence"]; medName?: string; i: number }) {
  const [open, setOpen] = useState(false);
  const Icon = kindIcon[f.kind];
  const sources = f.evidenceIds.map((id) => evidence[id]).filter(Boolean);
  const panelId = `ev-${f.id}`;
  return (
    <article id={`f-${f.id}`} className={`gc-finding ${f.kind}`} style={{ "--d": i } as CSSProperties}>
      <div className="gc-finding-head">
        <span className="gc-pill-tag"><i /><Icon size={14} />{kindLabel[f.kind]}</span>
      </div>
      {medName && <div className="gc-finding-med">{medName}</div>}
      <h3>{f.title}</h3>
      <button type="button" className="gc-disclose" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <span>{open ? "Hide" : sources.length ? `Why? (${plural(sources.length, "source")})` : "Why?"}</span>
        <IconChevron size={16} className={open ? "flip" : ""} />
      </button>
      <Collapse open={open} id={panelId}>
        <p className="gc-finding-detail">{f.detail}</p>
        {sources.length > 0 && <Sources sources={sources} />}
      </Collapse>
    </article>
  );
}

type Step = { at: string; tool: string; input: unknown; output: unknown };
type Run = {
  id: string; status: string; viewerUrl?: string; traceId?: string; summary?: string; steps: Step[];
  result?: { outcome?: string; reference?: string; recipient?: string; toolCalls?: number; ms?: number; strategyVersion?: string; traceUrl?: string };
};
type Approval = { id: string; action: string; payee: string; amountUsd: number; reason: string };
type Preview = { recipient: string; subject: string; body: string; findingIds?: string[]; evidenceIds?: string[] };

const stepKinds = {
  browser: { label: "Browser", Icon: IconBrowser },
  tool: { label: "Tool", Icon: IconWrench },
  permission: { label: "Permission", Icon: IconShield },
  validation: { label: "Validation", Icon: IconCheck },
} as const;

/** Raw step, as recorded. Only shown inside "Technical details". */
function StepRow({ s, n }: { s: Step; n: number }) {
  const dot = s.tool.indexOf(".");
  const prefix = dot > 0 ? s.tool.slice(0, dot) : "";
  const kind = prefix in stepKinds ? (prefix as keyof typeof stepKinds) : null;
  const name = (dot > 0 ? s.tool.slice(dot + 1) : s.tool).replace(/[_.]/g, " ");
  const Icon = kind ? stepKinds[kind].Icon : IconDot;
  const out = typeof s.output === "string" ? s.output : JSON.stringify(s.output) ?? "";
  const t = new Date(s.at);
  return (
    <li className={`gc-step ${kind ?? "other"}`}>
      <span className="gc-step-icon"><Icon size={16} /></span>
      <div className="gc-step-body">
        <div className="gc-step-line">
          <span className="gc-step-name">{name}</span>
          <time dateTime={s.at}>{isNaN(t.getTime()) ? "" : t.toLocaleTimeString([], { hour12: false })}</time>
        </div>
        <div className="gc-step-meta">
          <span className="gc-step-kind">{String(n).padStart(2, "0")} · {kind ? stepKinds[kind].label : s.tool}</span>
          {out && <code title={out}>{out.length > 72 ? `${out.slice(0, 72)}…` : out}</code>}
        </div>
      </div>
    </li>
  );
}

const statusLabel: Record<string, string> = { running: "Agent working", waiting_approval: "Waiting for you", succeeded: "Completed", failed: "Did not complete" };

/* Friendly phase names, mapped from the real recorded step names. Consecutive steps of one phase become one line. */
type PhaseMap = [RegExp, string][];
const BILL_PHASES: PhaseMap = [
  [/login|username|password|sign_in/, "Signing in to the pharmacy"],
  [/read_statement|open_disputes/, "Reading your statement"],
  [/find_duplicates/, "Checking for a duplicate charge"],
  [/^permission\./, "Asking for your approval"],
  [/dispute_form|select_reason|fill_details|submit_dispute/, "Filing the dispute"],
  [/^validation\.|reopen_statement/, "Checking the confirmation"],
];
const MSG_PHASES: PhaseMap = [
  [/login|username|password|sign_in|open_portal/, "Signing in to your patient portal"],
  [/^permission\./, "Asking for your approval"],
  [/^validation\./, "Checking the confirmation"],
  [/send_|submit/, "Sending"],
  [/new_message|open_message|compose/, "Opening a new message"],
  [/fill|write|draft|subject|body|recipient/, "Writing the message"],
];
const GENERIC: Record<string, string> = { browser: "Working in the browser", tool: "Running a check", permission: "Asking for your approval", validation: "Checking the result" };
function phases(steps: Step[], map: PhaseMap) {
  const out: { label: string; n: number }[] = [];
  for (const s of steps) {
    const label = map.find(([re]) => re.test(s.tool))?.[1] ?? GENERIC[s.tool.split(".")[0]] ?? "Working";
    if (out.length && out[out.length - 1].label === label) out[out.length - 1].n++;
    else out.push({ label, n: 1 });
  }
  return out;
}

function Stamp({ tone, children }: { tone: "amber" | "teal" | "red"; children: ReactNode }) {
  return <span className={`gc-stamp ${tone}`}><span>{children}</span></span>;
}

/** One agent chore (billing dispute or portal message): state, 1.5 s polling while live, start, approve / deny. */
function useAgent(url: string, onDone: () => void) {
  const [run, setRun] = useState<Run | null>(null);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const live = !!run && (run.status === "running" || run.status === "waiting_approval");

  const poll = useCallback(async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const r = await res.json();
      setRun(r.run ?? null);
      setApproval(r.approval ?? null);
      if ("preview" in r) setPreview(r.preview ?? null);
      return (r.run ?? null) as Run | null;
    } catch { return null; }
  }, [url]);
  useEffect(() => void poll(), [poll]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(async () => {
      const r = await poll();
      if (r && r.status !== "running" && r.status !== "waiting_approval") onDone();
    }, 1500);
    return () => clearInterval(t);
  }, [live, poll, onDone]);

  async function start() {
    setBusy(true);
    await fetch(url, { method: "POST" }).catch(() => undefined);
    await poll();
    setBusy(false);
  }
  async function decide(approve: boolean) {
    if (!approval) return;
    await fetch(`/api/approvals/${approval.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approve }) });
    setApproval(null);
  }
  return { run, approval, preview, busy, live, start, decide };
}
type Agent = ReturnType<typeof useAgent>;

/** A running or finished agent chore: authorization card first, then the live browser, a short friendly step list, the result. */
function AgentView({ agent, kind }: { agent: Agent; kind: "bill" | "message" }) {
  const { run, approval, live, decide } = agent;
  if (!run && !approval) return null;
  const bill = kind === "bill";
  const ok = run?.status === "succeeded";
  const sent = ok && !!run?.result?.reference;
  const tone = !ok ? "bad" : sent ? "ok" : "neutral";
  const list = run ? phases(run.steps, bill ? BILL_PHASES : MSG_PHASES) : [];
  return (
    <div className={`gc-agent${live ? " live" : ""}`}>
      {approval && (
        <section id="gc-auth" className="gc-auth" role="alertdialog" aria-labelledby="gc-auth-title" aria-describedby="gc-auth-reason">
          <div className="gc-auth-tag"><i /><IconLock size={14} /> Your authorization is needed</div>
          {bill ? (
            <>
              <h3 id="gc-auth-title">{approval.action || "Authorize a dispute"}</h3>
              <div className="gc-auth-amount">{usd(approval.amountUsd)}</div>
              <dl>
                <div><dt>Payee</dt><dd>{approval.payee}</dd></div>
                <div><dt>Reason</dt><dd id="gc-auth-reason">{approval.reason}</dd></div>
              </dl>
            </>
          ) : (
            <>
              <h3 id="gc-auth-title" className="big">Send this to {approval.payee || agent.preview?.recipient || "your cardiologist"}?</h3>
              <dl>
                {approval.action && <div><dt>Action</dt><dd>{approval.action}</dd></div>}
                <div><dt>Reason</dt><dd id="gc-auth-reason">{approval.reason}</dd></div>
              </dl>
            </>
          )}
          <div className="gc-auth-actions">
            <button type="button" className="gc-btn deny" onClick={() => decide(false)}>Deny</button>
            <button type="button" className="gc-btn allow" onClick={() => decide(true)}>{bill ? "Authorize" : "Send"}</button>
          </div>
          <p className="gc-auth-note">The agent is paused until you decide. {bill ? "Simulated payment, no real money moves." : "It asks a professional to review. It does not change your treatment."}</p>
        </section>
      )}

      {run && (
        <>
          {!live && run.summary && (
            <section className={`gc-result ${tone}`}>
              <div className="gc-band">
                <div>
                  <span className="gc-kicker">{ok ? "Agent run finished" : "Agent run did not complete"}</span>
                  <h3>{run.summary}</h3>
                </div>
                {tone === "ok" ? <Stamp tone="teal">{bill ? "Dispute filed" : "Sent"}</Stamp> : tone === "bad" ? <Stamp tone="red">Not completed</Stamp> : null}
              </div>
              {run.result?.reference && (
                <div className="gc-ticket">
                  <span className="gc-check" aria-hidden="true"><svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" /><path d="m14.5 24.8 6.4 6.4 12.6-13.6" /></svg></span>
                  <div><span className="gc-kicker">{bill ? "Dispute reference" : `Sent${run.result.recipient ? ` to ${run.result.recipient}` : ""} · reference`}</span><strong>{run.result.reference}</strong></div>
                </div>
              )}
              {run.traceId && (
                <p className="gc-trace">
                  <IconActivity size={14} /> traceroot trace{" "}
                  {run.result?.traceUrl ? <a href={run.result.traceUrl} target="_blank" rel="noreferrer">{run.traceId}</a> : <span>{run.traceId}</span>}
                </p>
              )}
            </section>
          )}

          {live && (
            <div className="gc-run-head">
              <span className={`gc-status ${run.status}`}><i />{statusLabel[run.status] ?? run.status.replace("_", " ")}</span>
              <span className="gc-mono">{run.id}</span>
            </div>
          )}

          {live && run.viewerUrl && (
            <figure className="gc-browser">
              <figcaption><span className="gc-live"><i />Live</span><span>Cloud browser, driven by the agent</span></figcaption>
              <div className="gc-device"><iframe className="viewer" title="Live view of the agent's browser" src={run.viewerUrl} style={{ aspectRatio: "430 / 655" }} /></div>
            </figure>
          )}

          {live && (
            <ol className="gc-phases" aria-live="polite">
              {list.map((p, i) => (
                <li key={i} className="done"><span className="c" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m4 8.4 2.6 2.6L12 5.4" /></svg></span><span>{p.label}</span></li>
              ))}
              {live && (
                <li className={run.status === "waiting_approval" ? "wait" : "now"}>
                  <span className="c" aria-hidden="true" />
                  <span>{run.status === "waiting_approval" ? "Waiting for your approval" : run.steps.length ? "Working…" : "Starting a cloud browser…"}</span>
                </li>
              )}
            </ol>
          )}

          <Fold id={`gc-tech-${kind}`} title={<>Technical details <em>{plural(run.steps.length, "recorded step")}</em></>}>
            <div className="gc-run-head">
              <span className={`gc-status ${run.status}`}><i />{statusLabel[run.status] ?? run.status.replace("_", " ")}</span>
              <span className="gc-mono">{run.id}</span>
            </div>
            {run.result && (
              <dl className="gc-metrics">
                {run.result.outcome && <div className="wide"><dt>Outcome</dt><dd>{run.result.outcome.replace(/_/g, " ")}</dd></div>}
                {run.result.strategyVersion != null && <div><dt>Strategy</dt><dd className="sm">{run.result.strategyVersion}</dd></div>}
                {run.result.toolCalls != null && <div><dt>Tool calls</dt><dd><CountUp value={run.result.toolCalls} /></dd></div>}
                {run.result.ms != null && <div><dt>Duration</dt><dd>{(run.result.ms / 1000).toFixed(1)} s</dd></div>}
              </dl>
            )}
            <div className="gc-steps">
              <span className="gc-rail" aria-hidden="true"><i /></span>
              <ol>{run.steps.map((s, i) => <StepRow key={i} s={s} n={i + 1} />)}</ol>
            </div>
          </Fold>
        </>
      )}
    </div>
  );
}

function Disclaimer() {
  return (
    <p className="gc-fine">
      <IconShield size={16} />
      <span>Synthetic data and simulated payments. GenomeCare does not diagnose, prescribe, or tell you to change treatment.</span>
    </p>
  );
}

function Strip() {
  return <div className="gc-strip"><span>Live · Synthetic patient · Every finding comes from fixed rules with cited sources</span></div>;
}

/** Where the medication and lab lists came from. */
function Provenance({ src }: { src?: RecordsSource }) {
  if (src?.kind === "notte") {
    const t = src.retrievedAt ? new Date(src.retrievedAt) : null;
    return (
      <p className="gc-prov live"><i />
        <span>Retrieved from Harborview Health portal by the browser agent{t && !isNaN(t.getTime()) ? ` · ${t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}{src.ms != null ? ` · ${(src.ms / 1000).toFixed(1)} s` : ""}{src.traceId ? ` · traceroot ${src.traceId}` : ""}</span>
      </p>
    );
  }
  return <p className="gc-prov"><i /><span>Not connected: showing the synthetic record directly</span></p>;
}

type Portal = { busy: boolean; steps: PortalStep[]; shown: number; error?: string };
const STEPS = [
  { n: 1, label: "Connect" },
  { n: 2, label: "Review" },
  { n: 3, label: "Fix a bill" },
  { n: 4, label: "Proof" },
] as const;

export default function Home() {
  const [data, setData] = useState<Data>();
  const [step, setStepRaw] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [vcf, setVcf] = useState<{ name: string; ok: boolean; note: string }>();
  const [authSeen, setAuthSeen] = useState(false);
  const [portal, setPortal] = useState<Portal>({ busy: false, steps: [], shown: 0 });
  const [showPreview, setShowPreview] = useState(false);
  const [fullBody, setFullBody] = useState(false);
  const stepRef = useRef(0);
  // The 3D care room needs WebGL; where the browser has it turned off the welcome screen keeps the flat DNA hero.
  const [webgl, setWebgl] = useState(false);
  useEffect(() => {
    try { const c = document.createElement("canvas"); setWebgl(!!(c.getContext("webgl2") || c.getContext("webgl"))); } catch { setWebgl(false); }
  }, []);
  // If the scene could not start it draws its own static fallback (an svg, no canvas): switch to the flat hero instead.
  const sceneRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = sceneRef.current;
    if (!webgl || !el) return;
    const check = () => { if (el.querySelector(".gc-scene svg") && !el.querySelector(".gc-scene canvas")) setWebgl(false); };
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true });
    check();
    return () => mo.disconnect();
  }, [webgl, data, step]);

  const [preview, setPreview] = useState<Data>();
  const [orbitStage, setOrbitStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    fetchData().then(setPreview).catch(() => {});
    const t1 = setTimeout(() => setOrbitStage(1), 700), t2 = setTimeout(() => setOrbitStage(2), 2300);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, []);
  const orbitSrc = data ?? preview;
  const orbit = useMemo(() => (orbitSrc ? orbitModel(orbitSrc.medications, orbitSrc.genotype, orbitSrc.findings) : undefined), [orbitSrc]);

  const load = useCallback(async () => {
    setData(await fetchData());
  }, []);
  const dispute = useAgent("/api/genomecare/dispute", load);
  const followup = useAgent("/api/genomecare/followup", load);

  const setStep = useCallback((n: number) => {
    stepRef.current = n;
    setStepRaw(n);
    setMaxStep((m) => Math.max(m, n));
    try { if (n > 0) localStorage.setItem(STEP_KEY, String(n)); else localStorage.removeItem(STEP_KEY); } catch { /* private mode */ }
    window.scrollTo(0, 0);
  }, []);

  async function begin(target = 1) {
    setLoadError(false);
    setLoading(true);
    try {
      setData(await fetchData());
      setStep(target);
    } catch {
      setLoadError(true);
    }
    setLoading(false);
  }
  // A reload returns to the step you were on.
  useEffect(() => {
    let saved = 0;
    try { saved = Number(localStorage.getItem(STEP_KEY)) || 0; } catch { /* ignore */ }
    if (saved >= 1 && saved <= 4) { setMaxStep(saved); void begin(saved); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // ...and a run that is live (for example waiting for your approval) opens its own step.
  useEffect(() => {
    if (dispute.live && stepRef.current === 0) void begin(3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispute.live]);
  useEffect(() => {
    if (followup.live && !dispute.live && stepRef.current === 0) void begin(2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followup.live]);

  async function onVcf(file: File | undefined) {
    if (!file) return;
    const head = await file.slice(0, 4096).text();
    const ok = head.startsWith("##fileformat=VCF");
    setVcf({ name: file.name, ok, note: ok ? "Looks like a VCF. It stays on this device until PharmCAT processing is wired in." : "This is not a VCF file (missing ##fileformat=VCF header)." });
  }

  async function connectPortal() {
    setPortal({ busy: true, steps: [], shown: 0 });
    try {
      const r = await fetch("/api/genomecare/records", { method: "POST" });
      const j = await r.json().catch(() => ({}));
      const steps: PortalStep[] = Array.isArray(j.steps) ? j.steps : [];
      if (!r.ok || j.error) { setPortal({ busy: false, steps, shown: steps.length, error: String(j.error ?? `HTTP ${r.status}`) }); return; }
      setPortal({ busy: false, steps, shown: reducedMotion() ? steps.length : 0 });
      await load();
    } catch (e) {
      setPortal({ busy: false, steps: [], shown: 0, error: e instanceof Error ? e.message : "network error" });
    }
  }
  async function disconnectPortal() {
    await fetch("/api/genomecare/records", { method: "DELETE" });
    setPortal({ busy: false, steps: [], shown: 0 });
    await load();
  }
  // The server returns the real steps with their timings when the sign-in finishes; list them one at a time.
  useEffect(() => {
    if (portal.shown >= portal.steps.length) return;
    const t = setTimeout(() => setPortal((p) => ({ ...p, shown: p.shown + 1 })), 220);
    return () => clearTimeout(t);
  }, [portal.shown, portal.steps.length]);

  const pending = dispute.approval ? 3 : followup.approval ? 2 : 0;
  // The "authorization needed" banner hides while the authorization card itself is on screen.
  useEffect(() => {
    if (!pending || pending !== step) { setAuthSeen(false); return; }
    const el = document.getElementById("gc-auth");
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setAuthSeen(e.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, [pending, step]);
  function goAuth() {
    if (step !== pending) setStep(pending);
    setTimeout(() => document.getElementById("gc-auth")?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" }), 80);
  }

  const pick = useCallback((elementId: string) => {
    const el = document.getElementById(elementId);
    if (!el) return;
    el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
    el.classList.remove("gc-flash");
    void el.offsetWidth;
    el.classList.add("gc-flash");
  }, []);

  if (!data || step === 0) {
    return (
      <div className="gc gc-welcome">
        <Strip />
        <header className="gc-top">
          <div className="gc-top-in">
            <div className="gc-brand"><Logo size={26} /><span>Genome<b>Care</b></span></div>
            <span className="gc-pill-tag syn"><i />Synthetic demo</span>
          </div>
        </header>
        {/* Hero: the product in one picture. Your DNA, your medications in orbit, a line where they meet. */}
        <section className="gc-orbit-hero">
          <div className="gc-orbit-copy">
            <span className="gc-kicker gc-in" style={{ "--d": 0 } as CSSProperties}><Helix rungs={7} className="mini" />Your personal medication agent</span>
            <h1 className="gc-headline xl" aria-label="Your medications, checked against your genome and records.">
              {["Your", "medications,", "checked", "against", "your", "genome", "and", "records."].map((w, i) => (
                <span key={i} aria-hidden="true" className={`w${w === "genome" ? " hi" : ""}`} style={{ "--d": i } as CSSProperties}>{w} </span>
              ))}
            </h1>
            <p className="gc-lead gc-in" style={{ "--d": 6 } as CSSProperties}>An agent reads your records, checks each prescription against published guidelines, flags what your care team should review, and handles the follow-up paperwork you authorize.</p>
            <div className="gc-primary gc-in" style={{ "--d": 8 } as CSSProperties}>
              <button type="button" onClick={() => begin(1)} disabled={loading} className="gc-btn pri lg">
                {loading ? <span className="gc-spinner" /> : null}{loading ? "Loading…" : "Load synthetic patient"}{!loading && <IconArrow size={18} className="arr" />}
              </button>
            </div>
            {loadError && <p className="gc-vcf bad" role="alert"><IconAlert size={18} /><span>Could not load the synthetic patient. Try again.</span></p>}
          </div>
          <div className="gc-orbit-wrap">
            <div className="gc-orbit-stage">
              <GenomeOrbitLazy medications={orbit?.meds} genes={orbit?.genes} links={orbit?.links} stage={orbitStage} />
            </div>
            <ul className="gc-orbit-legend" aria-label="What the picture shows">
              <li><i className="dna" />Your DNA</li>
              <li><i className="pill" />Your medications</li>
              <li><i className="amber" />For your doctor to review</li>
              <li><i className="grey" />Could not be checked</li>
            </ul>
          </div>
        </section>
        <main className="gc-col">
          <ol className="gc-points gc-in" style={{ "--d": 10 } as CSSProperties}>
            <li><b>1</b>Checks each prescription against published guidelines</li>
            <li><b>2</b>Flags what your care team should review, with cited sources</li>
            <li><b>3</b>Handles follow-up paperwork only when you authorize it</li>
          </ol>
          <footer className="gc-footer"><Disclaimer /></footer>
        </main>
      </div>
    );
  }

  const concerns = data.findings.filter((f) => f.kind === "review");
  const gaps = data.findings.filter((f) => f.kind !== "review");
  const medName = (id: string) => data.medications.find((m) => m.id === id)?.name;
  const dup = data.billing.duplicates[0];
  const disputed = dup && data.billing.disputes.find((d) => d.chargeId === dup.duplicate.id);
  const dupIds = new Set(data.billing.duplicates.map((d) => d.duplicate.id));
  const dupMed = dup && (data.medications.find((m) => m.rxNumber === dup.duplicate.rxNumber)?.name ?? dup.duplicate.description);
  const medStatus = (id: string) => {
    const fs = data.findings.filter((f) => f.medicationId === id);
    return fs.some((f) => f.kind === "review")
      ? { c: "review", t: "For review" }
      : fs.some((f) => f.kind === "missing_genetic" || f.kind === "missing_lab")
        ? { c: "gap", t: "Missing info" }
        : fs.some((f) => f.kind === "no_rule")
          ? { c: "none", t: "Not checked" }
          : { c: "clear", t: "No finding" };
  };
  const reviewMeds = [...new Set(concerns.map((f) => f.medicationId))];
  const genesCalled = data.genotype.filter((g) => g.diplotype).length;
  const portalConnected = data.recordsSource?.kind === "notte";
  const pharmcat = data.genotypeSource?.kind === "pharmcat";
  const run = dispute.run;
  const disputeRef = (run?.status === "succeeded" && run.result?.reference) || data.billing.disputes[0]?.id;
  const billDone = !dispute.live && (!!disputeRef || !dup);
  const fRun = followup.run;
  const msgSent = fRun?.status === "succeeded" && !!fRun.result?.reference;
  const pipeSub: Record<number, string> = {
    1: `${data.medications.length} meds · ${plural(data.labs.length, "lab")}`,
    2: `${reviewMeds.length} for review`,
    3: dispute.approval ? "waiting for you" : dispute.live ? "agent working" : disputeRef ? String(disputeRef) : plural(data.billing.duplicates.length, "issue"),
    4: run?.traceId ? "trace recorded" : "traces",
  };
  const traces = [
    run?.traceId && { label: "Pharmacy bill run", id: run.traceId, url: run.result?.traceUrl },
    fRun?.traceId && { label: "Message to your cardiologist", id: fRun.traceId, url: fRun.result?.traceUrl },
    data.recordsSource?.traceId && { label: "Reading your patient portal", id: data.recordsSource.traceId, url: undefined },
  ].filter(Boolean) as { label: string; id: string; url?: string }[];
  const portalSteps = portal.steps.slice(0, portal.shown);

  return (
    <div className="gc gc-app">
      <Strip />
      <header className="gc-top">
        <div className="gc-top-in">
          <button type="button" className="gc-brand" onClick={() => setStep(0)} title="Back to the start"><Logo size={26} /><span>Genome<b>Care</b></span></button>
          <nav className="gc-pipe" aria-label="Steps">
            {STEPS.map((s, i) => {
              const state = dispute.approval && s.n === 3 && step !== 3 ? "warn" : s.n === step ? "now" : s.n <= maxStep ? "done" : "todo";
              return (
                <span key={s.n} className="gc-pipe-item">
                  {i > 0 && <span className={`gc-conn${s.n <= maxStep ? " on" : ""}`}><i /></span>}
                  <button type="button" className={`gc-sn ${state}`} disabled={s.n > maxStep} aria-current={s.n === step ? "step" : undefined} onClick={() => setStep(s.n)}>
                    <span className="c" aria-hidden="true">
                      {state === "done" ? <svg viewBox="0 0 16 16"><path d="m4 8.4 2.6 2.6L12 5.4" /></svg> : <b>{state === "warn" ? "!" : s.n}</b>}
                    </span>
                    <span className="x"><span className="t">{s.label}</span><span className="s">{s.n <= maxStep ? pipeSub[s.n] : `step ${s.n}`}</span></span>
                  </button>
                </span>
              );
            })}
          </nav>
          <span className="gc-pill-tag syn"><i />Synthetic patient</span>
        </div>
      </header>

      <main className="gc-col" key={step}>
        {step === 1 && (
          <>
            <span className="gc-kicker gc-in">Step 1 of 4 · Connect · {data.patient.name}, age {data.patient.age}</span>
            <h1 className="gc-headline gc-in" style={{ "--d": 1 } as CSSProperties}>Let&rsquo;s read your records.</h1>
            <p className="gc-lead gc-in" style={{ "--d": 2 } as CSSProperties}>{data.patient.summary}</p>

            <section className="gc-row gc-in" style={{ "--d": 3 } as CSSProperties}>
              <span className={`gc-row-ic${portalConnected ? " ok" : ""}`}>{portalConnected ? <IconCheck size={22} /> : <IconBrowser size={22} />}</span>
              <div className="gc-row-main">
                <span className="gc-kicker">Patient portal</span>
                <strong>
                  {portal.busy ? "The browser agent is signing in to your portal…"
                    : portalConnected ? `${plural(data.medications.length, "medication")}, ${plural(data.labs.length, "lab result")} retrieved by the browser agent${data.recordsSource?.ms != null ? ` in ${(data.recordsSource.ms / 1000).toFixed(1)} s` : ""}`
                      : `${plural(data.medications.length, "medication")}, ${plural(data.labs.length, "lab result")}. Not connected: showing the synthetic record directly`}
                </strong>
                {portal.busy && <div className="gc-sweep" aria-hidden="true"><i /></div>}
                {portal.error && <p className="gc-portal-err" role="alert"><IconAlert size={16} />Could not connect: {portal.error}</p>}
                {portalSteps.length > 0 && (
                  <ol className="gc-portal-steps" aria-live="polite">
                    {portalSteps.map((s, i) => (
                      <li key={i} className={s.ok ? "ok" : "bad"}>
                        <span className="mk">{s.ok ? <IconCheck size={14} /> : <IconAlert size={14} />}</span>
                        <span className="nm">{s.step.replace(/_/g, " ")}</span>
                        <span className="ms">{s.ms} ms</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
              {portalConnected && !portal.busy
                ? <button type="button" className="gc-link" onClick={disconnectPortal}>Disconnect</button>
                : <button type="button" className="gc-btn sm" onClick={connectPortal} disabled={portal.busy}>{portal.busy ? <span className="gc-spinner dark" /> : null}{portal.busy ? "Connecting…" : "Connect patient portal"}</button>}
            </section>

            <section className="gc-row gc-in" style={{ "--d": 4 } as CSSProperties}>
              <span className={`gc-row-ic${pharmcat ? " ok" : ""}`}>{pharmcat ? <IconCheck size={22} /> : <IconDna size={22} />}</span>
              <div className="gc-row-main">
                <span className="gc-kicker">Genome</span>
                <strong>{pharmcat ? `PharmCAT in an isolated microVM · ${plural(genesCalled, "gene")} called · ${data.genotypeSource?.seconds} s` : "Placeholder genotype. It will be replaced by PharmCAT output from a smol machines microVM."}</strong>
                <p className="gc-row-note">Already processed. Cloud isolation is not the same as on-device privacy.</p>
                {vcf && (
                  <p className={`gc-vcf ${vcf.ok ? "ok" : "bad"}`} role="status">
                    {vcf.ok ? <IconCheck size={18} /> : <IconAlert size={18} />}
                    <span><strong>{vcf.name}</strong> {vcf.note}</span>
                  </p>
                )}
              </div>
              <label className="gc-link gc-upload">
                <input type="file" accept=".vcf,.vcf.gz,.txt" onChange={(e) => onVcf(e.target.files?.[0])} />
                <IconUpload size={15} /><span>Upload a genome file<small>.vcf, checked on this device</small></span>
              </label>
            </section>

            <div className="gc-primary gc-in" style={{ "--d": 5 } as CSSProperties}>
              <button type="button" className="gc-btn pri lg" onClick={() => setStep(2)}>Check my medications<IconArrow size={18} className="arr" /></button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <span className="gc-kicker gc-in">Step 2 of 4 · Review · {data.patient.name}</span>
            <h1 className="gc-headline gc-in" style={{ "--d": 1 } as CSSProperties}>
              {reviewMeds.length
                ? <><em>{reviewMeds.length} of your {data.medications.length}</em> medications need{reviewMeds.length === 1 ? "s" : ""} your care team&rsquo;s review.</>
                : "Nothing was flagged for review by our rule set."}
            </h1>
            <p className="gc-lead gc-in" style={{ "--d": 2 } as CSSProperties}>Bring these to your prescriber or pharmacist. They are flags from published guidance, not instructions to change anything.</p>

            <div className="gc-stack gc-in" style={{ "--d": 3 } as CSSProperties}>
              {concerns.map((f, i) => <FindingCard key={f.id} f={f} evidence={data.evidence} medName={medName(f.medicationId)} i={i} />)}
            </div>

            {concerns.length > 0 && (followup.preview || followup.run || followup.approval) && (
              <section className="gc-follow gc-in" style={{ "--d": 4 } as CSSProperties}>
                {!followup.run && !followup.approval && !showPreview && (
                  <button type="button" className="gc-btn block" onClick={() => setShowPreview(true)}><IconMessage size={18} />Ask my cardiologist to review these</button>
                )}
                {followup.preview && !followup.live && !msgSent && (showPreview || !!fRun) && (
                  <div className="gc-card gc-msg">
                    <div className="gc-ch"><h3>Message to your cardiologist</h3><span className="gc-sub">nothing is sent until you approve</span></div>
                    <dl>
                      <div><dt>To</dt><dd>{followup.preview.recipient}</dd></div>
                      <div><dt>Subject</dt><dd>{followup.preview.subject}</dd></div>
                    </dl>
                    <p className={`gc-msg-body${fullBody ? " full" : ""}`}>{followup.preview.body}</p>
                    <button type="button" className="gc-disclose" aria-expanded={fullBody} onClick={() => setFullBody(!fullBody)}>
                      <span>{fullBody ? "Show less" : "Read the whole message"}</span><IconChevron size={16} className={fullBody ? "flip" : ""} />
                    </button>
                    <div className="gc-msg-go">
                      <button type="button" className="gc-btn" onClick={followup.start} disabled={followup.busy}>
                        {followup.busy ? <span className="gc-spinner dark" /> : <IconPlay size={16} />}
                        {followup.busy ? "Starting the browser…" : fRun ? "Have the agent try again" : "Have the agent draft it in my portal"}
                      </button>
                      <p className="gc-hint">The agent signs in to the simulated portal, writes this message, then pauses and asks you before sending. It asks a professional to review. It does not change your treatment.</p>
                    </div>
                  </div>
                )}
                <AgentView agent={followup} kind="message" />
              </section>
            )}

            <div className="gc-folds gc-in" style={{ "--d": 5 } as CSSProperties}>
              <Fold id="gc-f-gaps" title={<>{plural(gaps.length, "thing")} we could not check</>}>
                <p className="gc-fold-note">Checks we could not run, and why.</p>
                <div className="gc-stack">
                  {gaps.map((f, i) => <FindingCard key={f.id} f={f} evidence={data.evidence} medName={medName(f.medicationId)} i={i} />)}
                  {!gaps.length && <p className="gc-fold-note">No gaps found.</p>}
                </div>
              </Fold>
              <Fold id="gc-f-meds" title={<>All {plural(data.medications.length, "medication")}</>}>
                <ul className="gc-meds">
                  {data.medications.map((m) => {
                    const st = medStatus(m.id);
                    return (
                      <li key={m.id} id={`med-${m.id}`}>
                        <span className={`gc-med-icon ${st.c}`}><IconPill size={20} /></span>
                        <div className="gc-med-body">
                          <div className="gc-med-name"><strong>{m.name}</strong> <span>{m.strength}</span></div>
                          <div className="gc-med-sub">{m.directions} · <span className="gc-mono">{m.rxNumber}</span></div>
                        </div>
                        <span className={`gc-chip ${st.c}`}><i />{st.t}</span>
                      </li>
                    );
                  })}
                </ul>
                <Provenance src={data.recordsSource} />
                <p className="gc-fold-note">&ldquo;No finding&rdquo; means none of our fixed rules matched. It is not a statement about the medication.</p>
              </Fold>
              <Fold id="gc-f-records" title="See my records">
                <h3 className="gc-fold-h">How your medications and genes connect</h3>
                <GeneMap medications={data.medications} genotype={data.genotype} findings={data.findings} knownGenes={RULE_GENES} statusOf={medStatus} onPick={pick} />
                <p className="gc-fold-note">Drawn from the findings. A medication without a line is not a statement about the medication.</p>

                <h3 className="gc-fold-h">Genetic results</h3>
                <div className="gc-card gc-table-card">
                  <table className="gc-table">
                    <thead><tr><th scope="col">Gene</th><th scope="col">Diplotype</th><th scope="col">Phenotype</th></tr></thead>
                    <tbody>
                      {[...data.genotype].sort((a, b) => Number(RULE_GENES.includes(b.gene)) - Number(RULE_GENES.includes(a.gene))).map((g) => (
                        <tr key={g.gene}>
                          <th scope="row">{g.gene}</th>
                          <td className={g.diplotype ? "gc-mono-lg" : "muted"}>{g.diplotype ?? "Not called"}</td>
                          <td className={g.phenotype ? "" : "muted"}>{g.phenotype ?? "No result"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="gc-table-note">
                    {data.genotypeSource?.kind === "pharmcat"
                      ? `Called by PharmCAT (${data.genotypeSource.image}) inside a smol machines microVM (smolvm ${data.genotypeSource.smolvmVersion}) in ${data.genotypeSource.seconds} s, with guest network ${data.genotypeSource.guestNetworkProbe}. Genome: PharmCAT's public example file ${data.genotypeSource.vcf}. Cloud isolation is not the same as on-device privacy.`
                      : "Placeholder genotype. It will be replaced by PharmCAT output from a smol machines microVM."}
                  </p>
                </div>

                <h3 className="gc-fold-h">Lab results</h3>
                <div className="gc-card gc-table-card">
                  <table className="gc-table">
                    <thead><tr><th scope="col">Test</th><th scope="col" className="num">Result</th><th scope="col" className="num">Reference</th></tr></thead>
                    <tbody>
                      {data.labs.map((l) => (
                        <tr key={l.code}>
                          <th scope="row">{l.name}<small>{l.date}</small></th>
                          <td className="num"><b>{l.value}</b> <small className="inline">{l.unit}</small></td>
                          <td className="num muted">{l.range}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Provenance src={data.recordsSource} />
                </div>
              </Fold>
            </div>

            <div className="gc-primary gc-in" style={{ "--d": 6 } as CSSProperties}>
              <button type="button" className="gc-btn pri lg" onClick={() => setStep(3)}>Next: check my pharmacy bill<IconArrow size={18} className="arr" /></button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <span className="gc-kicker gc-in">Step 3 of 4 · Fix a bill</span>
            <h1 className="gc-headline gc-in" style={{ "--d": 1 } as CSSProperties}>
              {!dup ? "No billing issues found."
                : disputeRef && !dispute.live ? <>Your dispute for {dupMed} is <em>on file</em>.</>
                  : <>It looks like you were charged twice for {dupMed}: <em>{usd(dup.duplicate.amountUsd)}</em>.</>}
            </h1>

            {dup && !dispute.approval && (
              <section className="gc-in" style={{ "--d": 2 } as CSSProperties}>
                <span className="gc-pill-tag warn"><i />Possible duplicate charge</span>
                <p className="gc-dup-desc">{dup.duplicate.description}</p>
                <div className="gc-pair">
                  {[{ c: dup.keep, tag: "Original" }, { c: dup.duplicate, tag: "Possible duplicate" }].map(({ c, tag }) => (
                    <div key={c.id} className={c.id === dup.duplicate.id ? "dupe" : ""}>
                      <span className="gc-pair-tag">{tag}</span>
                      <b>{usd(c.amountUsd)}</b>
                      <span className="gc-pair-meta">{c.date} · {c.rxNumber}</span>
                      <span className="gc-mono">{c.id}</span>
                    </div>
                  ))}
                </div>
                <p className="gc-dup-reason">{dup.reason}</p>
                {disputed && <p className="gc-onfile"><IconCheck size={18} /><span>Dispute on file at the pharmacy. Reference <strong>{disputed.id}</strong></span></p>}
              </section>
            )}

            <div className="gc-in" style={{ "--d": 3 } as CSSProperties}><AgentView agent={dispute} kind="bill" /></div>

            {!dispute.live && (
              <div className="gc-primary gc-in" style={{ "--d": 4 } as CSSProperties}>
                {billDone ? (
                  <button type="button" className="gc-btn pri lg" onClick={() => setStep(4)}>Next: see the proof<IconArrow size={18} className="arr" /></button>
                ) : (
                  <button type="button" className="gc-btn pri lg" onClick={dispute.start} disabled={dispute.busy}>
                    {dispute.busy ? <span className="gc-spinner" /> : <IconPlay size={18} />}
                    {dispute.busy ? "Starting the browser…" : run ? "Have the agent try again" : "Have the agent dispute it"}
                  </button>
                )}
                {dispute.busy && <div className="gc-sweep" aria-hidden="true"><i /></div>}
                <p className="gc-hint">
                  {billDone ? null : "The agent opens the simulated pharmacy site in a cloud browser. It pauses and asks you before it submits anything. "}
                  {billDone
                    ? <button type="button" className="gc-link" onClick={dispute.start} disabled={dispute.busy}>Run the billing agent again</button>
                    : <button type="button" className="gc-link" onClick={() => setStep(4)}>Skip to the proof</button>}
                </p>
              </div>
            )}

            <div className="gc-folds gc-in" style={{ "--d": 5 } as CSSProperties}>
              <Fold id="gc-charges" title={<>Show all {plural(data.billing.charges.length, "charge")}</>}>
                <ul className="gc-charges">
                  {data.billing.charges.map((c) => (
                    <li key={c.id} className={dupIds.has(c.id) ? "dupe" : ""}>
                      <span><span className="gc-mono">{c.id}</span>{c.description}</span>
                      <b>{usd(c.amountUsd)}</b>
                    </li>
                  ))}
                </ul>
                <p className="gc-simlinks">
                  Simulated sites:{" "}
                  <a href="/sim/portal" target="_blank" rel="noreferrer">patient portal<IconExternal size={14} /></a>
                  <a href="/sim/pharmacy" target="_blank" rel="noreferrer">pharmacy billing<IconExternal size={14} /></a>
                </p>
              </Fold>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <span className="gc-kicker gc-in">Step 4 of 4 · Proof</span>
            <h1 className="gc-headline gc-in" style={{ "--d": 1 } as CSSProperties}>Everything the agent did is <em>recorded</em>.</h1>

            <section className="gc-proof gc-in" style={{ "--d": 2 } as CSSProperties}>
              <span className="gc-kicker rule">1 · The trace</span>
              {traces.length ? (
                <ul className="gc-traces">
                  {traces.map((t) => (
                    <li key={t.id}>
                      <IconActivity size={18} />
                      <div><strong>{t.label}</strong><span className="gc-mono">traceroot {t.id}</span></div>
                      {t.url && <a className="gc-btn sm" href={t.url} target="_blank" rel="noreferrer">Open trace<IconExternal size={14} /></a>}
                    </li>
                  ))}
                </ul>
              ) : <p className="gc-fold-note">No agent run yet. Have the agent dispute the bill in step 3 and its trace appears here.</p>}
            </section>

            <section className="gc-proof gc-in" style={{ "--d": 3 } as CSSProperties}>
              <span className="gc-kicker rule">2 · Where it ran</span>
              <SystemMap integrations={data.integrations} genotypeSource={data.genotypeSource} recordsSource={data.recordsSource} findings={{ review: concerns.length, total: data.findings.length }}
                run={run} approvalPending={!!dispute.approval} disputeRef={data.billing.disputes[0]?.id} />
              <p className="gc-caption">Cloud isolation is not the same as on-device privacy. Synthetic data and simulated payments.</p>
            </section>

            <section className="gc-proof gc-in" style={{ "--d": 4 } as CSSProperties}>
              <span className="gc-kicker rule">3 · How it gets better</span>
              <div className="gc-primary tight">
                <a className="gc-btn pri lg" href="/eval"><IconChart size={18} />See how the agent is measured and improves<IconArrow size={18} className="arr" /></a>
              </div>
            </section>

            <div className="gc-folds gc-in" style={{ "--d": 5 } as CSSProperties}>
              <Fold id="gc-live-list" title="What is live">
                <p className="gc-fold-note">An honest list of what this demo really runs today.</p>
                <ul className="gc-integrations">
                  {data.integrations.map((i) => (
                    <li key={i.id}>
                      <div><strong>{i.name}</strong>{i.note && <p>{i.note}</p>}</div>
                      <span className={`gc-chip ${i.state}`}><i />{i.state === "live" ? "Live" : "Pending"}</span>
                    </li>
                  ))}
                </ul>
              </Fold>
            </div>
          </>
        )}

        <footer className="gc-footer">
          <Disclaimer />
          <p className="gc-footlinks">Findings come from fixed rules with cited sources, not from an AI model. <a href="/eval">Evaluation and self-improvement</a></p>
        </footer>
      </main>

      {pending > 0 && !(step === pending && authSeen) && (
        <button type="button" className="gc-attn" onClick={goAuth}><i /><span><strong>Authorization needed</strong>The agent is paused until you decide</span><IconArrow size={18} className="arr" /></button>
      )}
    </div>
  );
}
