"use client";
import { useCallback, useEffect, useState } from "react";
import "./components/genomecare.css";
import {
  IconActivity, IconAlert, IconBrowser, IconCheck, IconChevron, IconDna, IconDot, IconExternal, IconFlask, IconHelp, IconHome,
  IconLock, IconMinus, IconPill, IconPlay, IconReceipt, IconShield, IconUpload, IconWrench, Logo,
} from "./components/icons";

type Med = { id: string; name: string; strength: string; directions: string; rxNumber: string };
type Lab = { code: string; name: string; value: number; unit: string; range: string; date: string };
type Gene = { gene: string; diplotype: string | null; phenotype: string | null; source: string };
type Finding = { id: string; kind: "review" | "missing_genetic" | "missing_lab" | "no_rule"; medicationId: string; title: string; detail: string; evidenceIds: string[] };
type Evidence = { id: string; source: string; title: string; url: string };
type Charge = { id: string; date: string; rxNumber: string; description: string; amountUsd: number; status: string };
const RULE_GENES = ["CYP2C19", "SLCO1B1", "CYP2D6", "CYP2C9", "VKORC1"];
type Data = {
  patient: { id: string; name: string; age: number; summary: string };
  medications: Med[];
  labs: Lab[];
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

function FindingCard({ f, evidence, medName }: { f: Finding; evidence: Data["evidence"]; medName?: string }) {
  const [open, setOpen] = useState(false);
  const Icon = kindIcon[f.kind];
  const sources = f.evidenceIds.map((id) => evidence[id]).filter(Boolean);
  const panelId = `ev-${f.id}`;
  return (
    <article className={`gc-finding ${f.kind}`}>
      <div className="gc-finding-head">
        <span className="gc-finding-icon"><Icon size={18} /></span>
        <span className="gc-kind">{kindLabel[f.kind]}</span>
        {medName && <span className="gc-finding-med">{medName}</span>}
      </div>
      <h3>{f.title}</h3>
      <p>{f.detail}</p>
      {sources.length > 0 && (
        <div className="gc-evidence">
          <button type="button" className="gc-disclose" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
            <span>{open ? "Hide sources" : `Show ${sources.length} cited source${sources.length > 1 ? "s" : ""}`}</span>
            <IconChevron size={16} className={open ? "flip" : ""} />
          </button>
          {open && (
            <ul id={panelId}>
              {sources.map((e) => (
                <li key={e.id}>
                  <span className={`gc-source ${e.source.startsWith("CPIC") ? "cpic" : "fda"}`}>{e.source}</span>
                  <a href={e.url} target="_blank" rel="noreferrer">{e.title}<IconExternal size={14} /></a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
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

function StepRow({ s }: { s: Step }) {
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
          <span className="gc-step-kind">{kind ? stepKinds[kind].label : s.tool}</span>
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

/** The billing chore: a real Notte browser, driven by the agent, with the patient approving the submit. */
function DisputeAgent({ onDone, onAttention }: { onDone: () => void; onAttention: (needed: boolean) => void }) {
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
    <div className="gc-agent">
      {!live && (
        <div className="gc-agent-start">
          <button type="button" className="gc-btn primary block" onClick={start} disabled={busy}>
            {busy ? <span className="gc-spinner" /> : <IconPlay size={18} />}
            {busy ? "Starting the browser…" : run ? "Run the billing agent again" : "Have the agent check my pharmacy bill"}
          </button>
          <p className="gc-hint">The agent opens the simulated pharmacy site in a cloud browser. It pauses and asks you before it submits anything.</p>
        </div>
      )}

      {approval && (
        <section className="gc-auth" role="alertdialog" aria-labelledby="gc-auth-title" aria-describedby="gc-auth-reason">
          <div className="gc-auth-tag"><IconLock size={14} /> Your authorization is needed</div>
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
              <figcaption><span className="gc-live"><i />Live</span> Cloud browser, driven by the agent</figcaption>
              <iframe className="viewer" title="Live view of the agent's browser" src={run.viewerUrl} style={{ aspectRatio: "430 / 655" }} />
            </figure>
          )}

          {!live && run.summary && (
            <section className={`gc-result ${tone}`}>
              <div className="gc-result-head">
                <span className="gc-result-icon">{ok ? <IconCheck size={20} /> : <IconAlert size={20} />}</span>
                <div>
                  <span className="gc-kind">{ok ? "Agent run finished" : "Agent run did not complete"}</span>
                  <h3>{run.summary}</h3>
                </div>
              </div>
              {run.result?.reference && (
                <div className="gc-ref"><span>Dispute reference</span><strong>{run.result.reference}</strong></div>
              )}
              {run.result && (
                <dl className="gc-metrics">
                  {run.result.outcome && <div className="wide"><dt>Outcome</dt><dd>{run.result.outcome.replace(/_/g, " ")}</dd></div>}
                  {run.result.strategyVersion != null && <div><dt>Strategy</dt><dd>{run.result.strategyVersion}</dd></div>}
                  {run.result.toolCalls != null && <div><dt>Tool calls</dt><dd>{run.result.toolCalls}</dd></div>}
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
            <div className="gc-card-title"><h3>What the agent did</h3><span>{run.steps.length} step{run.steps.length === 1 ? "" : "s"}</span></div>
            <ol>
              {run.steps.map((s, i) => <StepRow key={i} s={s} />)}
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

function Tabs({ active, attention, className }: { active: string; attention: boolean; className: string }) {
  return (
    <nav className={className} aria-label="Sections">
      {TABS.map(({ id, label, Icon }) => (
        <a key={id} href={`#${id}`} className={active === id ? "on" : ""} aria-current={active === id ? "true" : undefined}>
          <span className="gc-tab-icon"><Icon size={22} />{id === "billing" && attention && <i className="gc-badge" aria-label="needs your attention" />}</span>
          <span>{label}</span>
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

export default function Home() {
  const [data, setData] = useState<Data>();
  const [busy, setBusy] = useState(false);
  const [vcf, setVcf] = useState<{ name: string; ok: boolean; note: string }>();
  const [active, setActive] = useState<string>("overview");
  const [attention, setAttention] = useState(false);
  const [showCharges, setShowCharges] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setData(await fetch("/api/genomecare").then((r) => r.json()));
    setBusy(false);
  }, []);
  async function onVcf(file: File | undefined) {
    if (!file) return;
    const head = await file.slice(0, 4096).text();
    const ok = head.startsWith("##fileformat=VCF");
    setVcf({ name: file.name, ok, note: ok ? "Looks like a VCF. It stays on this device until PharmCAT processing is wired in." : "This is not a VCF file (missing ##fileformat=VCF header)." });
  }

  const loaded = !!data;
  useEffect(() => {
    if (!loaded) return;
    const spy = () => {
      let cur: string = TABS[0].id;
      for (const t of TABS) {
        const el = document.getElementById(t.id);
        if (el && el.getBoundingClientRect().top <= 140) cur = t.id;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = TABS[TABS.length - 1].id;
      setActive(cur);
    };
    spy();
    window.addEventListener("scroll", spy, { passive: true });
    return () => window.removeEventListener("scroll", spy);
  }, [loaded]);

  if (!data)
    return (
      <div className="gc gc-welcome">
        <main>
          <div className="gc-welcome-copy">
            <div className="gc-brand"><Logo size={36} /><span>GenomeCare</span></div>
            <h1>Your medications, checked against your genome and records.</h1>
            <p className="gc-lead">An agent reads your records, checks each prescription against published guidelines, flags what your care team should review, and handles the follow-up paperwork you authorize.</p>
          </div>

          <div className="gc-start">
            <h2>Get started</h2>
            <p>Try the demo with a synthetic patient, or check that your own genome file is readable.</p>
            <button type="button" onClick={load} disabled={busy} className="gc-btn primary block">
              {busy && <span className="gc-spinner" />}{busy ? "Loading…" : "Load synthetic patient"}
            </button>
            <div className="gc-or"><span>or</span></div>
            <label className="gc-upload">
              <input type="file" accept=".vcf,.vcf.gz,.txt" onChange={(e) => onVcf(e.target.files?.[0])} />
              <span className="gc-upload-icon"><IconUpload size={20} /></span>
              <span><strong>Upload a genome file</strong><small>.vcf, checked on this device</small></span>
            </label>
            {vcf && (
              <p className={`gc-vcf ${vcf.ok ? "ok" : "bad"}`} role="status">
                {vcf.ok ? <IconCheck size={18} /> : <IconAlert size={18} />}
                <span><strong>{vcf.name}</strong> {vcf.note}</span>
              </p>
            )}
            <Disclaimer />
          </div>

          <ul className="gc-points">
            <li><span><IconDna size={18} /></span>Checks each prescription against published guidelines</li>
            <li><span><IconAlert size={18} /></span>Flags what your care team should review, with cited sources</li>
            <li><span><IconLock size={18} /></span>Handles follow-up paperwork only when you authorize it</li>
          </ul>
        </main>
      </div>
    );

  const concerns = data.findings.filter((f) => f.kind === "review");
  const gaps = data.findings.filter((f) => f.kind !== "review");
  const medName = (id: string) => data.medications.find((m) => m.id === id)?.name;
  const dup = data.billing.duplicates[0];
  const disputed = dup && data.billing.disputes.find((d) => d.chargeId === dup.duplicate.id);
  const initials = data.patient.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const dupIds = new Set(data.billing.duplicates.map((d) => d.duplicate.id));

  return (
    <div className="gc gc-app">
      <header className="gc-top">
        <div className="gc-top-in">
          <a className="gc-brand" href="#overview"><Logo size={30} /><span>GenomeCare</span></a>
          <Tabs className="gc-nav-top" active={active} attention={attention} />
          <span className="gc-tag syn">Synthetic patient</span>
        </div>
      </header>

      <main>
        <section id="overview" className="gc-hero">
          <div className="gc-hero-id">
            <span className="gc-avatar" aria-hidden="true">{initials}</span>
            <div>
              <h1>{data.patient.name}</h1>
              <p>Age {data.patient.age} · {data.patient.id}</p>
            </div>
          </div>
          <p className="gc-hero-summary">{data.patient.summary}</p>
          <div className="gc-stats">
            <a href="#medications"><b>{data.medications.length}</b><span>Medications</span></a>
            <a href="#review" className={concerns.length ? "warn" : ""}><b>{concerns.length}</b><span>For review</span></a>
            <a href="#missing"><b>{gaps.length}</b><span>Info gaps</span></a>
            <a href="#billing" className={dup ? "warn" : ""}><b>{data.billing.duplicates.length}</b><span>Billing issue{data.billing.duplicates.length === 1 ? "" : "s"}</span></a>
          </div>
        </section>

        <div className="gc-grid">
          <div className="gc-col">
            <section id="review" className="gc-section">
              <div className="gc-section-head">
                <h2>For your care team to review</h2>
                <span className="gc-count warn">{concerns.length}</span>
              </div>
              <p className="gc-section-sub">Bring these to your prescriber or pharmacist. They are flags from published guidance, not instructions to change anything.</p>
              <div className="gc-stack">
                {concerns.map((f) => <FindingCard key={f.id} f={f} evidence={data.evidence} medName={medName(f.medicationId)} />)}
                {!concerns.length && <div className="gc-card gc-empty">Nothing was flagged for review by our rule set.</div>}
              </div>
            </section>

            <section id="missing" className="gc-section">
              <div className="gc-section-head">
                <h2>Missing information</h2>
                <span className="gc-count">{gaps.length}</span>
              </div>
              <p className="gc-section-sub">Checks we could not run, and why.</p>
              <div className="gc-stack">
                {gaps.map((f) => <FindingCard key={f.id} f={f} evidence={data.evidence} medName={medName(f.medicationId)} />)}
                {!gaps.length && <div className="gc-card gc-empty">No gaps found.</div>}
              </div>
            </section>

            <section id="medications" className="gc-section">
              <div className="gc-section-head"><h2>Medications</h2><span className="gc-count">{data.medications.length}</span></div>
              <ul className="gc-card gc-meds">
                {data.medications.map((m) => {
                  const fs = data.findings.filter((f) => f.medicationId === m.id);
                  const st = fs.some((f) => f.kind === "review")
                    ? { c: "review", t: "For review" }
                    : fs.some((f) => f.kind === "missing_genetic" || f.kind === "missing_lab")
                      ? { c: "gap", t: "Missing info" }
                      : fs.some((f) => f.kind === "no_rule")
                        ? { c: "none", t: "Not checked" }
                        : { c: "clear", t: "No finding" };
                  return (
                    <li key={m.id}>
                      <span className={`gc-med-icon ${st.c}`}><IconPill size={20} /></span>
                      <div className="gc-med-body">
                        <div className="gc-med-name"><strong>{m.name}</strong> <span>{m.strength}</span></div>
                        <div className="gc-med-sub">{m.directions}</div>
                        <div className="gc-mono">{m.rxNumber}</div>
                      </div>
                      <span className={`gc-chip ${st.c}`}>{st.t}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="gc-foot">&ldquo;No finding&rdquo; means none of our fixed rules matched. It is not a statement about the medication.</p>
            </section>

            <section id="records" className="gc-section">
              <div className="gc-section-head"><h2>Genetic results</h2></div>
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

              <div className="gc-section-head sub"><h2>Lab results</h2></div>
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
              </div>
            </section>
          </div>

          <div className="gc-col side">
            <section id="billing" className="gc-section">
              <div className="gc-section-head">
                <h2>Pharmacy billing</h2>
                {dup && <span className="gc-count warn">{data.billing.duplicates.length}</span>}
              </div>
              {dup ? (
                <div className="gc-card gc-dup">
                  <div className="gc-dup-head">
                    <span className="gc-kind warn">Possible duplicate charge</span>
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
                  {showCharges && (
                    <ul id="gc-charges" className="gc-charges">
                      {data.billing.charges.map((c) => (
                        <li key={c.id} className={dupIds.has(c.id) ? "dupe" : ""}>
                          <span><span className="gc-mono">{c.id}</span>{c.description}</span>
                          <b>{usd(c.amountUsd)}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <div className="gc-card gc-empty">No billing issues found.</div>
              )}

              <DisputeAgent onDone={load} onAttention={setAttention} />

              <p className="gc-simlinks">
                Simulated sites:{" "}
                <a href="/sim/portal" target="_blank" rel="noreferrer">patient portal<IconExternal size={14} /></a>
                <a href="/sim/pharmacy" target="_blank" rel="noreferrer">pharmacy billing<IconExternal size={14} /></a>
              </p>
            </section>

            <section id="status" className="gc-section">
              <div className="gc-section-head"><h2>What is live</h2></div>
              <p className="gc-section-sub">An honest list of what this demo really runs today.</p>
              <ul className="gc-card gc-integrations">
                {data.integrations.map((i) => (
                  <li key={i.id}>
                    <span className={`gc-state-dot ${i.state}`} aria-hidden="true" />
                    <div><strong>{i.name}</strong>{i.note && <p>{i.note}</p>}</div>
                    <span className={`gc-chip ${i.state}`}>{i.state === "live" ? "Live" : "Pending"}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>

        <footer className="gc-footer"><Disclaimer full /></footer>
      </main>

      <Tabs className="gc-tabs" active={active} attention={attention} />
    </div>
  );
}
