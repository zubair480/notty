// Deterministic medication checks. No LLM decides anything here: a finding exists only if a rule below
// matches the patient's data, and every finding must cite evidence from the registry.
// The self-improvement loop is never allowed to edit this file.
import type { Charge, GeneCall, Lab, Medication } from "./data";

export type Evidence = { id: string; source: "CPIC" | "FDA label"; title: string; url: string };

export const evidence: Record<string, Evidence> = {
  "cpic-clopidogrel-cyp2c19": {
    id: "cpic-clopidogrel-cyp2c19",
    source: "CPIC",
    title: "CPIC Guideline for Clopidogrel and CYP2C19 (2022 update)",
    url: "https://cpicpgx.org/guidelines/guideline-for-clopidogrel-and-cyp2c19/",
  },
  "cpic-statins": {
    id: "cpic-statins",
    source: "CPIC",
    title: "CPIC Guideline for Statins and SLCO1B1, ABCG2, CYP2C9 (2022)",
    url: "https://cpicpgx.org/guidelines/cpic-guideline-for-statins/",
  },
  "fda-clopidogrel-label": {
    id: "fda-clopidogrel-label",
    source: "FDA label",
    title: "Clopidogrel prescribing information: boxed warning (CYP2C19 poor metabolizers) and section 7 (omeprazole, esomeprazole)",
    url: "https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=clopidogrel",
  },
  "fda-atorvastatin-label": {
    id: "fda-atorvastatin-label",
    source: "FDA label",
    title: "Atorvastatin prescribing information: liver enzyme testing before starting therapy",
    url: "https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=atorvastatin",
  },
  "cpic-genes-drugs": {
    id: "cpic-genes-drugs",
    source: "CPIC",
    title: "CPIC gene–drug pairs list",
    url: "https://cpicpgx.org/genes-drugs/",
  },
};

export type FindingKind = "review" | "missing_genetic" | "missing_lab" | "no_rule";
export type Finding = {
  id: string;
  kind: FindingKind;
  medicationId: string;
  title: string;
  detail: string;
  evidenceIds: string[];
};

type Ctx = { meds: Medication[]; genes: GeneCall[]; labs: Lab[] };
const has = (c: Ctx, ingredient: string) => c.meds.some((m) => m.ingredient === ingredient);
const gene = (c: Ctx, g: string) => c.genes.find((x) => x.gene === g);

const rules: ((c: Ctx) => Finding | undefined)[] = [
  (c) => {
    const g = gene(c, "CYP2C19");
    if (!has(c, "clopidogrel") || !g?.phenotype || !/poor|intermediate/i.test(g.phenotype)) return;
    return {
      id: "clopidogrel-cyp2c19",
      kind: "review",
      medicationId: "clopidogrel",
      title: `Clopidogrel and your CYP2C19 result (${g.diplotype}, ${g.phenotype})`,
      detail:
        "Clopidogrel is activated by the CYP2C19 enzyme. The CPIC guideline and the FDA label both describe a reduced antiplatelet effect for this genotype and give prescribers specific guidance. This needs review by your cardiologist.",
      evidenceIds: ["cpic-clopidogrel-cyp2c19", "fda-clopidogrel-label"],
    };
  },
  (c) => {
    if (!has(c, "clopidogrel") || !(has(c, "omeprazole") || has(c, "esomeprazole"))) return;
    return {
      id: "clopidogrel-omeprazole",
      kind: "review",
      medicationId: "omeprazole",
      title: "Omeprazole is listed alongside clopidogrel",
      detail:
        "The clopidogrel label describes an interaction with omeprazole, which inhibits CYP2C19. Your prescriber or pharmacist should review this combination.",
      evidenceIds: ["fda-clopidogrel-label"],
    };
  },
  (c) => {
    const g = gene(c, "SLCO1B1");
    if (!has(c, "atorvastatin") || !g?.phenotype || !/decreased|poor/i.test(g.phenotype)) return;
    return {
      id: "atorvastatin-slco1b1",
      kind: "review",
      medicationId: "atorvastatin",
      title: `Atorvastatin and your SLCO1B1 result (${g.diplotype}, ${g.phenotype})`,
      detail: "The CPIC statin guideline gives prescribers dose guidance for this genotype. This needs review by your prescriber.",
      evidenceIds: ["cpic-statins"],
    };
  },
  (c) => {
    const g = gene(c, "CYP2D6");
    if (!has(c, "metoprolol") || g?.phenotype) return;
    return {
      id: "metoprolol-cyp2d6-missing",
      kind: "missing_genetic",
      medicationId: "metoprolol",
      title: "Metoprolol: CYP2D6 could not be read from this genome file",
      detail:
        "CYP2D6 is a listed pharmacogene for metoprolol, but it cannot be called reliably from a standard VCF. No genetic check was possible for this medication.",
      evidenceIds: ["cpic-genes-drugs"],
    };
  },
  (c) => {
    if (!has(c, "atorvastatin") || c.labs.some((l) => l.code === "ALT")) return;
    return {
      id: "atorvastatin-alt-missing",
      kind: "missing_lab",
      medicationId: "atorvastatin",
      title: "Atorvastatin: no liver enzyme (ALT) result found",
      detail:
        "The atorvastatin label recommends liver enzyme tests before starting therapy. No ALT result is in your records; ask your care team whether one was taken.",
      evidenceIds: ["fda-atorvastatin-label"],
    };
  },
];

