"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { IconActivity, IconBook, IconBox, IconBrowser, IconPhone, IconReceipt } from "./icons";

export type Integration = { id: string; name: string; state: "live" | "pending"; note: string };
export type MapRun = { status: string; traceId?: string; steps: { tool: string }[]; result?: { reference?: string } } | null;

type Props = {
  integrations?: Integration[];
  genotypeSource?: { kind: string; image?: string; seconds?: number; smolvmVersion?: string; guestNetworkProbe?: string };
  recordsSource?: { kind: string; ms?: number };
  findings?: { review: number; total: number };
  run?: MapRun;
  approvalPending?: boolean;
  disputeRef?: string;
};

type State = "live" | "pending";
type Side = "l" | "r" | "t" | "b";
type Rect = { x: number; y: number; w: number; h: number };
type EdgeDef = { id: string; a: string; b: string; both?: boolean; h: { sa: Side; ta?: number; sb: Side; tb?: number }; v: { gut?: "r"; lane?: number; ta?: number; tb?: number } };

/* Wide: row 1 phone, vm, notte; row 2 trace, rules, sites. Narrow: one column, the two skipping links run down a right-hand gutter. */
const EDGES: EdgeDef[] = [
  { id: "phone-vm", a: "phone", b: "vm", both: true, h: { sa: "r", sb: "l" }, v: {} },
  { id: "vm-notte", a: "vm", b: "notte", h: { sa: "r", sb: "l" }, v: {} },
  { id: "notte-sites", a: "notte", b: "sites", h: { sa: "b", sb: "t" }, v: {} },
  { id: "vm-rules", a: "vm", b: "rules", h: { sa: "b", ta: 0.6, sb: "t", tb: 0.6 }, v: { gut: "r", lane: 1, ta: 0.65, tb: 0.5 } },
  { id: "vm-trace", a: "vm", b: "trace", h: { sa: "b", ta: 0.3, sb: "t", tb: 0.5 }, v: { gut: "r", lane: 2, ta: 0.35, tb: 0.5 } },
];

const pt = (r: Rect, s: Side, t = 0.5): [number, number] =>
  s === "l" ? [r.x, r.y + r.h * t] : s === "r" ? [r.x + r.w, r.y + r.h * t] : s === "t" ? [r.x + r.w * t, r.y] : [r.x + r.w * t, r.y + r.h];

function route(e: EdgeDef, rects: Record<string, Rect>, vertical: boolean, W: number): string | null {
  const A = rects[e.a], B = rects[e.b];
  if (!A || !B) return null;
  const f = (n: number) => n.toFixed(1);
  if (vertical) {
    if (!e.v.gut) { const [x1, y1] = pt(A, "b"), [, y2] = pt(B, "t"); return `M${f(x1)},${f(y1)} V${f(y2)}`; }
    const [x1, y1] = pt(A, "r", e.v.ta), [x2, y2] = pt(B, "r", e.v.tb);
    const gx = W - 7 - ((e.v.lane ?? 1) - 1) * 11;
    return `M${f(x1)},${f(y1)} H${f(gx)} V${f(y2)} H${f(x2)}`;
  }
  const [x1, y1] = pt(A, e.h.sa, e.h.ta), [x2, y2] = pt(B, e.h.sb, e.h.tb);
  if (e.h.sa === "r" || e.h.sa === "l") return `M${f(x1)},${f(y1)} H${f(x2)}`;
  if (Math.abs(x1 - x2) < 2) return `M${f(x1)},${f(y1)} V${f(y2)}`;
  const ly = (y1 + y2) / 2;
  return `M${f(x1)},${f(y1)} V${f(ly)} H${f(x2)} V${f(y2)}`;
}

const short = (s: string) => s.replace(/^[a-z]+\./, "").replace(/[_.]/g, " ");

