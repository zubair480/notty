import { simLogins } from "@/lib/genomecare/data";
import { makeKey } from "@/lib/sim/store";

export const runtime = "nodejs";

// Relative Location headers so redirects work behind a tunnel as well as on localhost.
const go = (to: string, cookie?: string) =>
  new Response(null, { status: 303, headers: { Location: to, ...(cookie ? { "Set-Cookie": cookie } : {}) } });

export async function POST(req: Request) {
  const form = await req.formData();
  const site = form.get("site") === "pharmacy" ? "pharmacy" : "portal";
  const ok = form.get("username") === simLogins[site].username && form.get("password") === simLogins[site].password;
  if (!ok) return go(`/sim/${site}?error=1`);
  // The pharmacy session remembers which scenario (and which isolated evaluation case) it belongs to.
  const key = makeKey(String(form.get("scenario") ?? ""), String(form.get("k") ?? ""));
  const value = site === "pharmacy" ? encodeURIComponent(key) : "1";
  return go(site === "pharmacy" ? "/sim/pharmacy/billing" : "/sim/portal/records", `sim_${site}=${value}; Path=/sim; HttpOnly; SameSite=Lax`);
}
