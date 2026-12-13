"use client";
import dynamic from "next/dynamic";

export type { OrbitMed, OrbitGene, OrbitLink, GenomeOrbitProps } from "./GenomeOrbit";

/** Client-only loader: three.js needs the browser. */
export const GenomeOrbitLazy = dynamic(() => import("./GenomeOrbit"), { ssr: false, loading: () => <div style={{ width: "100%", height: "100%", minHeight: 320 }} aria-hidden /> });

type Finding = { id: string; kind: string; medicationId: string; title: string };
type Med = { id: string; name: string };
type Gene = { gene: string; diplotype: string | null; phenotype: string | null };

/** Derive what the orbit shows from the API's findings. Nothing here is hard-coded to a patient. */
export function orbitModel(medications: Med[], genotype: Gene[], findings: Finding[]) {
  const statusOf = (kinds: string[]) => (kinds.includes("review") ? "review" : kinds.some((k) => k.startsWith("missing")) ? "missing" : "none") as "review" | "missing" | "none";
  const meds = medications.map((m) => ({ id: m.id, name: m.name, status: statusOf(findings.filter((f) => f.medicationId === m.id).map((f) => f.kind)) }));
  const links: { from: string; toGene?: string; toMed?: string; status: "review" | "missing" }[] = [];
  const geneStatus = new Map<string, string[]>();
  for (const f of findings) {
    if (f.kind !== "review" && f.kind !== "missing_genetic") continue;
    const status = f.kind === "review" ? "review" : "missing";
    const gene = genotype.find((g) => f.title.includes(g.gene) || f.id.toUpperCase().includes(g.gene))?.gene;
    // The finding names another medication: a medication-to-medication link.
    const other = medications.find((m) => m.id !== f.medicationId && f.id.includes(m.id));
    if (gene) {
      links.push({ from: f.medicationId, toGene: gene, status });
      geneStatus.set(gene, [...(geneStatus.get(gene) ?? []), f.kind]);
    } else if (other) links.push({ from: f.medicationId, toMed: other.id, status });
  }
  const genes = [...geneStatus.keys()].map((gene) => {
    const g = genotype.find((x) => x.gene === gene)!;
    return { gene, result: g.phenotype ? `${g.diplotype ?? ""} ${g.phenotype}`.trim() : "not readable", status: statusOf(geneStatus.get(gene)!) };
  });
  return { meds, genes, links };
}
