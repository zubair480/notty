"use client";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconActivity, IconArrow, IconBook, IconBox, IconBrowser, IconAlert, IconLoop, IconPhone, IconReceipt } from "./icons";

export type Integration = { id: string; name: string; state: "live" | "pending"; note: string };
export type MapRun = { status: string; traceId?: string; steps: { tool: string }[]; result?: { reference?: string } } | null;
export type EvalInfo = { runs?: number; experiments?: number; strategy?: string } | null;

type Props = {
  integrations?: Integration[];
  genotypeSource?: { kind: string; image?: string; seconds?: number; smolvmVersion?: string; guestNetworkProbe?: string };
  recordsSource?: { kind: string; ms?: number };
  findings?: { review: number; total: number };
  run?: MapRun;
  approvalPending?: boolean;
  disputeRef?: string;
  evalInfo?: EvalInfo;
  portalSlot?: ReactNode;
};

type State = "live" | "pending" | "unknown";
type Side = "l" | "r" | "t" | "b";
type Rect = { x: number; y: number; w: number; h: number };
type EdgeDef = {
  id: string; a: string; b: string; both?: boolean;
  h: { sa: Side; ta?: number; sb: Side; tb?: number; lane?: number };
  v: { gut?: "l" | "r"; lane?: number; ta?: number; tb?: number };
};

/* Wide layout: row 1 phone, vm, notte, sites; row 2 findings, rules, trace, loop. Narrow layout: one column, with the
   non-adjacent links routed down a gutter on either side. */
const EDGES: EdgeDef[] = [
  { id: "phone-vm", a: "phone", b: "vm", both: true, h: { sa: "r", sb: "l" }, v: {} },
  { id: "vm-notte", a: "vm", b: "notte", h: { sa: "r", sb: "l" }, v: {} },
  { id: "notte-sites", a: "notte", b: "sites", h: { sa: "r", sb: "l" }, v: {} },
  { id: "vm-rules", a: "vm", b: "rules", h: { sa: "b", ta: 0.3, sb: "t", tb: 0.3 }, v: { gut: "r", lane: 1, ta: 0.62, tb: 0.5 } },
  { id: "rules-findings", a: "rules", b: "findings", h: { sa: "l", sb: "r" }, v: {} },
  { id: "findings-phone", a: "findings", b: "phone", h: { sa: "t", sb: "b" }, v: { gut: "l", lane: 1, ta: 0.5, tb: 0.5 } },
  { id: "vm-trace", a: "vm", b: "trace", h: { sa: "b", ta: 0.62, sb: "t", tb: 0.5, lane: 0.66 }, v: { gut: "r", lane: 2, ta: 0.38, tb: 0.5 } },
  { id: "trace-loop", a: "trace", b: "loop", h: { sa: "r", sb: "l" }, v: {} },
  { id: "loop-vm", a: "loop", b: "vm", h: { sa: "t", ta: 0.5, sb: "b", tb: 0.82, lane: 0.6 }, v: { gut: "l", lane: 2, ta: 0.5, tb: 0.8 } },
];

const pt = (r: Rect, s: Side, t = 0.5): [number, number] =>
  s === "l" ? [r.x, r.y + r.h * t] : s === "r" ? [r.x + r.w, r.y + r.h * t] : s === "t" ? [r.x + r.w * t, r.y] : [r.x + r.w * t, r.y + r.h];

function route(e: EdgeDef, rects: Record<string, Rect>, vertical: boolean, W: number): string | null {
  const A = rects[e.a], B = rects[e.b];
  if (!A || !B) return null;
  const f = (n: number) => n.toFixed(1);
  if (vertical) {
    if (!e.v.gut) {
      const down = B.y > A.y;
      const [x1, y1] = pt(A, down ? "b" : "t"), [, y2] = pt(B, down ? "t" : "b");
      return `M${f(x1)},${f(y1)} V${f(y2)}`;
    }
    const side: Side = e.v.gut;
    const [x1, y1] = pt(A, side, e.v.ta), [x2, y2] = pt(B, side, e.v.tb);
    const off = 7 + ((e.v.lane ?? 1) - 1) * 11;
    const gx = side === "r" ? W - off : off;
    return `M${f(x1)},${f(y1)} H${f(gx)} V${f(y2)} H${f(x2)}`;
  }
  const [x1, y1] = pt(A, e.h.sa, e.h.ta), [x2, y2] = pt(B, e.h.sb, e.h.tb);
  if (e.h.sa === "l" || e.h.sa === "r") {
    if (Math.abs(y1 - y2) < 2) return `M${f(x1)},${f(y1)} H${f(x2)}`;
    const mx = (x1 + x2) / 2;
    return `M${f(x1)},${f(y1)} H${f(mx)} V${f(y2)} H${f(x2)}`;
  }
  if (Math.abs(x1 - x2) < 2) return `M${f(x1)},${f(y1)} V${f(y2)}`;
  // the gap between the two rows: leave the upper tile, travel along a lane, enter the lower one
  const top = Math.min(y1, y2), bottom = Math.max(y1, y2);
  const ly = top + (bottom - top) * (e.h.lane ?? 0.5);
  return `M${f(x1)},${f(y1)} V${f(ly)} H${f(x2)} V${f(y2)}`;
}

