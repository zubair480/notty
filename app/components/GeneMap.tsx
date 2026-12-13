"use client";
import type { CSSProperties } from "react";
import { IconDna, IconPill } from "./icons";

type Med = { id: string; name: string };
type Gene = { gene: string; diplotype: string | null; phenotype: string | null };
type Finding = { id: string; kind: "review" | "missing_genetic" | "missing_lab" | "no_rule"; medicationId: string; title: string };

const ROW = 60, NODE = 48, GENE_GAP = 62;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, word: string) => new RegExp(`(^|[^A-Z0-9])${esc(word.toUpperCase())}([^A-Z0-9]|$)`).test(text);

/**
 * Medication x gene map. Every line is derived from the findings array: finding.medicationId plus a gene (or a second
 * medication) named in the finding's title or id. A medication without a line simply has no such finding.
 */
export function GeneMap({ medications, genotype, findings, knownGenes, statusOf, onPick }: {
  medications: Med[]; genotype: Gene[]; findings: Finding[]; knownGenes: string[];
  statusOf: (medId: string) => { c: string; t: string };
  onPick: (elementId: string) => void;
}) {
  const dict = [...new Set([...knownGenes, ...genotype.map((g) => g.gene)])];
  const medIdx = new Map(medications.map((m, i) => [m.id, i]));
  const yMed = (i: number) => i * ROW + NODE / 2;

  const geneEdges: { f: Finding; med: number; gene: string }[] = [];
  const medEdges: { f: Finding; a: number; b: number }[] = [];
  for (const f of findings) {
    const from = medIdx.get(f.medicationId);
    if (from == null) continue;
    const text = `${f.title} ${f.id}`.toUpperCase();
    for (const g of dict) if (mentions(text, g)) geneEdges.push({ f, med: from, gene: g });
    for (const m of medications) {
      if (m.id === f.medicationId) continue;
      if (mentions(text, m.id) || mentions(text, m.name.split(/\s+/)[0])) medEdges.push({ f, a: from, b: medIdx.get(m.id)! });
    }
  }

  // place each gene level with the medications it links to, then push apart so they never overlap
  const genes = [...new Set(geneEdges.map((e) => e.gene))]
    .map((g) => { const ys = geneEdges.filter((e) => e.gene === g).map((e) => yMed(e.med)); return { gene: g, y: ys.reduce((a, b) => a + b, 0) / ys.length }; })
    .sort((a, b) => a.y - b.y);
  genes.forEach((g, i) => { if (i > 0 && g.y - genes[i - 1].y < GENE_GAP) g.y = genes[i - 1].y + GENE_GAP; });
  const H = Math.max(medications.length * ROW - (ROW - NODE), genes.length ? genes[genes.length - 1].y + NODE / 2 : 0);
  const yGene = (g: string) => genes.find((x) => x.gene === g)!.y;
  const firstFinding = (medId: string) => findings.find((f) => f.medicationId === medId);

  return (
    <div className="gc-gm">
      <div className="gc-gm-plot" style={{ height: H }}>
        <svg className="gc-gm-gutter" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {medEdges.map((e, i) => (
            <g key={i} className={`gc-gm-edge ${e.f.kind}`}>
              <path className="base" d={`M100,${yMed(e.a)} C0,${yMed(e.a)} 0,${yMed(e.b)} 100,${yMed(e.b)}`} />
              <path className="flow" d={`M100,${yMed(e.a)} C0,${yMed(e.a)} 0,${yMed(e.b)} 100,${yMed(e.b)}`} />
            </g>
          ))}
        </svg>
        <ul className="gc-gm-meds">
          {medications.map((m, i) => {
            const s = statusOf(m.id), f = firstFinding(m.id);
            return (
              <li key={m.id} style={{ "--d": i } as CSSProperties}>
                <button type="button" className={`gc-gm-node med ${s.c}`} onClick={() => onPick(f ? `f-${f.id}` : `med-${m.id}`)} title={`${m.name}: ${s.t}`}>
                  <span className="cap"><IconPill size={16} /></span>
                  <span className="t"><b>{m.name}</b><small>{s.t}</small></span>
                </button>
              </li>
            );
          })}
        </ul>
        <svg className="gc-gm-lane" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {geneEdges.map((e, i) => {
            const d = `M0,${yMed(e.med)} C50,${yMed(e.med)} 50,${yGene(e.gene)} 100,${yGene(e.gene)}`;
            return <g key={i} className={`gc-gm-edge ${e.f.kind}`}><path className="base" d={d} /><path className="flow" d={d} /></g>;
          })}
        </svg>
        <div className="gc-gm-genes">
          {genes.map((g) => {
            const call = genotype.find((x) => x.gene === g.gene);
            const e = geneEdges.find((x) => x.gene === g.gene)!;
            return (
              <button key={g.gene} type="button" className={`gc-gm-node gene ${e.f.kind}`} style={{ top: g.y - NODE / 2 }} onClick={() => onPick(`f-${e.f.id}`)}>
                <span className="cap"><IconDna size={16} /></span>
                <span className="t"><b>{g.gene}</b><small>{call?.diplotype ? `${call.diplotype}${call.phenotype ? ` · ${call.phenotype}` : ""}` : "Not called"}</small></span>
              </button>
            );
          })}
          {!genes.length && <p className="gc-gm-none">No finding names a gene.</p>}
        </div>
      </div>
      <ul className="gc-gm-legend">
        <li><i className="review" />Needs professional review</li>
        <li><i className="missing_genetic" />Gene could not be read</li>
      </ul>
    </div>
  );
}
