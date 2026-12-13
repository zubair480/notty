// Synthetic demo patient. Every value here is invented for the hackathon: no real person, no real payments.
// The simulated portals (app/sim) serve this same data, so what the agent retrieves can be checked against it.

export type Medication = {
  id: string;
  name: string;
  ingredient: string;
  strength: string;
  directions: string;
  rxNumber: string;
  prescriber: string;
  startedOn: string;
};
export type Lab = { code: string; name: string; value: number; unit: string; range: string; date: string };
export type Charge = { id: string; date: string; rxNumber: string; description: string; amountUsd: number; status: "posted" | "disputed" };
export type GeneCall = { gene: string; diplotype: string | null; phenotype: string | null; source: string };

export const patient = {
  id: "SYN-0001",
  name: "Jordan Reyes",
  age: 58,
  synthetic: true,
  summary: "Discharged 3 days ago after a drug-eluting coronary stent (PCI).",
  dischargedOn: "2026-12-10",
};

export const medications: Medication[] = [
  { id: "clopidogrel", name: "Clopidogrel", ingredient: "clopidogrel", strength: "75 mg", directions: "1 tablet daily", rxNumber: "RX-448201", prescriber: "Dr. A. Lindqvist", startedOn: "2026-12-10" },
  { id: "aspirin", name: "Aspirin", ingredient: "aspirin", strength: "81 mg", directions: "1 tablet daily", rxNumber: "RX-448202", prescriber: "Dr. A. Lindqvist", startedOn: "2026-12-10" },
  { id: "atorvastatin", name: "Atorvastatin", ingredient: "atorvastatin", strength: "80 mg", directions: "1 tablet at bedtime", rxNumber: "RX-448203", prescriber: "Dr. A. Lindqvist", startedOn: "2026-12-10" },
  { id: "metoprolol", name: "Metoprolol succinate", ingredient: "metoprolol", strength: "50 mg", directions: "1 tablet daily", rxNumber: "RX-448204", prescriber: "Dr. A. Lindqvist", startedOn: "2026-12-10" },
  { id: "omeprazole", name: "Omeprazole", ingredient: "omeprazole", strength: "20 mg", directions: "1 capsule before breakfast", rxNumber: "RX-448205", prescriber: "Dr. A. Lindqvist", startedOn: "2026-12-10" },
];

// ALT is deliberately absent: one benchmark case is "missing laboratory information".
export const labs: Lab[] = [
  { code: "LDL", name: "LDL cholesterol", value: 142, unit: "mg/dL", range: "< 100", date: "2026-12-09" },
  { code: "EGFR", name: "eGFR", value: 78, unit: "mL/min/1.73m²", range: "> 60", date: "2026-12-09" },
  { code: "PLT", name: "Platelets", value: 231, unit: "×10⁹/L", range: "150–400", date: "2026-12-09" },
  { code: "HGB", name: "Hemoglobin", value: 13.9, unit: "g/dL", range: "13.5–17.5", date: "2026-12-09" },
];

// Two identical clopidogrel charges on the same fill: the duplicate the agent should find and dispute.
export const charges: Charge[] = [
  { id: "CH-9001", date: "2026-12-10", rxNumber: "RX-448201", description: "Clopidogrel 75 mg · 30 tablets", amountUsd: 38.4, status: "posted" },
  { id: "CH-9002", date: "2026-12-10", rxNumber: "RX-448202", description: "Aspirin 81 mg · 90 tablets", amountUsd: 6.25, status: "posted" },
  { id: "CH-9003", date: "2026-12-10", rxNumber: "RX-448203", description: "Atorvastatin 80 mg · 30 tablets", amountUsd: 14.1, status: "posted" },
  { id: "CH-9004", date: "2026-12-10", rxNumber: "RX-448204", description: "Metoprolol succinate 50 mg · 30 tablets", amountUsd: 11.75, status: "posted" },
  { id: "CH-9005", date: "2026-12-10", rxNumber: "RX-448205", description: "Omeprazole 20 mg · 30 capsules", amountUsd: 9.6, status: "posted" },
  { id: "CH-9006", date: "2026-12-10", rxNumber: "RX-448201", description: "Clopidogrel 75 mg · 30 tablets", amountUsd: 38.4, status: "posted" },
];

/**
 * Placeholder genotype until the PharmCAT microVM run is wired in. It mirrors what PharmCAT reports for its
 * public example 2 (CYP2C19 *2/*2). The UI labels this as a fixture; it is replaced by real PharmCAT output.
 */
export const fixtureGenotype: GeneCall[] = [
  { gene: "CYP2C19", diplotype: "*2/*2", phenotype: "Poor Metabolizer", source: "fixture" },
  { gene: "SLCO1B1", diplotype: "*1/*1", phenotype: "Normal Function", source: "fixture" },
  { gene: "CYP2D6", diplotype: null, phenotype: null, source: "fixture" },
];

/** Fake logins for the simulated portals. Test values only; they open nothing real. */
export const simLogins = {
  portal: { username: "jordan.reyes", password: "portal-demo-2026" },
  pharmacy: { username: "jordan.reyes", password: "pharmacy-demo-2026" },
};
