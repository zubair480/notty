import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// lib/config reads DATA_DIR at import time, so the modules are imported after it is set.
let dir: string;
let meds: typeof import("../lib/sim/medications");
let rules: typeof import("../lib/genomecare/rules");
let data: typeof import("../lib/genomecare/data");

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-sim-meds-"));
  process.env.DATA_DIR = dir;
  meds = await import("../lib/sim/medications");
  rules = await import("../lib/genomecare/rules");
  data = await import("../lib/genomecare/data");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const reviewIds = () => rules.checkMedications(meds.listMedications(), data.fixtureGenotype, data.labs).filter((f) => f.kind === "review").map((f) => f.id);

describe("simulated portal medication list", () => {
  it("starts as the seed prescriptions", () => {
    expect(meds.listMedications()).toEqual(data.medications);
    expect(meds.isChanged()).toBe(false);
    expect(reviewIds()).toEqual(["clopidogrel-cyp2c19", "clopidogrel-omeprazole"]);
  });

  it("changing omeprazole to pantoprazole removes the omeprazole finding", () => {
    expect(meds.changeMedication("RX-448205", "  Pantoprazole ", "40 mg")).toEqual({ ok: true });
    const changed = meds.listMedications().find((m) => m.rxNumber === "RX-448205")!;
    expect(changed).toMatchObject({ id: "pantoprazole", ingredient: "pantoprazole", name: "Pantoprazole", strength: "40 mg", directions: "1 capsule before breakfast" });
    expect(meds.isChanged()).toBe(true);
    expect(reviewIds()).toEqual(["clopidogrel-cyp2c19"]);
  });

  it("changing clopidogrel removes both clopidogrel findings and keeps the old strength when none is given", () => {
    expect(meds.changeMedication("RX-448201", "Ticagrelor", "")).toEqual({ ok: true });
    expect(meds.listMedications()[0]).toMatchObject({ ingredient: "ticagrelor", strength: "75 mg" });
    expect(reviewIds()).toEqual([]);
  });

  it("refuses an unknown prescription and a name that is not letters", () => {
    expect(meds.changeMedication("RX-000000", "Pantoprazole", "")).toHaveProperty("error");
    expect(meds.changeMedication("RX-448205", "<script>", "")).toHaveProperty("error");
    expect(meds.changeMedication("RX-448205", "", "")).toHaveProperty("error");
  });

  it("reset restores the seed prescriptions", () => {
    meds.resetMedications();
    expect(meds.listMedications()).toEqual(data.medications);
    expect(reviewIds()).toEqual(["clopidogrel-cyp2c19", "clopidogrel-omeprazole"]);
  });
});
