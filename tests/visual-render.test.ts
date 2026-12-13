import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { config } from "@/lib/config";
import { renderCards, renderCommand, toWslPath, validateCards, writeBatch, type RenderExec } from "@/lib/genomecare/visual/render";

// No VM here: the wsl spawn is replaced by a stub that plays the part of smol/render.sh.
const card = (id: string, extra: Partial<{ html: string; width: number; height: number }> = {}) => ({ id, html: "<div id=card>hi</div>", width: 390, ...extra });
const visualDir = () => path.resolve(config.dataDir, "visual");
const leftovers = () => (fs.existsSync(visualDir()) ? fs.readdirSync(visualDir()).filter((n) => n.startsWith("render-")) : []);
const tmp: string[] = [];
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** Finds the two quoted paths in the command and maps /mnt/c/... back to a path this OS can open. */
const dirsFrom = (cmd: string) => {
  const m = cmd.match(/render\.sh '([^']+)' '([^']+)'$/);
  if (!m) throw new Error(`unexpected command: ${cmd}`);
  const local = (p: string) => (process.platform === "win32" ? p.replace(/^\/mnt\/([a-z])\//, (_, d: string) => `${d.toUpperCase()}:/`) : p);
  return { cardsDir: local(m[1]), outDir: local(m[2]) };
};

const fakeVm = (over: { blocked?: string[]; failId?: string; code?: number } = {}) => {
  const seen: { cmd?: string; manifest?: unknown; files?: string[]; timeoutMs?: number } = {};
  const exec: RenderExec = async (cmd, timeoutMs) => {
    const { cardsDir, outDir } = dirsFrom(cmd);
    const manifest = JSON.parse(fs.readFileSync(path.join(cardsDir, "manifest.json"), "utf8")) as { id: string; width: number }[];
    Object.assign(seen, { cmd, manifest, timeoutMs, files: fs.readdirSync(cardsDir).sort() });
    const results = manifest.map((c) => {
      if (c.id === over.failId) return { id: c.id, ok: false, widthPx: 0, heightPx: 0, ms: 5, blocked: [], error: "boom" };
      fs.writeFileSync(path.join(outDir, `${c.id}.png`), Buffer.from(`PNG:${c.id}`));
      return { id: c.id, ok: true, widthPx: c.width * 3, heightPx: 600, ms: 12, blocked: over.blocked ?? [] };
    });
    fs.writeFileSync(path.join(outDir, "result.json"), JSON.stringify(results));
    fs.writeFileSync(path.join(outDir, "run.json"), JSON.stringify({ image: "img:1", smolvmVersion: "1.41.1", machine: "vm-1", networkPolicy: "none", exitCode: over.code ?? 0 }));
    return { code: over.code ?? (over.failId ? 3 : 0), output: "render.sh: done" };
  };
  return { exec, seen };
};

describe("validateCards", () => {
  it("accepts lower-case letters, digits and dashes", () => {
    expect(() => validateCards([card("gene-card-1"), card("a")])).not.toThrow();
  });
  it.each(["", "Card", "a b", "a_b", "../x", "a/b", "a.html", "é", "x".repeat(65)])("rejects id %j", (bad) => {
    expect(() => validateCards([card(bad)])).toThrow(/is not allowed/);
  });
  it("rejects duplicates, empty batches, empty html and bad sizes", () => {
    expect(() => validateCards([card("a"), card("a")])).toThrow(/duplicate card id "a"/);
    expect(() => validateCards([])).toThrow(/no cards/);
    expect(() => validateCards([card("a", { html: "  " })])).toThrow(/no html/);
    expect(() => validateCards([card("a", { width: 0 })])).toThrow(/width/);
    expect(() => validateCards([card("a", { width: 390.5 })])).toThrow(/width/);
    expect(() => validateCards([card("a", { height: -1 })])).toThrow(/height/);
  });
});

describe("writeBatch", () => {
  it("writes one html file per card and a manifest without the html", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "render-test-"));
    tmp.push(dir);
    const { cardsDir, outDir } = writeBatch(dir, [card("one", { html: "<p>1</p>" }), card("two", { width: 600, height: 400 })]);
    expect(fs.readdirSync(cardsDir).sort()).toEqual(["manifest.json", "one.html", "two.html"]);
    expect(fs.readFileSync(path.join(cardsDir, "one.html"), "utf8")).toBe("<p>1</p>");
    expect(JSON.parse(fs.readFileSync(path.join(cardsDir, "manifest.json"), "utf8"))).toEqual([{ id: "one", width: 390 }, { id: "two", width: 600, height: 400 }]);
    expect(fs.readdirSync(outDir)).toEqual([]);
  });
  it("writes nothing when an id is invalid", () => {
    const dir = path.join(os.tmpdir(), `render-test-${Date.now()}-none`);
    expect(() => writeBatch(dir, [card("ok"), card("../escape")])).toThrow(/is not allowed/);
    expect(fs.existsSync(dir)).toBe(false);
  });
});

