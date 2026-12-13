"use client";
// What the genome run looks like while it happens. PharmCAT is a command-line tool with no screen of its own,
// so this draws its real stages as they are reported, then the real gene calls, then PharmCAT's own report.
import { useEffect, useState } from "react";

type Step = { tool: string; output: unknown };
type Gene = { gene: string; diplotype: string | null; phenotype: string | null };
export type GenomeRun = { status: string; steps: Step[]; summary?: string; result?: { log?: string[]; genes?: Gene[]; hasReport?: boolean } };

const STAGES = [
  { key: "start_microvm", label: "Sandbox", hint: "Fresh microVM, no internet" },
  { key: "image_ready", label: "PharmCAT", hint: "Official image loaded" },
  { key: "read_genome", label: "Genome file", hint: "Variants read" },
  { key: "match_alleles", label: "Alleles", hint: "Variants matched to named alleles" },
  { key: "call_phenotypes", label: "Function", hint: "Each gene's function worked out" },
  { key: "write_report", label: "Report", hint: "Drug guidance written" },
  { key: "network_probe", label: "Isolation", hint: "Internet access checked" },
];
const FOCUS = ["CYP2C19", "SLCO1B1", "CYP2C9", "VKORC1", "CYP2D6", "CYP2B6"];

export default function GenomeView({ run }: { run: GenomeRun }) {
  const [tab, setTab] = useState<"results" | "report" | "log">("results");
  const [shown, setShown] = useState(0);
  const running = run.status === "running";
  const done = new Set(run.steps.map((s) => s.tool.split(".")[1]));
  const active = running ? STAGES.find((s) => !done.has(s.key))?.key : undefined;
  const genes = [...(run.result?.genes ?? [])].sort((a, b) => (FOCUS.indexOf(a.gene) + 99) % 99 - (FOCUS.indexOf(b.gene) + 99) % 99 || a.gene.localeCompare(b.gene));
  const detail = (key: string) => String(run.steps.find((s) => s.tool.endsWith(`.${key}`))?.output ?? "");

  // Reveal the real gene calls one at a time once the run has finished.
  useEffect(() => {
    if (running) return setShown(0);
    if (shown >= genes.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), 70);
    return () => clearTimeout(t);
  }, [running, shown, genes.length]);
  useEffect(() => { if (running) setTab("results"); }, [running]);

  return (
    <div className="gv">
      <ol className="gv-rail" aria-label="Stages of the genome run">
        {STAGES.map((s, i) => {
          const state = done.has(s.key) ? "done" : active === s.key ? "active" : "todo";
          return (
            <li key={s.key} className={state}>
              <span className="gv-dot">{state === "done" ? "✓" : i + 1}</span>
              <b>{s.label}</b>
              <small>{state === "done" ? detail(s.key) || s.hint : s.hint}</small>
            </li>
          );
        })}
      </ol>

      <div className="gv-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "results"} onClick={() => setTab("results")}>Gene results</button>
        <button role="tab" aria-selected={tab === "report"} onClick={() => setTab("report")} disabled={!run.result?.hasReport}>PharmCAT report</button>
        <button role="tab" aria-selected={tab === "log"} onClick={() => setTab("log")}>Raw output</button>
      </div>

      <div className="gv-body">
        {tab === "results" && (running ? (
          <div className="gv-wait">
            <div className="gv-helix" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ animationDelay: `${i * 0.09}s` }} />)}</div>
            <p>{STAGES.find((s) => s.key === active)?.hint ?? "Finishing up"}…</p>
          </div>
        ) : genes.length ? (
          <ul className="gv-genes">
            {genes.slice(0, shown).map((g) => (
              <li key={g.gene} className={!g.diplotype ? "none" : FOCUS.includes(g.gene) ? "focus" : ""}>
                <b>{g.gene}</b>
                <span>{g.diplotype ?? "Not readable"}</span>
                <small>{g.phenotype ?? (g.diplotype ? "No phenotype assigned" : "Cannot be called from this file")}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="gv-empty">{run.summary ?? "No gene results."}</p>
        ))}
        {tab === "report" && <iframe className="gv-report" src="/api/genomecare/genome/report" title="The report PharmCAT produced for this genome" sandbox="" />}
        {tab === "log" && <pre className="lv-term">{(run.result?.log ?? []).join("\n") || "No output yet."}</pre>}
      </div>
    </div>
  );
}
