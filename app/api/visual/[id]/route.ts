import fs from "node:fs";
import { cardPath } from "@/lib/genomecare/visual/cards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A rendered card image, for the live console only. This route sits behind the app's login; cards are never public. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const file = cardPath((await params).id);
  if (!fs.existsSync(file)) return new Response("Not found", { status: 404 });
  return new Response(fs.readFileSync(file), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" } });
}