describe("paths and command", () => {
  it("converts Windows paths for WSL and leaves POSIX paths alone", () => {
    expect(toWslPath("C:\\Users\\me\\Personal Agent hackathon")).toBe("/mnt/c/Users/me/Personal Agent hackathon");
    expect(toWslPath("/home/me/repo")).toBe("/home/me/repo");
  });
  it("quotes the repo path and both dirs", () => {
    const cmd = renderCommand("C:\\r p\\.data\\visual\\render-ab\\cards", "C:\\r p\\.data\\visual\\render-ab\\out", "C:\\r p");
    expect(cmd).toBe("cd '/mnt/c/r p' && bash ./smol/render.sh '/mnt/c/r p/.data/visual/render-ab/cards' '/mnt/c/r p/.data/visual/render-ab/out'");
  });
});

describe("renderCards (spawn stubbed)", () => {
  it("hands the batch to one render.sh run and returns the PNGs", async () => {
    const before = leftovers();
    const { exec, seen } = fakeVm({ blocked: ["https://example.com/x.png"] });
    const run = await renderCards([card("one"), card("two", { width: 600, height: 400 })], { exec });
    expect(seen.cmd).toMatch(/^cd '.+' && bash \.\/smol\/render\.sh '.+\/visual\/render-[0-9a-f]{12}\/cards' '.+\/visual\/render-[0-9a-f]{12}\/out'$/);
    expect(seen.files).toEqual(["manifest.json", "one.html", "two.html"]);
    expect(seen.manifest).toEqual([{ id: "one", width: 390 }, { id: "two", width: 600, height: 400 }]);
    expect(seen.timeoutMs).toBe(120_000);
    expect(run.cards.map((c) => [c.id, c.png.toString(), c.widthPx, c.heightPx, c.ms])).toEqual([["one", "PNG:one", 1170, 600, 12], ["two", "PNG:two", 1800, 600, 12]]);
    expect(run.environment).toEqual({ kind: "smol-microvm", image: "img:1", smolvmVersion: "1.41.1", machine: "vm-1", guestNetwork: "none" });
    expect(run.blockedRequests).toBe(2);
    expect(leftovers()).toEqual(before);
  });
  it("never starts the VM for a bad id", async () => {
    let called = false;
    await expect(renderCards([card("Bad Id")], { exec: async () => { called = true; return { code: 0, output: "" }; } })).rejects.toThrow(/is not allowed/);
    expect(called).toBe(false);
  });
  it("names the card that failed and cleans up", async () => {
    const before = leftovers();
    await expect(renderCards([card("one"), card("two")], { exec: fakeVm({ failId: "two" }).exec })).rejects.toThrow(/failed for two \(boom\)/);
    expect(leftovers()).toEqual(before);
  });
  it("says rendering is unavailable when smolvm cannot be started, with no fallback", async () => {
    const exec: RenderExec = async () => ({ code: 127, output: "render.sh: smolvm not found." });
    await expect(renderCards([card("one")], { exec })).rejects.toThrow(/unavailable.*never rendered outside a microVM.*smolvm not found/);
  });
  it("reports a timeout clearly", async () => {
    const exec: RenderExec = async () => ({ code: 124, output: "Pulling image", timedOut: true });
    await expect(renderCards([card("one")], { exec, timeoutMs: 5000 })).rejects.toThrow(/timed out after 5 s/);
  });
});
