// Runs inside a long-lived smol microVM (no network). Keeps one browser open and renders cards as jobs arrive:
//   /jobs/in/<id>.html + /jobs/in/<id>.job.json {id, width}   ->   /jobs/out/<id>.png + /jobs/out/<id>.json
import fs from "node:fs";
import path from "node:path";

const JOBS = "/jobs", IN = path.join(JOBS, "in"), OUT = path.join(JOBS, "out");
fs.mkdirSync(IN, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = await import("/pw/playwright-core/index.mjs");
const dirs = fs.readdirSync("/ms-playwright").sort().reverse();
const shell = dirs.filter((d) => d.startsWith("chromium_headless_shell-")).map((d) => path.join("/ms-playwright", d, "chrome-headless-shell-linux64/chrome-headless-shell")).find((p) => fs.existsSync(p));
const launch = () => chromium.launch({ ...(shell ? { executablePath: shell } : {}), headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--font-render-hinting=none"] });
let browser = await launch();
console.log(`render-daemon: ready · chromium ${browser.version()}`);

const pngSize = (file) => { const b = fs.readFileSync(file).subarray(0, 24); return { widthPx: b.readUInt32BE(16), heightPx: b.readUInt32BE(20) }; };

async function render(job) {
  const t0 = Date.now();
  const blocked = [];
  const res = { id: job.id, ok: false, widthPx: 0, heightPx: 0, ms: 0, blocked };
  let context;
  try {
    if (!/^[a-z0-9-]+$/.test(String(job.id))) throw new Error("bad id");
    if (!browser.isConnected()) browser = await launch();
    context = await browser.newContext({ viewport: { width: Math.round(job.width), height: 800 }, deviceScaleFactor: 3, serviceWorkers: "block" });
    // Nothing leaves the sandbox: any request that is not a local file or inline data is refused and counted.
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (/^(file|data|about|blob):/.test(url)) return route.continue();
      blocked.push(url.slice(0, 200));
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await page.goto(`file://${path.join(IN, `${job.id}.html`)}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
    const el = page.locator("#card").first();
    await el.waitFor({ state: "visible" });
    const tmp = path.join(OUT, `${job.id}.tmp.png`);
    await el.screenshot({ path: tmp, animations: "disabled" });
    const text = (await el.innerText()).replace(/\s+/g, " ").trim();
    fs.renameSync(tmp, path.join(OUT, `${job.id}.png`));
    Object.assign(res, pngSize(path.join(OUT, `${job.id}.png`)), { ok: true, text });
  } catch (e) {
    res.error = String(e?.message ?? e).split("\n")[0].slice(0, 300);
  } finally {
    await context?.close().catch(() => {});
    res.ms = Date.now() - t0;
  }
  fs.writeFileSync(path.join(OUT, `${job.id}.json.tmp`), JSON.stringify(res));
  fs.renameSync(path.join(OUT, `${job.id}.json.tmp`), path.join(OUT, `${job.id}.json`));
  for (const f of [`${job.id}.html`, `${job.id}.job.json`]) fs.rmSync(path.join(IN, f), { force: true });
  console.log(`render-daemon: ${job.id} ${res.ok ? "ok" : "FAILED " + res.error} in ${res.ms} ms`);
}

let beat = 0;
for (;;) {
  if (Date.now() - beat > 1500) { fs.writeFileSync(path.join(JOBS, "alive"), String(Date.now())); beat = Date.now(); }
  const jobs = fs.readdirSync(IN).filter((f) => f.endsWith(".job.json"));
  for (const f of jobs) {
    let job;
    try { job = JSON.parse(fs.readFileSync(path.join(IN, f), "utf8")); } catch { continue; }
    await render(job);
  }
  if (!jobs.length) await new Promise((r) => setTimeout(r, 60));
}
