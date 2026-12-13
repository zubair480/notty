"use client";
// Home: set up once and see exactly what the agent knows about you. After this the patient uses their phone;
// the live console is for watching the agent work.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Inter, JetBrains_Mono } from "next/font/google";
import { GenomeOrbitLazy, orbitModel } from "./components/orbit3d";
import "./home.css";

const inter = Inter({ subsets: ["latin"], variable: "--hm-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--hm-mono" });

type Gene = { gene: string; diplotype: string | null; phenotype: string | null };
type Data = {
  patient: { id: string; name: string; age: number; summary: string };
  medications: { id: string; name: string; strength: string; directions: string }[];
  labs: { code: string; name: string; value: number; unit: string; range: string; date: string }[];
  genotype: Gene[];
  genotypeSource?: { kind: string; image?: string; seconds?: number; guestNetworkProbe?: string; vcf?: string; smolvmVersion?: string; endedAt?: string };
  recordsSource?: { kind: string; ms?: number; retrievedAt?: string; traceId?: string };
  findings: { id: string; kind: string; medicationId: string; title: string }[];
};
type Live = {
  phone: { live: boolean };
  messages: { direction: string; channel: string; at: string }[];
  run: { choreId: string; status: string } | null;
  history: { choreId: string; status: string; summary: string; startedAt: string }[];
};

const KEY_GENES = ["CYP2C19", "SLCO1B1", "CYP2C9", "VKORC1", "CYP2D6"];
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

