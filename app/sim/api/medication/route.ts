import { cookies } from "next/headers";
import { changeMedication, resetMedications } from "@/lib/sim/medications";

export const runtime = "nodejs";
// Relative Location headers so redirects work behind a tunnel as well as on localhost.
const go = (to: string) => new Response(null, { status: 303, headers: { Location: to } });

/** Change the medication on one prescription in the simulated portal, or restore the original list. Synthetic data only. */
export async function POST(req: Request) {
  if (!(await cookies()).get("sim_portal")) return go("/sim/portal");
  const form = await req.formData();
  if (form.get("reset")) {
    resetMedications();
    return go("/sim/portal/records");
  }
  const result = changeMedication(String(form.get("rxNumber") ?? ""), String(form.get("name") ?? ""), String(form.get("strength") ?? ""));
  return go("error" in result ? `/sim/portal/records?error=${encodeURIComponent(result.error)}` : "/sim/portal/records?updated=1");
}
