import type { Metadata } from "next";
import { loadEvalData } from "./lib/load";
import Dashboard from "./Dashboard";
import { evalFontClass } from "./fonts";
import "./eval.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata: Metadata = { title: "GenomeCare evaluation", description: "Benchmark results and the improvement journey." };

export default async function EvalPage({ searchParams }: { searchParams: Promise<{ fixture?: string }> }) {
  const { fixture } = await searchParams;
  const initial = await loadEvalData(fixture ?? null);
  return <Dashboard initial={initial} fixture={initial.source.fixture} fontClass={evalFontClass} />;
}
