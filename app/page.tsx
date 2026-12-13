"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import "./components/genomecare.css";
import {
  IconActivity, IconAlert, IconArrow, IconBrowser, IconChart, IconCheck, IconChevron, IconDna, IconDot, IconExternal, IconFlask, IconHome,
  IconLock, IconMinus, IconPill, IconPlay, IconReceipt, IconShield, IconUpload, IconWrench, Logo,
} from "./components/icons";
import { CountUp, Gauge, Helix, Reveal, reducedMotion } from "./components/motion";
import { SystemMap, type EvalInfo } from "./components/SystemMap";
import { GeneMap } from "./components/GeneMap";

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
  review: "Needs professional review",
  missing_genetic: "Missing genetic coverage",
  missing_lab: "Missing lab result",
  no_rule: "Not checked",
};
const kindIcon: Record<Finding["kind"], typeof IconAlert> = {
  review: IconAlert,
  missing_genetic: IconDna,
  missing_lab: IconFlask,
  no_rule: IconMinus,
};
const usd = (n: number) => `$${n.toFixed(2)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fetchData = () => fetch("/api/genomecare").then((r) => r.json() as Promise<Data>);

/** Smooth height open/close (grid rows 0fr to 1fr); content is hidden from tab order while closed. */
function Collapse({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return <div id={id} className={`gc-collapse${open ? " open" : ""}`}><div>{children}</div></div>;
}

function FindingCard({ f, evidence, medName, delay }: { f: Finding; evidence: Data["evidence"]; medName?: string; delay: number }) {
  const [open, setOpen] = useState(false);
  const Icon = kindIcon[f.kind];
  const sources = f.evidenceIds.map((id) => evidence[id]).filter(Boolean);
  const panelId = `ev-${f.id}`;
  return (
    <Reveal as="article" id={`f-${f.id}`} delay={delay} className={`gc-finding ${f.kind}`}>
      <div className="gc-finding-head">
        <span className="gc-pill-tag"><i /><Icon size={14} />{kindLabel[f.kind]}</span>
        {medName && <span className="gc-idst">{medName}</span>}
      </div>
      <h3>{f.title}</h3>
      <p>{f.detail}</p>
      {sources.length > 0 && (
        <div className="gc-evidence">
          <button type="button" className="gc-disclose" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
            <span>{open ? "Hide sources" : `Show ${sources.length} cited source${sources.length > 1 ? "s" : ""}`}</span>
            <IconChevron size={16} className={open ? "flip" : ""} />
          </button>
          <Collapse open={open} id={panelId}>
            <ul>
              {sources.map((e) => (
                <li key={e.id}>
                  <span className={`gc-source ${e.source.startsWith("CPIC") ? "cpic" : "fda"}`}>{e.source}</span>
                  <a href={e.url} target="_blank" rel="noreferrer">{e.title}<IconExternal size={14} /></a>
                </li>
              ))}
            </ul>
          </Collapse>
        </div>
      )}
    </Reveal>
  );
}

type Step = { at: string; tool: string; input: unknown; output: unknown };
type Run = { id: string; status: string; viewerUrl?: string; traceId?: string; summary?: string; steps: Step[]; result?: { outcome?: string; reference?: string; toolCalls?: number; ms?: number; strategyVersion?: string; traceUrl?: string } };
type Approval = { id: string; action: string; payee: string; amountUsd: number; reason: string };

const stepKinds = {
  browser: { label: "Browser", Icon: IconBrowser },
  tool: { label: "Tool", Icon: IconWrench },
  permission: { label: "Permission", Icon: IconShield },
  validation: { label: "Validation", Icon: IconCheck },
} as const;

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

const statusLabel: Record<string, string> = {
  running: "Agent working",
  waiting_approval: "Waiting for you",
  succeeded: "Completed",
  failed: "Did not complete",
};

function Stamp({ tone, children }: { tone: "amber" | "teal" | "red"; children: ReactNode }) {
  return <span className={`gc-stamp ${tone}`}><span>{children}</span></span>;
}

/** The billing chore: a real Notte browser, driven by the agent, with the patient approving the submit. */
function DisputeAgent({ onDone, onAttention, onRun }: { onDone: () => void; onAttention: (needed: boolean) => void; onRun: (run: Run | null) => void }) {
  const [run, setRun] = useState<Run | null>(null);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [busy, setBusy] = useState(false);
  const live = run && (run.status === "running" || run.status === "waiting_approval");

  const poll = useCallback(async () => {
    const r = await fetch("/api/genomecare/dispute").then((x) => x.json());
    setRun(r.run);
    setApproval(r.approval);
    return r.run as Run | null;
  }, []);
  useEffect(() => void poll(), [poll]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(async () => {
      const r = await poll();
      if (r && r.status !== "running" && r.status !== "waiting_approval") onDone();
    }, 1500);
    return () => clearInterval(t);
  }, [live, poll, onDone]);
  useEffect(() => onAttention(!!approval), [approval, onAttention]);
  useEffect(() => onRun(run), [run, onRun]);

  async function start() {
    setBusy(true);
    await fetch("/api/genomecare/dispute", { method: "POST" });
    await poll();
    setBusy(false);
  }
  async function decide(approve: boolean) {
    if (!approval) return;
    await fetch(`/api/approvals/${approval.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approve }) });
    setApproval(null);
  }

  const ok = run?.status === "succeeded";
  const tone = !ok ? "bad" : run?.result?.reference ? "ok" : "neutral";
  return (
    <div className={`gc-agent${live ? " live" : ""}`}>
      {!live && (
        <div className="gc-agent-start">
          <button type="button" className="gc-btn pri block" onClick={start} disabled={busy}>
            {busy ? <span className="gc-spinner" /> : <IconPlay size={18} />}
            {busy ? "Starting the browser…" : run ? "Run the billing agent again" : "Have the agent check my pharmacy bill"}
          </button>
          {busy && <div className="gc-sweep" aria-hidden="true"><i /></div>}
          <p className="gc-hint">The agent opens the simulated pharmacy site in a cloud browser. It pauses and asks you before it submits anything.</p>
        </div>
      )}

      {approval && (
        <section id="gc-auth" className="gc-auth" role="alertdialog" aria-labelledby="gc-auth-title" aria-describedby="gc-auth-reason">
          <div className="gc-auth-tag"><i /><IconLock size={14} /> Your authorization is needed</div>
          <h3 id="gc-auth-title">{approval.action || "Authorize a dispute"}</h3>
          <div className="gc-auth-amount">{usd(approval.amountUsd)}</div>
          <dl>
            <div><dt>Payee</dt><dd>{approval.payee}</dd></div>
            <div><dt>Reason</dt><dd id="gc-auth-reason">{approval.reason}</dd></div>
          </dl>
          <div className="gc-auth-actions">
            <button type="button" className="gc-btn deny" onClick={() => decide(false)}>Deny</button>
            <button type="button" className="gc-btn allow" onClick={() => decide(true)}>Authorize</button>
          </div>
          <p className="gc-auth-note">The agent is paused until you decide. Simulated payment, no real money moves.</p>
        </section>
      )}

      {run && (
        <>
          <div className="gc-run-head">
            <span className={`gc-status ${run.status}`}><i />{statusLabel[run.status] ?? run.status.replace("_", " ")}</span>
            <span className="gc-mono">{run.id}</span>
          </div>

          {live && run.viewerUrl && (
            <figure className="gc-browser">
              <figcaption><span className="gc-live"><i />Live</span><span>Cloud browser, driven by the agent</span></figcaption>
              <div className="gc-device"><iframe className="viewer" title="Live view of the agent's browser" src={run.viewerUrl} style={{ aspectRatio: "430 / 655" }} /></div>
            </figure>
          )}

          {!live && run.summary && (
            <section className={`gc-result ${tone}`}>
              <div className="gc-band">
                <div>
                  <span className="gc-kicker">{ok ? "Agent run finished" : "Agent run did not complete"}</span>
                  <h3>{run.summary}</h3>
                </div>
                {tone === "ok" ? <Stamp tone="teal">Dispute filed</Stamp> : tone === "bad" ? <Stamp tone="red">Not completed</Stamp> : null}
              </div>
              {run.result?.reference && (
                <div className="gc-ticket">
                  <span className="gc-check" aria-hidden="true"><svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" /><path d="m14.5 24.8 6.4 6.4 12.6-13.6" /></svg></span>
                  <div><span className="gc-kicker">Dispute reference</span><strong>{run.result.reference}</strong></div>
                </div>
              )}
              {run.result && (
                <dl className="gc-metrics">
                  {run.result.outcome && <div className="wide"><dt>Outcome</dt><dd>{run.result.outcome.replace(/_/g, " ")}</dd></div>}
                  {run.result.strategyVersion != null && <div><dt>Strategy</dt><dd className="sm">{run.result.strategyVersion}</dd></div>}
                  {run.result.toolCalls != null && <div><dt>Tool calls</dt><dd><CountUp value={run.result.toolCalls} /></dd></div>}
                  {run.result.ms != null && <div><dt>Duration</dt><dd>{(run.result.ms / 1000).toFixed(1)} s</dd></div>}
                </dl>
              )}
              {run.traceId && (
                <p className="gc-trace">
                  <IconActivity size={14} /> traceroot trace{" "}
                  {run.result?.traceUrl ? <a href={run.result.traceUrl} target="_blank" rel="noreferrer">{run.traceId}</a> : <span>{run.traceId}</span>}
                </p>
              )}
            </section>
          )}

          <div className="gc-card gc-timeline">
            <div className="gc-ch"><h3>What the agent did</h3><span className="gc-sub">{run.steps.length} step{run.steps.length === 1 ? "" : "s"}</span></div>
            <div className="gc-steps">
              <span className="gc-rail" aria-hidden="true"><i /></span>
              <ol>
                {run.steps.map((s, i) => <StepRow key={i} s={s} n={i + 1} />)}
                {live && (
                  <li className={`gc-step pending ${run.status}`}>
                    <span className="gc-step-icon">{run.status === "waiting_approval" ? <IconLock size={16} /> : <span className="gc-spinner dark" />}</span>
                    <div className="gc-step-body">
                      <div className="gc-step-line">
                        <span className="gc-step-name">{run.status === "waiting_approval" ? "Paused for your authorization" : run.steps.length ? "Working…" : "Starting a cloud browser…"}</span>
                      </div>
                    </div>
                  </li>
                )}
              </ol>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const TABS = [
  { id: "overview", label: "Overview", Icon: IconHome },
  { id: "medications", label: "Medications", Icon: IconPill },
  { id: "records", label: "Records", Icon: IconDna },
  { id: "billing", label: "Billing", Icon: IconReceipt },
] as const;

function Tabs({ active, dots, className }: { active: string; dots: Record<string, { tone: string; label: string } | undefined>; className: string }) {
  const idx = Math.max(0, TABS.findIndex((t) => t.id === active));
  return (
    <nav className={className} aria-label="Sections" style={{ "--i": idx } as CSSProperties}>
      <i className="gc-tab-ind" aria-hidden="true" />
      {TABS.map(({ id, label, Icon }) => (
        <a key={id} href={`#${id}`} className={active === id ? "on" : ""} aria-current={active === id ? "true" : undefined}>
          <span className="gc-tab-icon"><Icon size={20} /></span>
          <span>{label}</span>
          {dots[id] && <i className={`gc-nd ${dots[id]!.tone}`} role="img" aria-label={dots[id]!.label} />}
        </a>
      ))}
    </nav>
  );
}

function Disclaimer({ full }: { full?: boolean }) {
  return (
    <p className="gc-fine">
      <IconShield size={16} />
      <span>
        Synthetic data and simulated payments. GenomeCare does not diagnose, prescribe, or tell you to change treatment.
        {full && " Findings come from fixed rules with cited sources, not from an AI model."}
      </span>
    </p>
  );
}

function Strip() {
  return <div className="gc-strip"><span>Live · Synthetic patient · Every finding comes from fixed rules with cited sources</span></div>;
}

function Brand({ href }: { href?: string }) {
  const inner = <><Logo size={26} /><span>Genome<b>Care</b></span></>;
  return href ? <a className="gc-brand" href={href}>{inner}</a> : <div className="gc-brand">{inner}</div>;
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
/** "Connect patient portal": a real cloud-browser sign-in to the simulated portal. Steps are listed as the server reported them. */
function PortalConnect({ portal, connected, onConnect, onDisconnect, compact }: { portal: Portal; connected: boolean; onConnect: () => void; onDisconnect: () => void; compact?: boolean }) {
  const steps = portal.steps.slice(0, portal.shown);
  return (
    <div className={`gc-portal${compact ? " compact" : ""}`}>
      {!connected || portal.busy ? (
        <button type="button" className="gc-btn sm block" onClick={onConnect} disabled={portal.busy}>
          {portal.busy ? <span className="gc-spinner dark" /> : <IconBrowser size={16} />}
          {portal.busy ? "Browser agent is signing in…" : "Connect patient portal"}
        </button>
      ) : (
        !compact && <button type="button" className="gc-btn sm ghost" onClick={onDisconnect}>Disconnect patient portal</button>
      )}
      {portal.busy && <div className="gc-sweep" aria-hidden="true"><i /></div>}
      {portal.error && <p className="gc-portal-err" role="alert"><IconAlert size={16} />Could not connect: {portal.error}</p>}
      {steps.length > 0 && (
        <ol className="gc-portal-steps" aria-live="polite">
          {steps.map((s, i) => (
            <li key={i} className={s.ok ? "ok" : "bad"}>
              <span className="mk">{s.ok ? <IconCheck size={14} /> : <IconAlert size={14} />}</span>
              <span className="nm">{s.step.replace(/_/g, " ")}</span>
              <span className="ms">{s.ms} ms</span>
            </li>
          ))}
        </ol>
      )}
      {!compact && !portal.busy && !steps.length && !connected && <p className="gc-hint">Starts a cloud browser that signs in to the simulated patient portal and reads your medications and lab results. Takes a few seconds.</p>}
    </div>
  );
}

const STAGES: { id: string; label: string; note: string; done: (d: Data) => string }[] = [
  { id: "records", label: "Reading records", note: "Medications and lab results", done: (d) => `${plural(d.medications.length, "medication")} · ${plural(d.labs.length, "lab result")}${d.recordsSource?.kind === "notte" ? " · from the patient portal" : ""}` },
  { id: "genome", label: "Reading genome result", note: "Stored result, not re-run now", done: (d) => `${plural(d.genotype.length, "gene")}${d.genotypeSource?.kind === "pharmcat" ? " · from an earlier PharmCAT run" : " · placeholder"}` },
  { id: "rules", label: "Checking medications against guidelines", note: "Fixed rules with cited sources", done: (d) => `${plural(d.findings.length, "finding")} from fixed rules` },
  { id: "bill", label: "Checking the pharmacy bill", note: "Simulated pharmacy statement", done: (d) => `${plural(d.billing.charges.length, "charge")} · ${d.billing.duplicates.length} possible duplicate${d.billing.duplicates.length === 1 ? "" : "s"}` },
];
const STAGE_MS = 400;

function PipeNode({ state, label, sub, href }: { state: "todo" | "now" | "done" | "warn" | "bad"; label: string; sub: string; href: string }) {
  return (
    <a className={`gc-sn ${state}`} href={href}>
      <span className="c" aria-hidden="true">
        {state === "done" && <svg viewBox="0 0 16 16"><path d="m4 8.4 2.6 2.6L12 5.4" /></svg>}
        {state === "warn" && <b>!</b>}
        {state === "bad" && <b>×</b>}
      </span>
      <span className="x"><span className="t">{label}</span><span className="s">{sub}</span></span>
    </a>
  );
}

export default function Home() {
  const [data, setData] = useState<Data>();
  const [pre, setPre] = useState<Data>();
  const [phase, setPhase] = useState<"idle" | "analysing">("idle");
  const [stage, setStage] = useState(0);
  const [skip, setSkip] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [vcf, setVcf] = useState<{ name: string; ok: boolean; note: string }>();
  const [active, setActive] = useState<string>("overview");
  const [attention, setAttention] = useState(false);
  const [authSeen, setAuthSeen] = useState(false);
  const [showCharges, setShowCharges] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [evalInfo, setEvalInfo] = useState<EvalInfo>(null);
  const [portal, setPortal] = useState<Portal>({ busy: false, steps: [], shown: 0 });
  const loadedRef = useRef(false);

  const load = useCallback(async () => {
    setData(await fetchData());
  }, []);

  // The welcome screen reads the same endpoint once so the system map shows real integration status before anything is pressed.
  useEffect(() => {
    fetchData().then(setPre).catch(() => undefined);
    fetch("/api/eval").then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j || typeof j !== "object") return;
      const n = (v: unknown) => (Array.isArray(v) ? v.length : undefined);
      const strategy = typeof j.strategy?.currentVersion === "string" ? j.strategy.currentVersion : undefined;
      setEvalInfo({ runs: n(j.runs), experiments: n(j.experiments), strategy });
    }).catch(() => undefined);
  }, []);

  async function begin() {
    setLoadError(false);
    setStage(0);
    setSkip(reducedMotion());
    setPhase("analysing");
    try {
      setPre(await fetchData());
    } catch {
      setPhase("idle");
      setLoadError(true);
    }
  }
  const fetched = phase === "analysing" ? pre : undefined;
  // Stages tick only once the response is in, so a tick never claims work that has not happened.
  useEffect(() => {
    if (phase !== "analysing" || !fetched) return;
    const t = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length)), STAGE_MS);
    return () => clearInterval(t);
  }, [phase, fetched]);
  useEffect(() => {
    if (phase !== "analysing" || !fetched) return;
    if (skip) { setData(fetched); return; }
    if (stage >= STAGES.length) {
      const t = setTimeout(() => setData(fetched), 320);
      return () => clearTimeout(t);
    }
  }, [phase, fetched, stage, skip]);

  async function onVcf(file: File | undefined) {
    if (!file) return;
    const head = await file.slice(0, 4096).text();
    const ok = head.startsWith("##fileformat=VCF");
    setVcf({ name: file.name, ok, note: ok ? "Looks like a VCF. It stays on this device until PharmCAT processing is wired in." : "This is not a VCF file (missing ##fileformat=VCF header)." });
  }

  const loaded = !!data;
  useEffect(() => { loadedRef.current = loaded; }, [loaded]);
  const refresh = useCallback(async () => {
    const d = await fetchData();
    if (loadedRef.current) setData(d); else setPre(d);
  }, []);
  async function connectPortal() {
    setPortal({ busy: true, steps: [], shown: 0 });
    try {
      const r = await fetch("/api/genomecare/records", { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) { setPortal({ busy: false, steps: Array.isArray(j.steps) ? j.steps : [], shown: 99, error: String(j.error ?? `HTTP ${r.status}`) }); return; }
      const steps: PortalStep[] = Array.isArray(j.steps) ? j.steps : [];
      setPortal({ busy: false, steps, shown: reducedMotion() ? steps.length : 0 });
      await refresh();
    } catch (e) {
      setPortal({ busy: false, steps: [], shown: 0, error: e instanceof Error ? e.message : "network error" });
    }
  }
  async function disconnectPortal() {
    await fetch("/api/genomecare/records", { method: "DELETE" });
    setPortal({ busy: false, steps: [], shown: 0 });
    await refresh();
  }
  useEffect(() => {
    if (portal.shown >= portal.steps.length) return;
    const t = setTimeout(() => setPortal((p) => ({ ...p, shown: p.shown + 1 })), 220);
    return () => clearTimeout(t);
  }, [portal.shown, portal.steps.length]);

  useEffect(() => {
    if (!loaded) return;
    window.scrollTo(0, 0);
    const spy = () => {
      let cur: string = TABS[0].id;
      for (const t of TABS) {
        const el = document.getElementById(t.id);
        if (el && el.getBoundingClientRect().top <= 180) cur = t.id;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = TABS[TABS.length - 1].id;
      setActive(cur);
    };
    spy();
    window.addEventListener("scroll", spy, { passive: true });
    return () => window.removeEventListener("scroll", spy);
  }, [loaded]);

  // The "authorization needed" banner hides while the authorization card itself is on screen.
  useEffect(() => {
    if (!attention) { setAuthSeen(false); return; }
    const el = document.getElementById("gc-auth");
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setAuthSeen(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [attention]);

  const pick = useCallback((elementId: string) => {
    const el = document.getElementById(elementId);
    if (!el) return;
    el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
    el.classList.remove("gc-flash");
    void el.offsetWidth;
    el.classList.add("gc-flash");
  }, []);

  const mapSource = data ?? pre;
  const portalConnected = mapSource?.recordsSource?.kind === "notte";
  const portalSlot = mapSource && (!portalConnected || portal.busy || portal.steps.length > 0 || portal.error)
    ? <PortalConnect compact portal={portal} connected={portalConnected} onConnect={connectPortal} onDisconnect={disconnectPortal} />
    : null;

  if (!data) {
    const shown = fetched ? stage : 0;
    const lamps = pre?.integrations.filter((i) => ["rules", "pharmcat", "notte", "traceroot"].includes(i.id)) ?? [];
    return (
      <div className="gc gc-welcome">
        <Strip />
        <header className="gc-top">
          <div className="gc-top-in">
            <Brand />
            <div className="gc-lamps">
              {lamps.map((i) => <span key={i.id} title={i.note}><i className={i.state} />{i.id} <em>{i.state}</em></span>)}
            </div>
            <a className="gc-evlink" href="/eval"><IconChart size={15} /><span>Evaluation<span className="long"> and self-improvement</span></span><IconArrow size={14} /></a>
          </div>
        </header>

        <main>
          <div className="gc-whero">
            <div className="gc-wcopy">
              {phase === "idle" ? (
                <>
                  <div className="gc-eyebrow"><Helix rungs={9} className="mini" /><span>Personal pharmacogenomics agent · Synthetic demo</span></div>
                  <h1 aria-label="Your medications, checked against your genome and records.">
                    {["Your", "medications,", "checked", "against", "your", "genome", "and", "records."].map((w, i) => (
                      <span key={i} aria-hidden="true" className={`w${w === "genome" ? " hi" : ""}`} style={{ "--d": i } as CSSProperties}>{w} </span>
                    ))}
                  </h1>
                  <p className="gc-lead">An agent reads your records, checks each prescription against published guidelines, flags what your care team should review, and handles the follow-up paperwork you authorize.</p>
                  <div className="gc-start">
                    <span className="gc-kicker rule">Get started</span>
                    <p>Try the demo with a synthetic patient, or check that your own genome file is readable.</p>
                    <div className="gc-cta">
                      <button type="button" onClick={begin} className="gc-btn pri lg">Load synthetic patient<IconArrow size={18} /></button>
                      <label className="gc-upload">
                        <input type="file" accept=".vcf,.vcf.gz,.txt" onChange={(e) => onVcf(e.target.files?.[0])} />
                        <span className="gc-upload-icon"><IconUpload size={18} /></span>
                        <span><strong>Upload a genome file</strong><small>.vcf, checked on this device</small></span>
                      </label>
                    </div>
                    {loadError && <p className="gc-vcf bad" role="alert"><IconAlert size={18} /><span>Could not load the synthetic patient. Try again.</span></p>}
                    {vcf && (
                      <p className={`gc-vcf ${vcf.ok ? "ok" : "bad"}`} role="status">
                        {vcf.ok ? <IconCheck size={18} /> : <IconAlert size={18} />}
                        <span><strong>{vcf.name}</strong> {vcf.note}</span>
                      </p>
                    )}
                  </div>
                  <Disclaimer />
                </>
              ) : (
                <section className="gc-card gc-analyse" role="status" aria-live="polite">
                  <div className="gc-ch"><h2>Reading the synthetic patient</h2><span className="gc-sub">{Math.min(shown, STAGES.length)} / {STAGES.length}</span></div>
                  <div className={`gc-beam${fetched ? "" : " wait"}`} aria-hidden="true"><i style={{ transform: `scaleX(${shown / STAGES.length})` }} /></div>
                  <ol className="gc-stages">
                    {STAGES.map((s, i) => {
                      const st = !fetched ? (i === 0 ? "now" : "todo") : i < shown ? "done" : i === shown ? "now" : "todo";
                      return (
                        <li key={s.id} className={st}>
                          <span className="c" aria-hidden="true">{st === "done" && <svg viewBox="0 0 16 16"><path d="m4 8.4 2.6 2.6L12 5.4" /></svg>}</span>
                          <div><strong>{s.label}</strong><small>{st === "done" && fetched ? s.done(fetched) : s.note}</small></div>
                        </li>
                      );
                    })}
                  </ol>
                  <div className="gc-analyse-foot">
                    <Helix rungs={9} className="mini" />
                    <button type="button" className="gc-btn sm" onClick={() => setSkip(true)}>Skip<IconArrow size={14} /></button>
                  </div>
                </section>
              )}
            </div>

            <div className="gc-wmap">
              <div className="gc-card gc-frame">
                <div className="gc-ch"><h2>What we built</h2><span className="gc-sub">{pre ? "status read from the running system" : "reading status…"}</span></div>
                <div className="gc-cb">
                  <SystemMap integrations={pre?.integrations} genotypeSource={pre?.genotypeSource} recordsSource={pre?.recordsSource} evalInfo={evalInfo} disputeRef={pre?.billing.disputes[0]?.id} portalSlot={portalSlot} />
                  <p className="gc-caption">Cloud isolation is not the same as on-device privacy. Synthetic data and simulated payments.</p>
                </div>
              </div>
            </div>
          </div>

          <ul className="gc-points">
            <li><span><IconDna size={18} /></span>Checks each prescription against published guidelines</li>
            <li><span><IconAlert size={18} /></span>Flags what your care team should review, with cited sources</li>
            <li><span><IconLock size={18} /></span>Handles follow-up paperwork only when you authorize it</li>
          </ul>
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
  const inRuleSet = data.medications.filter((m) => !data.findings.some((f) => f.medicationId === m.id && f.kind === "no_rule")).length;
  const genesCalled = data.genotype.filter((g) => g.diplotype).length;
  const nDup = data.billing.duplicates.length;
  const runLive = !!run && (run.status === "running" || run.status === "waiting_approval");
  const disputeRef = (run?.status === "succeeded" && run.result?.reference) || data.billing.disputes[0]?.id;
  const agentNode: { state: "todo" | "now" | "done" | "warn" | "bad"; sub: string } =
    run?.status === "waiting_approval" ? { state: "warn", sub: "waiting for you" }
      : run?.status === "running" ? { state: "now", sub: "running" }
        : disputeRef ? { state: "done", sub: String(disputeRef) }
          : run?.status === "failed" ? { state: "bad", sub: "did not complete" }
            : { state: "todo", sub: "idle" };
  const gapKinds = [
    gaps.filter((f) => f.kind === "missing_genetic").length && `${gaps.filter((f) => f.kind === "missing_genetic").length} genetic`,
    gaps.filter((f) => f.kind === "missing_lab").length && `${gaps.filter((f) => f.kind === "missing_lab").length} lab`,
    gaps.filter((f) => f.kind === "no_rule").length && `${gaps.filter((f) => f.kind === "no_rule").length} not checked`,
  ].filter(Boolean).join(" · ");
  const dots = {
    overview: concerns.length ? { tone: "amber", label: `${concerns.length} for review` } : undefined,
    billing: attention ? { tone: "amber pulse", label: "needs your attention" } : runLive ? { tone: "teal pulse", label: "agent working" } : undefined,
  };

  return (
    <div className="gc gc-app">
      <Strip />
      <header className="gc-top">
        <div className="gc-top-in">
          <Brand href="#overview" />
          <Tabs className="gc-nav-top" active={active} dots={dots} />
          <a className="gc-evlink" href="/eval"><IconChart size={15} /><span>Evaluation<span className="long"> and self-improvement</span></span><IconArrow size={14} /></a>
          <span className="gc-pill-tag syn"><i />Synthetic patient</span>
        </div>
        <div className="gc-runbar">
          <div className="gc-runbar-in">
            <div className="gc-spec"><span className="gc-kicker">Patient</span><span className="q">{data.patient.name} · age {data.patient.age} · {data.patient.id}</span></div>
            <div className="gc-pipe">
              <PipeNode state="done" href="#records" label="Records" sub={`${data.medications.length} meds · ${plural(data.labs.length, "lab")}${portalConnected ? " · portal" : ""}`} />
              <span className="gc-conn on"><i /></span>
              <PipeNode state="done" href="#records" label="Genome" sub={data.genotypeSource?.kind === "pharmcat" ? `PharmCAT · ${genesCalled} genes called` : "fixture"} />
              <span className="gc-conn on"><i /></span>
              <PipeNode state="done" href="#review" label="Rules" sub={plural(data.findings.length, "finding")} />
              <span className="gc-conn on"><i /></span>
              <PipeNode state={nDup && !disputeRef ? "warn" : "done"} href="#billing" label="Billing" sub={plural(nDup, "issue")} />
              <span className={`gc-conn${agentNode.state === "done" ? " on" : runLive ? " live" : ""}`}><i /></span>
              <PipeNode state={agentNode.state} href="#billing" label="Agent" sub={agentNode.sub} />
            </div>
          </div>
        </div>
      </header>

      <main>
        <section id="overview" className="gc-section first">
          <Reveal className="gc-card gc-frame gc-overview">
            <div className="gc-band">
              <div>
                <span className="gc-kicker">{data.patient.name} · Age {data.patient.age} · {data.patient.id}</span>
                <h1>{reviewMeds.length ? `${plural(reviewMeds.length, "medication")} need${reviewMeds.length === 1 ? "s" : ""} professional review` : "Nothing was flagged for review by our rule set"}</h1>
                <p>{data.patient.summary}</p>
              </div>
              {reviewMeds.length > 0 && <Stamp tone="amber">For review</Stamp>}
            </div>
            <div className="gc-readout">
              <Gauge value={inRuleSet} total={data.medications.length} label="Medications in rule set" />
              <div className="gc-tiles">
                <a href="#medications" className="gc-tile"><span className="k">Medications</span><b><CountUp value={data.medications.length} /></b><span className="d">{inRuleSet} covered by our rule set</span></a>
                <a href="#review" className={`gc-tile${concerns.length ? " warn" : ""}`}><span className="k">For review</span><b><CountUp value={concerns.length} /></b><span className="d">{reviewMeds.map((id) => medName(id)).filter(Boolean).join(" · ") || "none flagged by our rule set"}</span></a>
                <a href="#missing" className="gc-tile"><span className="k">Info gaps</span><b><CountUp value={gaps.length} /></b><span className="d">{gapKinds || "none"}</span></a>
                <a href="#billing" className={`gc-tile${dup ? " warn" : ""}`}><span className="k">Billing issue{nDup === 1 ? "" : "s"}</span><b><CountUp value={nDup} /></b><span className="d">{dup ? `${usd(dup.duplicate.amountUsd)} possible duplicate` : "none found"}</span></a>
              </div>
            </div>
            <div className="gc-next">
              <span className="gc-kicker rule">What next</span>
              <div className="gc-next-row">
                <a className="gc-btn pri" href="#review"><IconAlert size={16} />See what to bring to your care team</a>
                <a className="gc-btn" href="#medications">Medications</a>
                <a className="gc-btn" href="#records">Genetic and lab results</a>
                <a className="gc-btn" href="#billing">Check my pharmacy bill</a>
                <a className="gc-btn" href="/eval"><IconChart size={16} />Evaluation and self-improvement</a>
              </div>
            </div>
          </Reveal>

          <div className="gc-duo">
            <Reveal className="gc-card gc-frame" delay={1}>
              <div className="gc-ch"><h2>How this works</h2><span className="gc-sub">live status from the running system</span></div>
              <div className="gc-cb">
                <SystemMap integrations={data.integrations} genotypeSource={data.genotypeSource} recordsSource={data.recordsSource} findings={{ review: concerns.length, total: data.findings.length }}
                  run={run} approvalPending={attention} disputeRef={data.billing.disputes[0]?.id} evalInfo={evalInfo} portalSlot={portalSlot} />
                <p className="gc-caption">Cloud isolation is not the same as on-device privacy. Synthetic data and simulated payments.</p>
              </div>
            </Reveal>
            <Reveal className="gc-card gc-frame" delay={2}>
              <div className="gc-ch"><h2>Medication × gene map</h2><span className="gc-sub">drawn from the findings</span></div>
              <div className="gc-cb">
                <GeneMap medications={data.medications} genotype={data.genotype} findings={data.findings} knownGenes={RULE_GENES} statusOf={medStatus} onPick={pick} />
                <p className="gc-caption">Tap a medication or gene to jump to its finding. A medication without a line is not a statement about the medication.</p>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="review" className="gc-section">
          <Reveal className="gc-section-head">
            <h2>For your care team to review</h2>
            <span className="gc-count warn">{concerns.length}</span>
            <p>Bring these to your prescriber or pharmacist. They are flags from published guidance, not instructions to change anything.</p>
          </Reveal>
          <div className="gc-cards two">
            {concerns.map((f, i) => <FindingCard key={f.id} f={f} evidence={data.evidence} medName={medName(f.medicationId)} delay={i} />)}
            {!concerns.length && <div className="gc-card gc-empty">Nothing was flagged for review by our rule set.</div>}
          </div>
        </section>

        <section id="missing" className="gc-section">
          <Reveal className="gc-section-head">
            <h2>Missing information</h2>
            <span className="gc-count">{gaps.length}</span>
            <p>Checks we could not run, and why.</p>
          </Reveal>
          <div className="gc-cards three">
            {gaps.map((f, i) => <FindingCard key={f.id} f={f} evidence={data.evidence} medName={medName(f.medicationId)} delay={i} />)}
            {!gaps.length && <div className="gc-card gc-empty">No gaps found.</div>}
          </div>
        </section>

        <section id="medications" className="gc-section">
          <Reveal className="gc-section-head"><h2>Medications</h2><span className="gc-count">{data.medications.length}</span></Reveal>
          <Reveal className="gc-card">
            <ul className="gc-meds">
              {data.medications.map((m, i) => {
                const st = medStatus(m.id);
                return (
                  <li key={m.id} id={`med-${m.id}`} style={{ "--d": i } as CSSProperties}>
                    <span className={`gc-med-icon ${st.c}`}><IconPill size={20} /></span>
                    <div className="gc-med-body">
                      <div className="gc-med-name"><strong>{m.name}</strong> <span>{m.strength}</span></div>
                      <div className="gc-med-sub">{m.directions}</div>
                    </div>
                    <span className="gc-mono">{m.rxNumber}</span>
                    <span className={`gc-chip ${st.c}`}><i />{st.t}</span>
                  </li>
                );
              })}
            </ul>
            <Provenance src={data.recordsSource} />
          </Reveal>
          <p className="gc-foot">&ldquo;No finding&rdquo; means none of our fixed rules matched. It is not a statement about the medication.</p>
        </section>

        <section id="records" className="gc-section">
          <div className="gc-duo even">
            <div>
              <Reveal className="gc-section-head"><h2>Genetic results</h2><span className="gc-count">{data.genotype.length}</span></Reveal>
              <Reveal className="gc-card gc-table-card">
                <table className="gc-table">
                  <thead><tr><th scope="col">Gene</th><th scope="col">Diplotype</th><th scope="col">Phenotype</th></tr></thead>
                  <tbody>
                    {[...data.genotype].sort((a, b) => Number(RULE_GENES.includes(b.gene)) - Number(RULE_GENES.includes(a.gene))).map((g) => (
                      <tr key={g.gene}>
                        <th scope="row"><span className="gc-idst">{g.gene}</span></th>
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
              </Reveal>
            </div>

            <div>
              <Reveal className="gc-section-head"><h2>Lab results</h2><span className="gc-count">{data.labs.length}</span></Reveal>
              <Reveal className="gc-card gc-table-card">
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
              </Reveal>

              <Reveal className="gc-section-head sub"><h2>Patient portal</h2><span className={`gc-chip ${portalConnected ? "live" : "pending"}`}><i />{portalConnected ? "Connected" : "Not connected"}</span></Reveal>
              <Reveal className="gc-card gc-cb">
                <PortalConnect portal={portal} connected={portalConnected} onConnect={connectPortal} onDisconnect={disconnectPortal} />
              </Reveal>
            </div>
          </div>
        </section>

        <section id="billing" className="gc-section">
          <Reveal className="gc-section-head">
            <h2>Pharmacy billing</h2>
            {dup && <span className="gc-count warn">{nDup}</span>}
          </Reveal>
          <div className="gc-duo bill">
            <div>
              {dup ? (
                <Reveal className="gc-card gc-dup">
                  <div className="gc-dup-head">
                    <span className="gc-pill-tag warn"><i />Possible duplicate charge</span>
                    <strong>{usd(dup.duplicate.amountUsd)}</strong>
                  </div>
                  <p className="gc-dup-desc">{dup.duplicate.description}</p>
                  <div className="gc-pair">
                    {[{ c: dup.keep, tag: "Original" }, { c: dup.duplicate, tag: "Possible duplicate" }].map(({ c, tag }) => (
                      <div key={c.id} className={c.id === dup.duplicate.id ? "dupe" : ""}>
                        <span className="gc-pair-tag">{tag}</span>
                        <span className="gc-mono">{c.id}</span>
                        <span className="gc-pair-meta">{c.date} · {c.rxNumber}</span>
                        <b>{usd(c.amountUsd)}</b>
                      </div>
                    ))}
                  </div>
                  <p className="gc-dup-reason">{dup.reason}</p>
                  {disputed && <p className="gc-onfile"><IconCheck size={18} /><span>Dispute on file at the pharmacy. Reference <strong>{disputed.id}</strong></span></p>}
                  <button type="button" className="gc-disclose" aria-expanded={showCharges} aria-controls="gc-charges" onClick={() => setShowCharges(!showCharges)}>
                    <span>{showCharges ? "Hide statement" : `Show all ${data.billing.charges.length} charges`}</span>
                    <IconChevron size={16} className={showCharges ? "flip" : ""} />
                  </button>
                  <Collapse open={showCharges} id="gc-charges">
                    <ul className="gc-charges">
                      {data.billing.charges.map((c) => (
                        <li key={c.id} className={dupIds.has(c.id) ? "dupe" : ""}>
                          <span><span className="gc-mono">{c.id}</span>{c.description}</span>
                          <b>{usd(c.amountUsd)}</b>
                        </li>
                      ))}
                    </ul>
                  </Collapse>
                </Reveal>
              ) : (
                <div className="gc-card gc-empty">No billing issues found.</div>
              )}
              <p className="gc-simlinks">
                Simulated sites:{" "}
                <a href="/sim/portal" target="_blank" rel="noreferrer">patient portal<IconExternal size={14} /></a>
                <a href="/sim/pharmacy" target="_blank" rel="noreferrer">pharmacy billing<IconExternal size={14} /></a>
              </p>
            </div>

            <DisputeAgent onDone={load} onAttention={setAttention} onRun={setRun} />
          </div>
        </section>

        <section id="status" className="gc-section">
          <Reveal className="gc-section-head"><h2>What is live</h2><p>An honest list of what this demo really runs today.</p></Reveal>
          <Reveal className="gc-card">
            <ul className="gc-integrations">
              {data.integrations.map((i) => (
                <li key={i.id}>
                  <div><strong>{i.name}</strong>{i.note && <p>{i.note}</p>}</div>
                  <span className={`gc-chip ${i.state}`}><i />{i.state === "live" ? "Live" : "Pending"}</span>
                </li>
              ))}
            </ul>
          </Reveal>
        </section>

        <Reveal as="a" className="gc-evalcta" href="/eval">
          <span className="ic"><IconChart size={22} /></span>
          <span className="tx"><span className="gc-kicker">Benchmark results and the improvement journey</span><strong>Evaluation and self-improvement</strong></span>
          <IconArrow size={22} />
        </Reveal>

        <footer className="gc-footer"><Disclaimer full /></footer>
      </main>

      {attention && !authSeen && (
        <a className="gc-attn" href="#gc-auth"><i /><span><strong>Authorization needed</strong>The agent is paused until you decide</span><IconArrow size={18} /></a>
      )}
      <Tabs className="gc-tabs" active={active} dots={dots} />
    </div>
  );
}
