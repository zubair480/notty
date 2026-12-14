// The simulated portal's medication list. It starts from the synthetic patient's prescriptions and can be
// changed from the records page, so a demo can show the agent reading whatever the portal shows right now.
// Changes are kept in .data/sim-medications.json, keyed by prescription number.
import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { medications as seed, type Medication } from "../genomecare/data";

type Change = { name: string; strength: string };
const file = () => path.resolve(config.dataDir, "sim-medications.json");

function changes(): Record<string, Change> {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file(), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, Change>) : {};
  } catch {
    return {};
  }
}

/** What the portal shows: the seed prescriptions with any changes applied. */
export function listMedications(): Medication[] {
  const c = changes();
  return seed.map((m) => {
    const change = c[m.rxNumber];
    if (!change) return m;
    const ingredient = change.name.trim().split(/\s+/)[0].toLowerCase();
    return { ...m, id: ingredient, ingredient, name: change.name, strength: change.strength };
  });
}

export const isChanged = () => Object.keys(changes()).length > 0;

/** Replace the medication on one prescription. Returns an error message when the input is not usable. */
export function changeMedication(rxNumber: string, name: string, strength: string): { ok: true } | { error: string } {
  const current = listMedications().find((m) => m.rxNumber === rxNumber);
  if (!current) return { error: "Choose a prescription from the list." };
  const cleanName = name.replace(/\s+/g, " ").trim().slice(0, 60);
  const cleanStrength = strength.replace(/\s+/g, " ").trim().slice(0, 30) || current.strength;
  if (!/^[A-Za-z][A-Za-z -]*$/.test(cleanName)) return { error: "Enter a medication name using letters only." };
  const all = changes();
  all[rxNumber] = { name: cleanName, strength: cleanStrength };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
  fs.renameSync(tmp, file());
  return { ok: true };
}

/** Back to the original prescriptions. */
export function resetMedications() {
  fs.rmSync(file(), { force: true });
}