function Status({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <span className={`hm-status${on ? " on" : ""}`}><i />{children}</span>;
}

export default function Home() {
  const [data, setData] = useState<Data>();
  const [live, setLive] = useState<Live>();
  const [busy, setBusy] = useState<"" | "portal" | "genome">("");
  const [error, setError] = useState("");
  const [vcf, setVcf] = useState("");
  const [allGenes, setAllGenes] = useState(false);
  const [stage, setStage] = useState<0 | 1 | 2>(0);

  const load = useCallback(() => {
    fetch("/api/genomecare").then((r) => r.json()).then(setData).catch(() => {});
    fetch("/api/live").then((r) => r.json()).then(setLive).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t1 = setTimeout(() => setStage(1), 600), t2 = setTimeout(() => setStage(2), 2000);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [load]);

  async function connectPortal() {
    setBusy("portal");
    setError("");
    const r = await fetch("/api/genomecare/records", { method: "POST" }).then((x) => x.json()).catch(() => ({ error: true }));
    if (r.error) setError("The browser agent could not read the portal. Try again.");
    setBusy("");
    load();
  }
  async function disconnectPortal() {
    await fetch("/api/genomecare/records", { method: "DELETE" });
    load();
  }
  async function processGenome() {
    setBusy("genome");
    await fetch("/api/genomecare/genome", { method: "POST" }).catch(() => {});
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const l = (await fetch("/api/live").then((r) => r.json()).catch(() => undefined)) as Live | undefined;
      if (l?.run?.choreId === "genomecare-genome" && l.run.status !== "running") break;
    }
    setBusy("");
    load();
  }
  async function onVcf(file?: File) {
    if (!file) return;
    const head = await file.slice(0, 4096).text();
    setVcf(head.startsWith("##fileformat=VCF") ? `${file.name} looks like a valid genome file. Processing your own file is not wired in yet, so this demo keeps using PharmCAT's public example genome.` : `${file.name} is not a genome (VCF) file.`);
  }

  const genomeDone = data?.genotypeSource?.kind === "pharmcat";
  const portalDone = data?.recordsSource?.kind === "notte";
  const phoneDone = Boolean(live?.phone.live);
  const orbit = useMemo(() => (data ? orbitModel(data.medications, data.genotype, data.findings) : undefined), [data]);
  const genes = useMemo(() => {
    const g = data?.genotype ?? [];
    const key = KEY_GENES.map((k) => g.find((x) => x.gene === k)).filter((x): x is Gene => Boolean(x));
    return allGenes ? [...key, ...g.filter((x) => !KEY_GENES.includes(x.gene))] : key;
  }, [data, allGenes]);
  const called = data?.genotype.filter((g) => g.diplotype).length ?? 0;
  const review = data?.findings.filter((f) => f.kind === "review").length ?? 0;
  const lastBill = live?.history.find((h) => h.choreId === "genomecare-dispute");
  const lastText = live?.messages.at(-1);
  const ready = genomeDone && portalDone && phoneDone;

  return (
    <div className={`hm ${inter.variable} ${mono.variable}`}>
      <header className="hm-top">
        <a className="hm-brand" href="/"><span className="hm-logo" aria-hidden="true" />GenomeCare</a>
        <nav><a href="/live">Live console</a><a href="/eval">Evaluation</a></nav>
      </header>

      <section className="hm-hero">
        <div className="hm-copy">
          <p className="hm-eyebrow">Set up once. Then just text.</p>
          <h1>A health assistant that checks your medications against your genes, and handles the follow-up.</h1>
          <p className="hm-lead">Add your genome and connect your records below. After that you talk to it from your phone. It tells you what your doctor should review and, with your say-so, messages your care team and fixes pharmacy bills.</p>
          <div className="hm-progress" aria-label="Setup progress">
            <Status on={Boolean(genomeDone)}>Genome</Status>
            <Status on={Boolean(portalDone)}>Records</Status>
            <Status on={phoneDone}>Phone</Status>
          </div>
          <div className="hm-cta">
            <a className={`hm-btn pri${ready ? "" : " dim"}`} href="/live">Open the live console</a>
            <span>{ready ? "You are set up. Text the assistant and watch it work." : "Finish the steps below first."}</span>
          </div>
        </div>
        <div className="hm-visual" aria-label="Your DNA, your medications, and where they meet">
          <div className="hm-stage"><GenomeOrbitLazy medications={orbit?.meds} genes={orbit?.genes} links={orbit?.links} stage={stage} /></div>
        </div>
      </section>

      <main className="hm-data">
        <div className="hm-data-head">
          <h2>What the assistant knows about you</h2>
          <p>{data ? `${data.patient.name}, ${data.patient.age}. ${data.patient.summary}` : "Loading…"} <span className="hm-tag">Synthetic patient</span></p>
        </div>

        <div className="hm-cards">
          {/* 1. Genome */}
          <article className="hm-card">
            <header><div><span className="hm-step">1</span><h3>Your genome</h3></div><Status on={Boolean(genomeDone)}>{genomeDone ? "Processed" : "Not processed"}</Status></header>
            {genomeDone ? (
              <>
                <p className="hm-sub">{called} of {data!.genotype.length} genes read by PharmCAT in {data!.genotypeSource!.seconds} seconds, inside a sandbox with no internet access{data!.genotypeSource!.endedAt ? `, ${when(data!.genotypeSource!.endedAt)}` : ""}.</p>
                <table className="hm-table">
                  <thead><tr><th>Gene</th><th>Your result</th><th>What it means</th></tr></thead>
                  <tbody>
                    {genes.map((g) => (
                      <tr key={g.gene} className={g.diplotype ? "" : "muted"}>
                        <th scope="row">{g.gene}</th>
                        <td className="mono">{g.diplotype ?? "Not readable"}</td>
                        <td>{g.phenotype ?? (g.diplotype ? "No phenotype assigned" : "Cannot be read from this file")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button className="hm-text" onClick={() => setAllGenes(!allGenes)}>{allGenes ? "Show key genes only" : `Show all ${data!.genotype.length} genes`}</button>
              </>
            ) : <p className="hm-sub">No genome has been processed yet.</p>}
            <div className="hm-actions">
              <button className="hm-btn" onClick={processGenome} disabled={busy !== ""}>{busy === "genome" ? "Running PharmCAT in the sandbox…" : genomeDone ? "Process again" : "Process genome"}</button>
              {genomeDone && <a className="hm-btn" href="/api/genomecare/genome/report" target="_blank" rel="noreferrer">Open PharmCAT's report</a>}
              <label className="hm-btn">Use my own file<input type="file" accept=".vcf,.vcf.gz,.txt" onChange={(e) => onVcf(e.target.files?.[0])} /></label>
            </div>
            {vcf && <p className="hm-note">{vcf}</p>}
            <footer>Source file: PharmCAT's public example genome ({data?.genotypeSource?.vcf ?? "pharmcat.example2.vcf"}). Results are kept in a file on this computer, not uploaded.</footer>
          </article>

          {/* 2. Patient portal */}
          <article className="hm-card">
            <header><div><span className="hm-step">2</span><h3>Harborview Health</h3></div><Status on={Boolean(portalDone)}>{portalDone ? "Connected" : "Not connected"}</Status></header>
            <p className="hm-sub">Patient portal. {portalDone ? `The browser agent signed in and read your records ${when(data!.recordsSource!.retrievedAt)}, in ${((data!.recordsSource!.ms ?? 0) / 1000).toFixed(1)} seconds.` : "The browser agent signs in and reads your medications and lab results."}</p>
            {portalDone && (
              <>
                <h4>Medications ({data!.medications.length})</h4>
                <ul className="hm-list">{data!.medications.map((m) => <li key={m.id}><b>{m.name}</b><span>{m.strength} · {m.directions}</span></li>)}</ul>
                <h4>Lab results ({data!.labs.length})</h4>
                <ul className="hm-list">{data!.labs.map((l) => <li key={l.code}><b>{l.name}</b><span>{l.value} {l.unit} · {l.date}</span></li>)}</ul>
              </>
            )}
            <div className="hm-actions">
              <button className="hm-btn" onClick={connectPortal} disabled={busy !== ""}>{busy === "portal" ? "Signing in to the portal…" : portalDone ? "Read again" : "Connect"}</button>
              {portalDone && <button className="hm-btn" onClick={disconnectPortal} disabled={busy !== ""}>Disconnect</button>}
              <a className="hm-btn" href="/sim/portal" target="_blank" rel="noreferrer">Open the portal</a>
            </div>
            {error && <p className="hm-note bad">{error}</p>}
            <footer>A simulated portal for this demo. What the agent reads is kept in a file on this computer.</footer>
          </article>

          {/* 3. Pharmacy */}
          <article className="hm-card">
            <header><div><span className="hm-step">3</span><h3>Tidewater Pharmacy</h3></div><Status on>On request</Status></header>
            <p className="hm-sub">Pharmacy billing. The agent signs in only when you ask it to check your bill, and asks you before filing anything.</p>
            {lastBill ? <p className="hm-last"><b>Last check, {when(lastBill.startedAt)}</b>{lastBill.summary}</p> : <p className="hm-last"><b>Not checked yet</b>Text “check my bill” to have the agent go through your statement.</p>}
            <div className="hm-actions"><a className="hm-btn" href="/sim/pharmacy" target="_blank" rel="noreferrer">Open the pharmacy site</a></div>
            <footer>A simulated pharmacy for this demo. No real payment or dispute is made.</footer>
          </article>

          {/* 4. Phone */}
          <article className="hm-card">
            <header><div><span className="hm-step">4</span><h3>Your phone</h3></div><Status on={phoneDone}>{phoneDone ? "Connected" : "Not connected"}</Status></header>
            <p className="hm-sub">{phoneDone ? "Your iMessage conversation with the assistant is linked. This is how you use it from now on." : "Text the assistant once from your phone to link the conversation."}</p>
            <ul className="hm-say">
              <li>“Process my genome”</li><li>“Check my meds”</li><li>“Ask my doctor”</li><li>“Check my bill”</li>
            </ul>
            {lastText && <p className="hm-last"><b>Last message</b>{when(lastText.at)}, {lastText.direction === "in" ? "from you" : "from the assistant"}</p>}
            {genomeDone && portalDone && <p className="hm-last"><b>What it will tell you</b>{review} of your {data!.medications.length} medications are flagged for your doctor to review.</p>}
            <div className="hm-actions"><a className="hm-btn pri" href="/live">Open the live console</a></div>
            <footer>Messages travel through Photon (iMessage). Nothing is sent or filed without your yes.</footer>
          </article>
        </div>
      </main>

      <footer className="hm-foot">Synthetic patient and simulated sites and payments. GenomeCare does not diagnose, prescribe, or tell you to change treatment. Sandbox isolation is not the same as on-device privacy: records and messages pass through the browser and messaging providers.</footer>
    </div>
  );
}
