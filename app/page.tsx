"use client";
// Setup, done once. After this the patient uses their phone; the live console is for watching the agent work.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Inter, JetBrains_Mono } from "next/font/google";
import { GenomeOrbitLazy, orbitModel } from "./components/orbit3d";
import "./home.css";

const inter = Inter({ subsets: ["latin"], variable: "--hm-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--hm-mono" });

type Data = {
  patient: { name: string; age: number; summary: string };
  medications: { id: string; name: string }[];
  labs: unknown[];
  genotype: { gene: string; diplotype: string | null; phenotype: string | null }[];
  genotypeSource?: { kind: string; image?: string; seconds?: number; guestNetworkProbe?: string; vcf?: string };
  recordsSource?: { kind: string; ms?: number; retrievedAt?: string };
  findings: { id: string; kind: string; medicationId: string; title: string }[];
};
type Live = { phone: { live: boolean }; messages: { direction: string; channel: string }[] };

function Check({ done }: { done: boolean }) {
  return (
    <span className={`hm-check${done ? " done" : ""}`} aria-hidden="true">
      {done && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.2 4.2L19 7" /></svg>}
    </span>
  );
}

export default function Setup() {
  const [data, setData] = useState<Data>();
  const [live, setLive] = useState<Live>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [vcf, setVcf] = useState("");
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

  async function connect() {
    setConnecting(true);
    setError("");
    const r = await fetch("/api/genomecare/records", { method: "POST" }).then((x) => x.json()).catch(() => ({ error: "Could not reach the app." }));
    if (r.error) setError("The browser agent could not read the portal. Try again.");
    setConnecting(false);
    load();
  }
  const [genomeBusy, setGenomeBusy] = useState(false);
  async function processGenome() {
    setGenomeBusy(true);
    await fetch("/api/genomecare/genome", { method: "POST" }).catch(() => {});
    // The run takes about 25 seconds; watch for it to finish, then show the fresh result.
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const l = await fetch("/api/live").then((r) => r.json()).catch(() => undefined);
      if (l?.run?.choreId === "genomecare-genome" && l.run.status !== "running") break;
    }
    setGenomeBusy(false);
    load();
  }
  async function onVcf(file?: File) {
    if (!file) return;
    const head = await file.slice(0, 4096).text();
    setVcf(head.startsWith("##fileformat=VCF") ? `${file.name} looks like a valid VCF. Processing your own file is not wired in yet, so this demo keeps using PharmCAT's public example genome.` : `${file.name} is not a VCF file.`);
  }

  const orbit = useMemo(() => (data ? orbitModel(data.medications, data.genotype, data.findings) : undefined), [data]);
  const genomeDone = data?.genotypeSource?.kind === "pharmcat";
  const recordsDone = data?.recordsSource?.kind === "notte";
  const phoneDone = Boolean(live?.phone.live);
  const called = data?.genotype.filter((g) => g.diplotype).length ?? 0;
  const ready = genomeDone && recordsDone;

  return (
    <div className={`hm ${inter.variable} ${mono.variable}`}>
      <header className="hm-top">
        <a className="hm-brand" href="/"><span className="hm-logo" aria-hidden="true" />GenomeCare</a>
        <nav><a href="/live">Live console</a><a href="/eval">Evaluation</a></nav>
      </header>

      <main className="hm-main">
        <section className="hm-copy">
          <p className="hm-eyebrow">Set up once. Then just text.</p>
          <h1>A health assistant that checks your medications against your genes, and handles the follow-up.</h1>
          <p className="hm-lead">Connect your genome and your records here. After that you talk to it from your phone: it tells you what your doctor should review, and with your say-so it messages your care team and fixes pharmacy bills.</p>

          <ol className="hm-steps">
            <li>
              <Check done={Boolean(genomeDone)} />
              <div>
                <h2>Your genome</h2>
                <p>{genomeDone ? `Read by PharmCAT inside an isolated sandbox in ${data!.genotypeSource!.seconds} seconds, with no network access. ${called} of ${data!.genotype.length} genes called.` : "Not processed yet."}</p>
                <button className="hm-btn" onClick={processGenome} disabled={genomeBusy}>{genomeBusy ? "Running PharmCAT in the sandbox…" : "Process it again now"}</button>
                <br />
                <label className="hm-link">Use my own file (.vcf)<input type="file" accept=".vcf,.vcf.gz,.txt" onChange={(e) => onVcf(e.target.files?.[0])} /></label>
                {vcf && <p className="hm-note">{vcf}</p>}
              </div>
            </li>
            <li>
              <Check done={Boolean(recordsDone)} />
              <div>
                <h2>Your records</h2>
                <p>{recordsDone ? `The browser agent signed in to your patient portal and read ${data!.medications.length} medications and ${data!.labs.length} lab results.` : "The browser agent signs in to your patient portal and reads your medications and lab results."}</p>
                <button className="hm-btn" onClick={connect} disabled={connecting}>{connecting ? "Signing in to the portal…" : recordsDone ? "Read again" : "Connect patient portal"}</button>
                {error && <p className="hm-note bad">{error}</p>}
              </div>
            </li>
            <li>
              <Check done={phoneDone} />
              <div>
                <h2>Your phone</h2>
                <p>{phoneDone ? "Your iMessage conversation with the assistant is connected. Text it “check my meds”, “ask my doctor” or “check my bill”." : "Text the assistant once from your phone to connect the conversation."}</p>
              </div>
            </li>
          </ol>

          <div className="hm-cta">
            <a className={`hm-btn pri${ready ? "" : " dim"}`} href="/live">Open the live console</a>
            <span>{ready ? "You are set up. Watch the agent work as you text it." : "Finish the steps above, or open the console anyway."}</span>
          </div>
        </section>

        <section className="hm-visual" aria-label="Your DNA, your medications, and where they meet">
          <div className="hm-stage"><GenomeOrbitLazy medications={orbit?.meds} genes={orbit?.genes} links={orbit?.links} stage={stage} /></div>
          <ul className="hm-legend">
            <li><i className="dna" />Your DNA</li>
            <li><i className="pill" />Your medications</li>
            <li><i className="amber" />For your doctor to review</li>
            <li><i className="grey" />Could not be checked</li>
          </ul>
        </section>
      </main>

      <footer className="hm-foot">Synthetic patient and simulated sites and payments. GenomeCare does not diagnose, prescribe, or tell you to change treatment. Sandbox isolation in the cloud is not the same as on-device privacy.</footer>
    </div>
  );
}