/** Where the work runs. Every LIVE / PENDING label is read from /api/genomecare (integrations, genotypeSource, recordsSource) or the agent run. */
export function SystemMap({ integrations, genotypeSource, recordsSource, findings, run, approvalPending, disputeRef }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; vertical: boolean; rects: Record<string, Rect> }>();

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      const vertical = el.clientWidth < 560;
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

  const integ = (id: string) => integrations?.find((i) => i.id === id);
  const st = (id: string): State => (integ(id)?.state === "live" ? "live" : "pending");
  const both = (a: State, b: State): State => (a === "live" && b === "live" ? "live" : "pending");

  const live = !!run && (run.status === "running" || run.status === "waiting_approval");
  const has = (p: string) => !!run?.steps.some((s) => s.tool.startsWith(`${p}.`));
  const lastBrowser = run ? [...run.steps].reverse().find((s) => s.tool.startsWith("browser.")) : undefined;
  const attn = !!approvalPending || run?.status === "waiting_approval";
  const ref = (run?.status === "succeeded" && run.result?.reference) || disputeRef;
  const pharmcat = genotypeSource?.kind === "pharmcat";

  const sVm = st("pharmcat"), sNotte = st("notte"), sSites = st("portals"), sRules = st("rules"), sTrace = st("traceroot");
  const edgeState: Record<string, State> = { "phone-vm": "live", "vm-notte": sNotte, "notte-sites": both(sNotte, sSites), "vm-rules": both(sVm, sRules), "vm-trace": sTrace };
  const active: Record<string, boolean> = { "phone-vm": live, "vm-notte": live && has("browser"), "notte-sites": live && has("browser"), "vm-trace": live && !!run?.traceId };
  const messages = [integ("photon") && `Photon messages ${st("photon")}`, integ("primitive") && `email ${st("primitive")}`].filter(Boolean).join(" · ");

  const Node = ({ id, s, extra = "", icon, label, title, text }: { id: string; s: State; extra?: string; icon: React.ReactNode; label: string; title: string; text: string }) => (
    <div data-node={id} className={`gc-node ${s} ${extra}`} style={{ gridArea: id }}>
      <header><span className="ic">{icon}</span><span className="lbl">{label}</span><span className={`gc-np ${s}`}><i />{s === "live" ? "Live" : "Pending"}</span></header>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );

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
            return (
              <g key={e.id} className={`gc-wire ${edgeState[e.id]}${active[e.id] ? " active" : ""}${e.id === "phone-vm" && attn ? " attn" : ""}`}>
                <path className="base" d={d} markerEnd="url(#gc-arr)" markerStart={e.both ? "url(#gc-arr)" : undefined} />
                <path className="flow" d={d} />
              </g>
            );
          })}
        </svg>
      )}
      <div className="gc-sm-grid">
        <Node id="phone" s="live" extra={`${attn ? "attn" : ""} ${live ? "active" : ""}`} icon={<IconPhone size={16} />} label="Your phone" title="GenomeCare app"
          text={attn ? "Waiting for your authorization" : `You authorize every submission${messages ? ` · ${messages}` : ""}`} />
        <Node id="vm" s={sVm} extra={live ? "active" : ""} icon={<IconBox size={16} />} label="smol microVM" title="Isolated sandbox"
          text={pharmcat ? `PharmCAT (${genotypeSource?.image}) · ${genotypeSource?.seconds} s · guest network ${genotypeSource?.guestNetworkProbe}` : integ("pharmcat")?.note ?? "Placeholder genome result"} />
        <Node id="notte" s={sNotte} extra={active["vm-notte"] ? "active" : ""} icon={<IconBrowser size={16} />} label="Notte cloud browser" title="Drives the real pages"
          text={live && lastBrowser ? `Now: ${short(lastBrowser.tool)}` : integ("notte")?.note ?? ""} />
        <Node id="trace" s={sTrace} extra={active["vm-trace"] ? "active" : ""} icon={<IconActivity size={16} />} label="traceroot" title="Every step is recorded"
          text={integ("traceroot")?.note ?? ""} />
        <Node id="rules" s={sRules} icon={<IconBook size={16} />} label="Rules + evidence" title="Fixed CPIC and FDA-label rules"
          text={findings ? `${findings.total} findings, ${findings.review} for your care team` : integ("rules")?.note ?? ""} />
        <Node id="sites" s={sSites} extra={active["notte-sites"] ? "active" : ""} icon={<IconReceipt size={16} />} label="Simulated sites" title="Patient portal and pharmacy"
          text={`Portal: ${recordsSource?.kind === "notte" ? "records read by the browser agent" : "not connected"} · Pharmacy: ${ref ? `dispute ${ref}` : "no dispute filed"}`} />
      </div>
    </div>
  );
}
