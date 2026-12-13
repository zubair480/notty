// GET /api/eval/case?caseId=...: one benchmark case across every run (raw answer, stages, flags, evidence ids, trace).
import { NextResponse, type NextRequest } from "next/server";
import { loadCaseDetail } from "@/app/eval/lib/load";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const caseId = req.nextUrl.searchParams.get("caseId");
  if (!caseId || caseId.length > 120) return NextResponse.json({ error: "caseId is required" }, { status: 400 });
  const data = await loadCaseDetail(caseId, req.nextUrl.searchParams.get("fixture"));
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