function Pill({ s }: { s: State }) {
  if (s === "unknown") return null;
  return <span className={`gc-np ${s}`}><i />{s === "live" ? "Live" : "Pending"}</span>;
}

function Chip({ label, s, text, title, extra }: { label: string; s: State; text?: string; title?: string; extra?: string }) {
  return (
    <span className={`gc-nchip ${s} ${extra ?? ""}`} title={title}>
      <span className="k"><i />{label}{s === "pending" && <em>Pending</em>}</span>
      {text && <span className="v">{text}</span>}
    </span>
  );
}

const LOOP = ["Observe", "Hypothesize", "Experiment", "Evaluate", "Keep or reject"];
const short = (s: string) => s.replace(/^[a-z]+\./, "").replace(/[_.]/g, " ");

/** The system at a glance. Every status here is read from /api/genomecare (integrations, genotypeSource, recordsSource) or the live run. */
export function SystemMap({ integrations, genotypeSource, recordsSource, findings, run, approvalPending, disputeRef, evalInfo, portalSlot }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; vertical: boolean; rects: Record<string, Rect> }>();

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      const vertical = el.clientWidth < 760;
      el.dataset.mode = vertical ? "v" : "h";
      const rects: Record<string, Rect> = {};
      el.querySelectorAll<HTMLElement>("[data-node]").forEach((n) => {
        rects[n.dataset.node!] = { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight };
      });
      setGeo((g) => {
        const next = { w: el.clientWidth, h: el.clientHeight, vertical, rects };
        return g && JSON.stringify(g) === JSON.stringify(next) ? g : next;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.querySelectorAll("[data-node]").forEach((n) => ro.observe(n));
    return () => ro.disconnect();
  }, []);

  const known = !!integrations;
  const integ = (id: string) => integrations?.find((i) => i.id === id);
  const st = (id: string): State => (known ? (integ(id)?.state === "live" ? "live" : "pending") : "unknown");
  const both = (a: State, b: State): State => (a === "unknown" || b === "unknown" ? "unknown" : a === "live" && b === "live" ? "live" : "pending");

  const live = !!run && (run.status === "running" || run.status === "waiting_approval");
  const has = (p: string) => !!run?.steps.some((s) => s.tool.startsWith(`${p}.`));
  const lastBrowser = run ? [...run.steps].reverse().find((s) => s.tool.startsWith("browser.")) : undefined;
  const attn = !!approvalPending || run?.status === "waiting_approval";
  const ref = (run?.status === "succeeded" && run.result?.reference) || disputeRef;
  const pharmcat = genotypeSource?.kind === "pharmcat";
  const notteRecords = recordsSource?.kind === "notte";

  const sPhone: State = known ? "live" : "unknown";
  const sVm = st("pharmcat"), sNotte = st("notte"), sSites = st("portals"), sRules = st("rules"), sTrace = st("traceroot");
  const edgeState: Record<string, State> = {
    "phone-vm": sPhone,
    "vm-notte": sNotte,
    "notte-sites": both(sNotte, sSites),
    "vm-rules": both(sVm, sRules),
    "rules-findings": sRules,
    "findings-phone": sRules,
    "vm-trace": sTrace,
    "trace-loop": sTrace,
    "loop-vm": "unknown",
  };
  const active: Record<string, boolean> = {
    "phone-vm": live,
    "vm-notte": live && has("browser"),
    "notte-sites": live && has("browser"),
    "vm-trace": live && !!run?.traceId,
  };
  const agentText = !run ? "idle" : run.status === "running" ? "running" : run.status === "waiting_approval" ? "waiting for you" : run.status === "succeeded" ? "last run completed" : "last run did not complete";

  const node = (id: string, s: State, extra = "") => ({ "data-node": id, className: `gc-node ${s} ${extra}` });

  return (
    <div className="gc-sm" ref={wrap}>
      {geo && (
        <svg className="gc-sm-wires" width={geo.w} height={geo.h} viewBox={`0 0 ${geo.w} ${geo.h}`} aria-hidden="true">
          <defs>
            <marker id="gc-arr" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M1,1 L7,4 L1,7" fill="none" stroke="context-stroke" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </marker>
          </defs>
          {EDGES.map((e) => {
            const d = route(e, geo.rects, geo.vertical, geo.w);
            if (!d) return null;
            const cls = `${edgeState[e.id]}${active[e.id] ? " active" : ""}${e.id === "phone-vm" && attn ? " attn" : ""}`;
            return (
              <g key={e.id} className={`gc-wire ${cls}`}>
                <path className="base" d={d} markerEnd="url(#gc-arr)" markerStart={e.both ? "url(#gc-arr)" : undefined} />
                <path className="flow" d={d} />
              </g>
            );
          })}
        </svg>
      )}

      <div className="gc-sm-grid">
        <div {...node("phone", sPhone, `${attn ? "attn" : ""} ${live ? "active" : ""}`)} style={{ gridArea: "phone" }}>
          <header><span className="ic"><IconPhone size={16} /></span><span className="lbl">Your phone</span><Pill s={sPhone} /></header>
          <strong>GenomeCare app</strong>
          <p>{attn ? "Waiting for your authorization" : live ? "Billing agent is working" : "You see findings and authorize every submission"}</p>
          <div className="chips">
            <Chip label="Photon" s={st("photon")} text="approval messages" title={integ("photon")?.note} />
            <Chip label="Primitive" s={st("primitive")} text="email" title={integ("primitive")?.note} />
          </div>
        </div>

        <div {...node("vm", sVm, live ? "active" : "")} style={{ gridArea: "vm" }}>
          <header><span className="ic"><IconBox size={16} /></span><span className="lbl">smol microVM</span><Pill s={sVm} /></header>
          <strong>Isolated sandbox</strong>
          <p>{pharmcat ? `smolvm ${genotypeSource?.smolvmVersion} · guest network ${genotypeSource?.guestNetworkProbe}` : known ? "Genome result is a placeholder" : "Runs PharmCAT and the agent"}</p>
          <div className="chips">
            <Chip label="PharmCAT" s={sVm} text={pharmcat ? `${genotypeSource?.image} · ${genotypeSource?.seconds} s` : "genome to gene calls"} title={integ("pharmcat")?.note} />
            <Chip label="Agent" s={known ? "live" : "unknown"} text={known ? agentText : "chores and evaluations"} extra={live ? "run" : ""} />
          </div>
        </div>

        <div {...node("notte", sNotte, active["vm-notte"] ? "active" : "")} style={{ gridArea: "notte" }}>
          <header><span className="ic"><IconBrowser size={16} /></span><span className="lbl">Notte cloud browser</span><Pill s={sNotte} /></header>
          <strong>Drives real pages</strong>
          <p>{live && lastBrowser ? `Now: ${short(lastBrowser.tool)}` : integ("notte")?.note ?? "Signs in, reads, fills forms"}</p>
        </div>

        <div {...node("sites", sSites, active["notte-sites"] ? "active" : "")} style={{ gridArea: "sites" }}>
          <header><span className="ic"><IconReceipt size={16} /></span><span className="lbl">Simulated sites</span><Pill s={sSites} /></header>
          <strong>Portal and pharmacy</strong>
          <div className="chips">
            <Chip label="Patient portal" s={st("portal-notte")} text={!known ? "medications and labs" : notteRecords ? `records read by the browser agent${recordsSource?.ms != null ? ` · ${(recordsSource.ms / 1000).toFixed(1)} s` : ""}` : "not connected · record shown directly"} title={integ("portal-notte")?.note} />
            <Chip label="Pharmacy billing" s={sSites} text={ref ? `dispute ${ref}` : "statement and disputes"} title={integ("portals")?.note} extra={ref ? "ref" : ""} />
          </div>
          {portalSlot}
        </div>

        <div {...node("findings", sRules)} style={{ gridArea: "findings" }}>
          <header><span className="ic"><IconAlert size={16} /></span><span className="lbl">Findings for review</span><Pill s={sRules} /></header>
          <strong>{findings ? `${findings.review} for your care team` : "For your care team"}</strong>
          <p>{findings ? `${findings.total} findings in total, each with its reason` : "Flags with cited sources, back to your phone"}</p>
        </div>

        <div {...node("rules", sRules)} style={{ gridArea: "rules" }}>
          <header><span className="ic"><IconBook size={16} /></span><span className="lbl">Rules + evidence</span><Pill s={sRules} /></header>
          <strong>Fixed CPIC and FDA-label rules</strong>
          <p>{integ("rules")?.note ?? "Not an AI model"}</p>
        </div>

        <div {...node("trace", sTrace, active["vm-trace"] ? "active" : "")} style={{ gridArea: "trace" }}>
          <header><span className="ic"><IconActivity size={16} /></span><span className="lbl">traceroot</span><Pill s={sTrace} /></header>
          <strong>Every step is a span</strong>
          <p>{live && run?.traceId ? `trace ${run.traceId.slice(0, 12)}…` : integ("traceroot")?.note ?? "Feeds the improvement loop"}</p>
        </div>

        <a {...node("loop", "unknown", "link")} style={{ gridArea: "loop" }} href="/eval">
          <header><span className="ic"><IconLoop size={16} /></span><span className="lbl">Improvement loop</span><span className="go"><IconArrow size={14} /></span></header>
          <ol className="loop">{LOOP.map((s) => <li key={s}>{s}</li>)}</ol>
          <p>
            {evalInfo && (evalInfo.runs != null || evalInfo.experiments != null)
              ? [evalInfo.runs != null && `${evalInfo.runs} benchmark run${evalInfo.runs === 1 ? "" : "s"}`, evalInfo.experiments != null && `${evalInfo.experiments} experiment${evalInfo.experiments === 1 ? "" : "s"}`].filter(Boolean).join(" · ")
              : "Open evaluation"}
          </p>
          <div className="chips"><Chip label="Strategy" s="unknown" text={evalInfo?.strategy ? `${evalInfo.strategy} · back to the agent` : "back to the agent"} /></div>
        </a>
      </div>
    </div>
  );
}
