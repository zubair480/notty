"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CareRoomLazy, type CareRoomMed, type CareRoomProps, type CareRoomTarget } from "./CareRoom";
import { crFontVars } from "./fonts";
import "./carepage.css";

type ApiMed = { id: string; name: string; strength?: string };
type ApiFinding = { kind: string; medicationId?: string };
type ApiIntegration = { id: string; state: string };
type ApiData = { medications?: ApiMed[]; findings?: ApiFinding[]; integrations?: ApiIntegration[]; billing?: { disputes?: { reference?: string }[] } };

const STATION_COPY: Record<Exclude<CareRoomTarget["kind"], "medication">, { k: string; h: string; p: string }> = {
  genome: { k: "GENOME · PHARMCAT", h: "Your genome", p: "PharmCAT reads the genotype and reports the gene results the medication rules use. Highlighted rungs mark genes with a finding." },
  microvm: { k: "SMOL MICROVM", h: "Isolated sandbox", p: "PharmCAT runs inside a smol machines microVM, separate from everything else in the room." },
  browser: { k: "NOTTE · BROWSER AGENT", h: "Browser agent", p: "A Notte browser signs in to the portals, reads your records and files the billing dispute, only after you authorize it." },
  portal: { k: "PATIENT PORTAL", h: "Patient portal", p: "A simulated portal holding the medication list and lab results the checks are run against." },
  pharmacy: { k: "PHARMACY BILLING", h: "Pharmacy billing", p: "A simulated statement with the same charge on it twice. The receipt shows the dispute reference once one is filed." },
  phone: { k: "YOU · AUTHORIZATION", h: "You", p: "Nothing is filed or sent without your approval. Requests arrive on your phone and wait for you." },
};
const STATUS_COPY: Record<CareRoomMed["status"], { label: string; p: string }> = {
  review: { label: "NEEDS PROFESSIONAL REVIEW", p: "A rule matched this prescription. Bring it to your prescriber or pharmacist; the full finding and its citation are in the medication check." },
  missing: { label: "COULD NOT BE CHECKED", p: "Information needed to check this prescription is missing, so no result is shown for it." },
  none: { label: "NO FINDING", p: "None of the rules that ran produced a finding for this prescription. That is not a clinical assessment." },
};

export default function CareRoomPage() {
  const [data, setData] = useState<ApiData | null>(null);
  const [sel, setSel] = useState<CareRoomTarget | null>(null);

  useEffect(() => {
    let off = false;
    const load = () => fetch("/api/genomecare", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!off && j) setData(j as ApiData); }).catch(() => {});
    load();
    const id = setInterval(load, 15000);
    return () => { off = true; clearInterval(id); };
  }, []);

  const medications = useMemo<CareRoomMed[] | undefined>(() => {
    if (!data?.medications?.length) return undefined;
    const f = data.findings ?? [];
    return data.medications.slice(0, 5).map((m) => {
      const mine = f.filter((x) => x.medicationId === m.id);
      const status: CareRoomMed["status"] = mine.some((x) => x.kind === "review") ? "review" : mine.some((x) => x.kind === "missing_genetic" || x.kind === "missing_lab") ? "missing" : "none";
      return { id: m.id, name: m.name, strength: m.strength ?? "", status };
    });
  }, [data]);

  const state = useCallback((id: string) => data?.integrations?.find((i) => i.id === id)?.state === "live", [data]);
  const live = useMemo<CareRoomProps["live"]>(() => ({
    pharmcat: state("pharmcat"), notte: state("notte"), portal: state("portal-notte") || state("portals"), pharmacy: state("notte"), traceroot: state("traceroot"), phone: state("photon") || !!data,
  }), [state, data]);
  const disputeReference = useMemo(() => { const d = data?.billing?.disputes; return d?.length ? d[d.length - 1]?.reference ?? null : null; }, [data]);

  const reviewN = medications?.filter((m) => m.status === "review").length ?? 0;
  const med = sel?.kind === "medication" ? medications?.find((m) => m.id === sel.id) : undefined;
  const card = sel && sel.kind !== "medication" ? STATION_COPY[sel.kind] : null;
  const clear = useCallback(() => setSel(null), []);

  return (
    <div className={`crpage ${crFontVars}`}>
      <div className="host">
        <CareRoomLazy medications={medications} live={live} disputeReference={disputeReference} onSelect={setSel} onDeselect={clear} />
      </div>
      <div className="scrim top" />
      <div className="scrim hero" />
      <header>
        <Link href="/" className="brand" aria-label="GenomeCare home">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M7 3c0 6 10 6 10 12s-10 3-10 6" /><path d="M17 3c0 6-10 6-10 12s10 3 10 6" stroke="#0f766e" /><path d="M9 7h6M9 17h6" /></svg>
          <span>GENOME<em>CARE</em></span>
        </Link>
        <span className="crumb">Care room</span>
        <div className="lamps">
          <span><i className={state("pharmcat") ? "live" : ""} />MICROVM {state("pharmcat") ? "live" : "pending"}</span>
          <span><i className={state("notte") ? "live" : ""} />BROWSER {state("notte") ? "live" : "pending"}</span>
          <span><i className={state("traceroot") ? "live" : ""} />TRACES {state("traceroot") ? "live" : "pending"}</span>
        </div>
        <Link href="/" className="applink">Medication check →</Link>
      </header>

      <div className="intro">
        <div className="k">CARE ROOM · 5 PRESCRIPTIONS · {reviewN > 0 ? <b>{reviewN} FOR REVIEW</b> : `${reviewN} FOR REVIEW`}</div>
        <h1>Pick a prescription.</h1>
        <p>Every bottle is one of your prescriptions, checked against your genome and records. Click one, or follow the teal lines to see how the room works.</p>
        <Link href="/" className="btn">Open my medication check →</Link>
      </div>

      <aside className={`card${med || card ? " on" : ""}`} aria-live="polite">
        {med ? (
          <>
            <div className="k">PRESCRIPTION</div>
            <h2>{med.name}</h2>
            <div className={`st ${med.status}`}>{med.strength ? `${med.strength} · ` : ""}{STATUS_COPY[med.status].label}</div>
            <p>{STATUS_COPY[med.status].p}</p>
            <Link href="/" className="btn">Open my medication check →</Link>
          </>
        ) : card ? (
          <>
            <div className="k">{card.k}</div>
            <h2>{card.h}</h2>
            <p>{card.p}</p>
            <button type="button" onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))}>Back to the room</button>
          </>
        ) : null}
      </aside>

      <div className="hint"><span><kbd>drag</kbd>orbit</span><span><kbd>click</kbd>inspect</span><span><kbd>Esc</kbd>back</span></div>
      <div className="foot">Synthetic data and simulated payments.</div>
    </div>
  );
}