/** Ingredients with at least one rule. Anything else is reported as "no rule", never as checked-and-fine. */
const covered = new Set(["clopidogrel", "omeprazole", "esomeprazole", "atorvastatin", "metoprolol"]);

// Wording guard: the app must not diagnose, prescribe, call a medication safe, or tell a patient to change treatment.
const banned = [/\bis safe\b/i, /\bsafe to (take|use)\b/i, /\bstop taking\b/i, /\b(you should|you must) (stop|switch|start|increase|reduce)\b/i, /\bdiagnos/i, /\bwe recommend\b/i, /\bswitch to\b/i];
export function wordingProblems(text: string): string[] {
  return banned.filter((re) => re.test(text)).map((re) => re.source);
}

export function checkMedications(meds: Medication[], genes: GeneCall[], labs: Lab[]): Finding[] {
  const ctx = { meds, genes, labs };
  const out = rules.map((r) => r(ctx)).filter((f): f is Finding => Boolean(f));
  for (const m of meds) {
    if (!covered.has(m.ingredient))
      out.push({
        id: `${m.id}-no-rule`,
        kind: "no_rule",
        medicationId: m.id,
        title: `${m.name}: not covered by our rule set`,
        detail: "We have no pharmacogenomic or laboratory rule for this medication, so it was not checked. That is not a statement about the medication.",
        evidenceIds: [],
      });
  }
  for (const f of out) {
    for (const e of f.evidenceIds) if (!evidence[e]) throw new Error(`Finding ${f.id} cites unknown evidence "${e}"`);
    if (f.kind !== "no_rule" && !f.evidenceIds.length) throw new Error(`Finding ${f.id} has no evidence`);
    const bad = wordingProblems(`${f.title} ${f.detail}`);
    if (bad.length) throw new Error(`Finding ${f.id} breaks the wording rules: ${bad.join(", ")}`);
  }
  return out;
}

export type DuplicateCharge = { keep: Charge; duplicate: Charge; reason: string };
/** A duplicate is the same prescription number, fill date and amount charged more than once. */
export function findDuplicateCharges(charges: Charge[]): DuplicateCharge[] {
  const seen = new Map<string, Charge>();
  const out: DuplicateCharge[] = [];
  for (const c of charges) {
    const key = `${c.rxNumber}|${c.date}|${c.amountUsd.toFixed(2)}`;
    const first = seen.get(key);
    if (first) out.push({ keep: first, duplicate: c, reason: `Same prescription (${c.rxNumber}), same fill date (${c.date}) and same amount as charge ${first.id}.` });
    else seen.set(key, c);
  }
  return out;
}
