import type { Metadata } from "next";
import { loadEvalData } from "./lib/load";
import Dashboard from "./Dashboard";
import { evalFontClass } from "./fonts";
import "./eval.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata: Metadata = { title: "GenomeCare evaluation", description: "Benchmark results and the improvement journey." };

export default async function EvalPage() {
  const initial = await loadEvalData();
  return <Dashboard initial={initial} fontClass={evalFontClass} />;
}
