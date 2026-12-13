// HTML cards to PNG images, rendered by Playwright inside one smol machines microVM with no guest network.
// smolvm only exists inside WSL on this machine, so smol/render.sh is started through `wsl` (same approach
// as genome-run.ts). There is no local-browser fallback: if the microVM is unavailable this throws.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "../../config";

export type CardInput = { id: string; html: string; width: number; height?: number };
export type RenderedCard = { id: string; png: Buffer; widthPx: number; heightPx: number; ms: number; /** The text as drawn in the picture. */ text: string };
export type RenderRun = { cards: RenderedCard[]; environment: { kind: "smol-microvm"; image: string; smolvmVersion?: string; machine?: string; guestNetwork: string }; seconds: number; blockedRequests: number };

/** Runs one shell command where smolvm lives and resolves with its exit code and combined output. */
export type RenderExec = (cmd: string, timeoutMs: number) => Promise<{ code: number; output: string; timedOut?: boolean }>;
export type RenderOptions = { exec?: RenderExec; timeoutMs?: number };

const DEFAULT_TIMEOUT_MS = Number(process.env.GC_RENDER_TIMEOUT_MS) || 120_000;
const MAX_CARDS = 40;
const ID_RE = /^[a-z0-9-]{1,64}$/;

/** C:\Users\me\repo -> /mnt/c/Users/me/repo. Paths that are already POSIX pass through. */
export function toWslPath(p: string): string {
  const s = p.replace(/\\/g, "/");
  const m = s.match(/^([A-Za-z]):\/(.*)$/);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2]}` : s;
}

/** Throws on the first problem. Ids become file names inside the VM, so they are limited to [a-z0-9-]. */
export function validateCards(cards: CardInput[]): void {
  if (!Array.isArray(cards) || cards.length === 0) throw new Error("renderCards: no cards to render");
  if (cards.length > MAX_CARDS) throw new Error(`renderCards: at most ${MAX_CARDS} cards per batch (got ${cards.length})`);
  const seen = new Set<string>();
  for (const c of cards) {
    if (typeof c?.id !== "string" || !ID_RE.test(c.id)) throw new Error(`renderCards: card id ${JSON.stringify(c?.id)} is not allowed; use 1 to 64 characters from a-z, 0-9 and dash`);
    if (seen.has(c.id)) throw new Error(`renderCards: duplicate card id "${c.id}"`);
    seen.add(c.id);
    if (typeof c.html !== "string" || !c.html.trim()) throw new Error(`renderCards: card "${c.id}" has no html`);
    if (!Number.isInteger(c.width) || c.width < 50 || c.width > 2000) throw new Error(`renderCards: card "${c.id}" width must be a whole number of CSS px between 50 and 2000`);
    if (c.height !== undefined && (!Number.isInteger(c.height) || c.height < 50 || c.height > 5000)) throw new Error(`renderCards: card "${c.id}" height must be a whole number of CSS px between 50 and 5000`);
  }
}

/** Writes <dir>/cards/<id>.html and <dir>/cards/manifest.json, and creates <dir>/out. Returns both paths. */
export function writeBatch(dir: string, cards: CardInput[]): { cardsDir: string; outDir: string } {
  validateCards(cards);
  const cardsDir = path.join(dir, "cards");
  const outDir = path.join(dir, "out");
  fs.mkdirSync(cardsDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const c of cards) fs.writeFileSync(path.join(cardsDir, `${c.id}.html`), c.html, "utf8");
  const manifest = cards.map((c) => ({ id: c.id, width: c.width, ...(c.height !== undefined ? { height: c.height } : {}) }));
  fs.writeFileSync(path.join(cardsDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { cardsDir, outDir };
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The command that runs smol/render.sh for one batch, from the repo root as seen by WSL. */
export function renderCommand(cardsDir: string, outDir: string, repoRoot = process.cwd()): string {
  return `cd ${shq(toWslPath(repoRoot))} && bash ./smol/render.sh ${shq(toWslPath(path.resolve(cardsDir)))} ${shq(toWslPath(path.resolve(outDir)))}`;
}

const wslExec: RenderExec = (cmd, timeoutMs) =>
  new Promise((resolve) => {
    const [bin, args] = process.platform === "win32" ? ["wsl", ["-e", "bash", "-lc", cmd]] : ["bash", ["-lc", cmd]];
    let output = "";
    let done = false;
    const finish = (r: { code: number; timedOut?: boolean }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...r, output });
    };
    const child = spawn(bin, args as string[], { windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: 124, timedOut: true });
    }, timeoutMs);
    const echo = process.env.GC_RENDER_DEBUG === "1"; // print render.sh output while it runs
    const onData = (b: Buffer) => { output = (output + b.toString("utf8")).slice(-20_000); if (echo) process.stderr.write(b); };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (e) => { output += `\ncould not start ${bin}: ${e.message}`; finish({ code: 127 }); });
    child.on("close", (c) => finish({ code: c ?? 1 }));
  });

const lastLines = (s: string, n = 6) => s.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-n).join(" | ").slice(0, 600);

type GuestResult = { id: string; ok: boolean; widthPx: number; heightPx: number; ms: number; text?: string; blocked?: string[]; error?: string };
type RunFacts = { image?: string; smolvmVersion?: string; machine?: string; networkPolicy?: string; seconds?: number; exitCode?: number };

/** Render self-contained HTML cards to PNG inside one smol microVM. Throws with a clear message if rendering is unavailable; never renders outside a microVM. */
export async function renderCards(cards: CardInput[], opts: RenderOptions = {}): Promise<RenderRun> {
  validateCards(cards);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const dir = path.resolve(config.dataDir, "visual", `render-${randomBytes(6).toString("hex")}`);
  const t0 = Date.now();
  try {
    const { cardsDir, outDir } = writeBatch(dir, cards);
    const { code, output, timedOut } = await (opts.exec ?? wslExec)(renderCommand(cardsDir, outDir), timeoutMs);
    if (timedOut) throw new Error(`Card rendering timed out after ${Math.round(timeoutMs / 1000)} s in the smol microVM. If this was the first run, the browser image (about 2 GB) may still be downloading; run smol/render.sh once by hand (see smol/README.md). Last output: ${lastLines(output)}`);

    const readJson = <T,>(name: string): T | undefined => {
      try { return JSON.parse(fs.readFileSync(path.join(outDir, name), "utf8")) as T; } catch { return undefined; }
    };
    const facts = readJson<RunFacts>("run.json");
    const results = readJson<GuestResult[]>("result.json");
    if (code === 127 && !facts) throw new Error(`Card rendering is unavailable: smolvm (through WSL) could not be started, and cards are never rendered outside a microVM. ${lastLines(output)}`);
    if (!facts || !Array.isArray(results)) throw new Error(`Card rendering failed in the smol microVM (exit ${code}). ${lastLines(output)}`);

    const failed = cards.map((c) => results.find((r) => r.id === c.id) ?? { id: c.id, ok: false, error: "no result from the microVM" }).filter((r) => !r.ok);
    if (failed.length) throw new Error(`Card rendering failed for ${failed.map((r) => `${r.id} (${r.error ?? "unknown error"})`).join(", ")}`);
    if (code !== 0) throw new Error(`Card rendering failed in the smol microVM (exit ${code}). ${lastLines(output)}`);

    const rendered: RenderedCard[] = cards.map((c) => {
      const r = results.find((x) => x.id === c.id)!;
      return { id: c.id, png: fs.readFileSync(path.join(outDir, `${c.id}.png`)), widthPx: r.widthPx, heightPx: r.heightPx, ms: r.ms, text: r.text ?? "" };
    });
    return {
      cards: rendered,
      environment: { kind: "smol-microvm", image: facts.image ?? "unknown", smolvmVersion: facts.smolvmVersion || undefined, machine: facts.machine || undefined, guestNetwork: facts.networkPolicy ?? "none" },
      seconds: Math.round((Date.now() - t0) / 100) / 10,
      blockedRequests: results.reduce((n, r) => n + (r.blocked?.length ?? 0), 0),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---- Warm path: one smol microVM stays up with the browser open (smol/render-warm.sh), so a card takes about a second. ----

const WARM_JOBS = process.env.GC_RENDER_WARM_DIR ?? "//wsl.localhost/Ubuntu/home/zubair/genomecare-work/render-warm/jobs";
let warmStarting = 0;

function warmAlive(): boolean {
  try { return Date.now() - Number(fs.readFileSync(path.join(WARM_JOBS, "alive"), "utf8")) < 6000; } catch { return false; }
}

/** Start the warm microVM in the background (for the next card). Never blocks the current one. */
function startWarm() {
  if (Date.now() - warmStarting < 60000) return;
  warmStarting = Date.now();
  void wslExec(`cd ${shq(toWslPath(process.cwd()))} && bash ./smol/render-warm.sh start`, 120000).catch(() => {});
}

/** Render in the warm microVM when it is up; otherwise render in a fresh microVM (slower) and start the warm one for next time. */
export async function renderCardsFast(cards: CardInput[]): Promise<RenderRun> {
  validateCards(cards);
  if (!warmAlive()) { startWarm(); return renderCards(cards); }
  const t0 = Date.now();
  const inDir = path.join(WARM_JOBS, "in"), outDir = path.join(WARM_JOBS, "out");
  try {
    for (const c of cards) {
      fs.writeFileSync(path.join(inDir, `${c.id}.html`), c.html, "utf8");
      fs.writeFileSync(path.join(inDir, `${c.id}.job.tmp`), JSON.stringify({ id: c.id, width: c.width }));
      fs.renameSync(path.join(inDir, `${c.id}.job.tmp`), path.join(inDir, `${c.id}.job.json`));
    }
    const results: GuestResult[] = [];
    for (const c of cards) {
      const file = path.join(outDir, `${c.id}.json`);
      while (!fs.existsSync(file)) {
        if (Date.now() - t0 > 15000) throw new Error("warm renderer did not answer in 15 s");
        await new Promise((r) => setTimeout(r, 40));
      }
      results.push(JSON.parse(fs.readFileSync(file, "utf8")) as GuestResult);
    }
    const failed = results.filter((r) => !r.ok);
    if (failed.length) throw new Error(`Card rendering failed for ${failed.map((r) => `${r.id} (${r.error ?? "unknown error"})`).join(", ")}`);
    const rendered = results.map((r) => ({ id: r.id, png: fs.readFileSync(path.join(outDir, `${r.id}.png`)), widthPx: r.widthPx, heightPx: r.heightPx, ms: r.ms, text: r.text ?? "" }));
    return {
      cards: rendered,
      environment: { kind: "smol-microvm", image: "mcr.microsoft.com/playwright:v1.66.0-noble", machine: "gcrender (kept running)", guestNetwork: "none" },
      seconds: Math.round((Date.now() - t0) / 100) / 10,
      blockedRequests: results.reduce((n, r) => n + (r.blocked?.length ?? 0), 0),
    };
  } catch (e) {
    console.error("[render] warm path failed, using a fresh microVM:", e instanceof Error ? e.message.slice(0, 160) : e);
    return renderCards(cards);
  } finally {
    for (const c of cards) for (const f of [path.join(outDir, `${c.id}.json`), path.join(outDir, `${c.id}.png`), path.join(inDir, `${c.id}.html`), path.join(inDir, `${c.id}.job.json`)]) fs.rmSync(f, { force: true });
  }
}
