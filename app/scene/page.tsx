"use client";
import { useEffect, useMemo, useState } from "react";
import { Chakra_Petch, IBM_Plex_Sans, JetBrains_Mono } from "next/font/google";
import { CareRoomLazy, type CareRoomMed, type CareRoomTarget } from "../components/scene3d";
import "./scene.css";

const display = Chakra_Petch({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--f-display" });
const body = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--f-body" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "600"], variable: "--f-mono" });

type Api = {
  medications: { id: string; name: string; strength: string }[];
  findings: { kind: string; medicationId: string; title: string }[];
  integrations: { id: string; state: "live" | "pending" }[];
  billing: { disputes: { id: string }[] };
};

const about: Record<string, { title: string; text: string }> = {
  genome: { title: "Your genome", text: "PharmCAT reads the genome file and calls each pharmacogene." },
  microvm: { title: "smol microVM", text: "An isolated sandbox with no guest network. PharmCAT and the evaluations run here." },
  portal: { title: "Patient portal", text: "The browser agent signs in and retrieves your medications and lab results." },
  pharmacy: { title: "Pharmacy billing", text: "The browser agent reads the statement and, with your approval, files a dispute." },
  phone: { title: "You", text: "Nothing is sent or filed until you authorize it." },
};

export default function ScenePage() {
  const [data, setData] = useState<Api>();
  const [picked, setPicked] = useState<CareRoomTarget>();
  useEffect(() => void fetch("/api/genomecare").then((r) => (r.ok ? r.json() : undefined)).then(setData).catch(() => {}), []);

  const meds = useMemo<CareRoomMed[] | undefined>(
    () =>
      data?.medications.map((m) => {
        const f = data.findings.filter((x) => x.medicationId === m.id);
        return { id: m.id, name: m.name, strength: m.strength, status: f.some((x) => x.kind === "review") ? "review" : f.some((x) => x.kind.startsWith("missing")) ? "missing" : "none" };
      }),
    [data],
  );
  const on = (id: string) => data?.integrations.find((i) => i.id === id)?.state === "live";
  const live = useMemo(() => ({ pharmcat: on("pharmcat"), notte: on("notte"), portal: on("portal-notte"), pharmacy: on("notte"), traceroot: on("traceroot"), phone: Boolean(data) }), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const review = meds?.filter((m) => m.status === "review").length ?? 0;

  const info = picked?.kind === "medication"
    ? (() => {
        const m = meds?.find((x) => x.id === picked.id);
        const f = data?.findings.filter((x) => x.medicationId === picked.id) ?? [];
        return m && { title: `${m.name} ${m.strength}`, text: f.length ? f.map((x) => x.title).join(" · ") : "None of our fixed rules matched. That is not a statement about the medication." };
      })()
    : picked && about[picked.kind];

  return (
    <div className={`cr ${display.variable} ${body.variable} ${mono.variable}`}>
      <div className="cr-scene"><CareRoomLazy medications={meds} live={live} disputeReference={data?.billing.disputes[0]?.id ?? null} onSelect={setPicked} /></div>

      <header className="cr-top">
        <a href="/" className="cr-brand"><span className="cr-mark" />GENOME<b>CARE</b></a>
        <span className="cr-crumb">Care room</span>
        <div className="cr-status">
          {[["pharmcat", "MICROVM"], ["notte", "BROWSER"], ["traceroot", "TRACES"]].map(([id, label]) => (
            <span key={id} className={on(id) ? "on" : ""}><i />{label} {data ? (on(id) ? "live" : "pending") : "…"}</span>
          ))}
          <a href="/eval" className="cr-btn ghost">Evaluation →</a>
        </div>
      </header>

      {info && (
        <aside className="cr-info">
          <span className="cr-eyebrow">Selected</span>
          <h2>{info.title}</h2>
          <p>{info.text}</p>
        </aside>
      )}

      <section className="cr-hero">
        <span className="cr-eyebrow">Care room · {meds?.length ?? 5} prescriptions{meds ? ` · ${review} for review` : ""}</span>
        <h1>Pick a prescription.</h1>
        <p>Every bottle is one of your medications, checked against your genome and your records. The room shows what does the work: the sandbox, the browser agent, and you.</p>
        <a href="/" className="cr-btn">Open my medication check →</a>
        <small>Synthetic data and simulated payments. GenomeCare does not diagnose, prescribe, or tell you to change treatment.</small>
      </section>

      <div className="cr-hints"><kbd>drag</kbd> orbit <kbd>click</kbd> inspect <kbd>Esc</kbd> back</div>
    </div>
  );
}
