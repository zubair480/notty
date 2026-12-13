// GET /api/eval: everything the evaluation dashboard shows, read from evals/genomecare at request time.
import { NextResponse, type NextRequest } from "next/server";
import { loadEvalData } from "@/app/eval/lib/load";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const data = await loadEvalData(req.nextUrl.searchParams.get("fixture"));
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
