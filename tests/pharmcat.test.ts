import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadGenotype, parsePharmcatReport } from "@/lib/genomecare/pharmcat";

// Trimmed from the real report PharmCAT 3.3.0 wrote for its public example 2 inside a smol microVM.
const report = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "pharmcat.example2.report.trimmed.json"), "utf8"));
const calls = parsePharmcatReport(report);
const gene = (g: string) => calls.find((c) => c.gene === g);

describe("parsePharmcatReport", () => {
  it("reads the CYP2C19 poor metabolizer call", () => {
    expect(gene("CYP2C19")).toEqual({ gene: "CYP2C19", diplotype: "*2/*2", phenotype: "Poor Metabolizer", source: "pharmcat-3.3.0" });
  });
  it("reads SLCO1B1 and CYP2C9", () => {
    expect(gene("SLCO1B1")).toMatchObject({ diplotype: "*1/*1", phenotype: "Normal Function" });
    expect(gene("CYP2C9")).toMatchObject({ diplotype: "*1/*1", phenotype: "Normal Metabolizer" });
  });
  it("keeps a called genotype that has no phenotype (VKORC1, CYP4F2)", () => {
    expect(gene("VKORC1")).toMatchObject({ diplotype: "rs9923231 reference (C)/rs9923231 reference (C)", phenotype: null });
    expect(gene("CYP4F2")).toMatchObject({ diplotype: "*1/*1", phenotype: null });
  });
  it("reports CYP2D6 as not called instead of Unknown/No Result", () => {
    expect(gene("CYP2D6")).toEqual({ gene: "CYP2D6", diplotype: null, phenotype: null, source: "pharmcat-3.3.0" });
  });
  it("returns one call per gene, sorted, all tagged with the PharmCAT version", () => {
    expect(calls.map((c) => c.gene)).toEqual(["CYP2C19", "CYP2C9", "CYP2D6", "CYP4F2", "SLCO1B1", "VKORC1"]);
    expect(new Set(calls.map((c) => c.source))).toEqual(new Set(["pharmcat-3.3.0"]));
  });
  it("lists every candidate when PharmCAT returns more than one diplotype", () => {
    const two = structuredClone(report);
    const d = two.genes.CYP2C19.sourceDiplotypes[0];
    two.genes.CYP2C19.sourceDiplotypes.push({ ...d, label: "*2/*35" });
    expect(parsePharmcatReport(two).find((c) => c.gene === "CYP2C19")?.diplotype).toBe("*2/*2 or *2/*35");
  });
  it("accepts the older layout grouped by guideline source", () => {
    const old = { pharmcatVersion: "2.15.5", genes: { CPIC: { CYP2C19: report.genes.CYP2C19 }, DPWG: { CYP2C19: report.genes.CYP2C19 } } };
    expect(parsePharmcatReport(old)).toEqual([{ gene: "CYP2C19", diplotype: "*2/*2", phenotype: "Poor Metabolizer", source: "pharmcat-2.15.5" }]);
  });
  it("rejects things that are not a report", () => {
    expect(() => parsePharmcatReport(null)).toThrow();
    expect(() => parsePharmcatReport({ title: "x" })).toThrow();
  });
});

describe("loadGenotype", () => {
  const prev = process.env.DATA_DIR;
  const dir = mkdtempSync(path.join(tmpdir(), "pharmcat-test-"));
  afterEach(() => {
    if (prev === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prev;
  });

  it("is undefined when there has been no run", () => {
    process.env.DATA_DIR = path.join(dir, "empty");
    expect(loadGenotype()).toBeUndefined();
  });
  it("reads genotype.json from DATA_DIR/pharmcat", () => {
    process.env.DATA_DIR = dir;
    mkdirSync(path.join(dir, "pharmcat"), { recursive: true });
    writeFileSync(path.join(dir, "pharmcat", "genotype.json"), JSON.stringify(calls));
    expect(loadGenotype()).toEqual(calls);
    writeFileSync(path.join(dir, "pharmcat", "genotype.json"), "{not json");
    expect(loadGenotype()).toBeUndefined();
    rmSync(dir, { recursive: true, force: true });
  });
});
