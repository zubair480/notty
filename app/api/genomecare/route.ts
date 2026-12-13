import { patient, medications, labs, fixtureGenotype } from "@/lib/genomecare/data";
import { checkMedications, evidence, findDuplicateCharges } from "@/lib/genomecare/rules";
import { listCharges, listDisputes } from "@/lib/sim/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What is real right now. Shown in the UI so nothing pending is presented as working. */
const integrations = [
  { id: "rules", name: "Deterministic medication rules", state: "live", note: "CPIC and FDA label citations, wording guard" },
  { id: "portals", name: "Simulated patient and pharmacy portals", state: "live", note: "/sim/portal and /sim/pharmacy" },
  { id: "notte", name: "Notte browser retrieval and dispute filing", state: "pending", note: "Records are read directly from synthetic data for now" },
  { id: "pharmcat", name: "PharmCAT in a smol machines microVM", state: "pending", note: "Genotype is a placeholder fixture" },
  { id: "traceroot", name: "traceroot trace and improvement loop", state: "pending", note: "" },
  { id: "messaging", name: "Photon and Primitive updates", state: "pending", note: "" },
];

export async function GET() {
  const charges = listCharges();
  return Response.json({
    patient,
    medications,
    labs,
    genotype: fixtureGenotype,
    findings: checkMedications(medications, fixtureGenotype, labs),
    evidence,
    billing: { charges, duplicates: findDuplicateCharges(charges), disputes: listDisputes() },
    integrations,
  });
}
