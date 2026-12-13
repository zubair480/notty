import { patient, medications, labs, fixtureGenotype } from "@/lib/genomecare/data";
import { checkMedications, evidence, findDuplicateCharges } from "@/lib/genomecare/rules";
import { listCharges, listDisputes } from "@/lib/sim/store";
import { loadGenotype } from "@/lib/genomecare/pharmcat";
import { loadRetrievedRecords } from "@/lib/genomecare/records";
import fs from "node:fs";
import path from "node:path";
import { config } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Facts about the last real PharmCAT run in a smol machines microVM, if there is one. */
function pharmcatRun(): Record<string, unknown> | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(config.dataDir, "pharmcat", "run.json"), "utf8"));
  } catch {
    return undefined;
  }
}

export async function GET() {
  const charges = listCharges();
  const real = loadGenotype();
  const genotype = real ?? fixtureGenotype;
  const run = real ? pharmcatRun() : undefined;
  // Records retrieved by the Notte browser from the patient portal replace the direct read when present.
  const retrieved = loadRetrievedRecords();
  const meds = retrieved?.medications.length ? retrieved.medications : medications;
  const labResults = retrieved?.medications.length ? retrieved.labs : labs;
  // What is real right now. Shown in the UI so nothing pending is presented as working.
  const integrations = [
    { id: "rules", name: "Deterministic medication rules", state: "live", note: "CPIC and FDA label citations, wording guard" },
    { id: "portals", name: "Simulated patient and pharmacy portals", state: "live", note: "/sim/portal and /sim/pharmacy" },
    { id: "notte", name: "Notte browser: billing dispute", state: "live", note: "Logs in, reads the statement, files and verifies the dispute" },
    { id: "pharmcat", name: "PharmCAT in a smol machines microVM", state: real ? "live" : "pending", note: real ? `PharmCAT 3.3.0 on the official example genome${run?.seconds ? `, ${run.seconds} s, no guest network` : ""}` : "Genotype is a placeholder fixture" },
    { id: "traceroot", name: "traceroot traces", state: "live", note: "Every agent step is a span; credentials and patient identifiers are kept out" },
    { id: "portal-notte", name: "Notte retrieval of records from the patient portal", state: retrieved ? "live" : "pending", note: retrieved ? `Retrieved ${retrieved.medications.length} medications and ${retrieved.labs.length} lab results in ${(retrieved.ms / 1000).toFixed(1)} s` : "Not connected yet: records are read directly from synthetic data" },
    { id: "photon", name: "Photon messages", state: "live", note: "Approval requests go to the linked iMessage conversation" },
    { id: "primitive", name: "Primitive email", state: "pending", note: "Not configured: mocked" },
  ];
  return Response.json({
    patient,
    medications: meds,
    labs: labResults,
    recordsSource: retrieved ? { kind: "notte", retrievedAt: retrieved.retrievedAt, traceId: retrieved.traceId, ms: retrieved.ms, steps: retrieved.steps } : { kind: "direct" },
    genotype,
    genotypeSource: real ? { kind: "pharmcat", ...run } : { kind: "fixture" },
    findings: checkMedications(meds, genotype, labResults),
    evidence,
    billing: { charges, duplicates: findDuplicateCharges(charges), disputes: listDisputes() },
    integrations,
  });
}
