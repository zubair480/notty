// Runs INSIDE the smol microVM (started by smol/render.sh). Turns /in/cards/<id>.html into /out/<id>.png.
//   /in/cards/*.html + /in/manifest.json  [{id, width, height?}]   (read-only mount)
//   /pw/playwright-core                    the host's playwright-core package (read-only mount)
//   /out/<id>.png + /out/result.json       [{id, ok, widthPx, heightPx, ms, blocked, error?}]
// The guest has no network. On top of that every request that is not file: or data: is aborted in the
// page and recorded, so a card that tries to load an external resource is reported, not silently broken.
import fs from "node:fs";
import path from "node:path";

const IN = process.env.RENDER_IN ?? "/in";
const OUT = process.env.RENDER_OUT ?? "/out";
const PW = process.env.RENDER_PLAYWRIGHT ?? "/pw/playwright-core/index.mjs";
const SCALE = Number(process.env.RENDER_SCALE ?? 3);
const CONCURRENCY = Number(process.env.RENDER_CONCURRENCY ?? 4);
const CARD_TIMEOUT_MS = Number(process.env.RENDER_CARD_TIMEOUT_MS ?? 20000);
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/ms-playwright";

const t0 = Date.now();
const since = () => Date.now() - t0;

/** The image's own Chromium. The headless shell starts fastest, so it is tried first. */
function findBrowser() {
  const candidates = [
    ["chromium_headless_shell-", ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux/headless_shell", "chrome-headless-shell-linux/chrome-headless-shell"]],
    ["chromium-", ["chrome-linux64/chrome", "chrome-linux/chrome"]],
  ];
  let dirs = [];
  try { dirs = fs.readdirSync(BROWSERS).sort().reverse(); } catch { return undefined; }
  for (const [prefix, bins] of candidates)
    for (const d of dirs.filter((x) => x.startsWith(prefix)))
      for (const b of bins) {
        const p = path.join(BROWSERS, d, b);
        if (fs.existsSync(p)) return p;
      }
  return undefined;
}

const pngSize = (file) => {
  const b = Buffer.alloc(24);
  const fd = fs.openSync(file, "r");
  try { fs.readSync(fd, b, 0, 24, 0); } finally { fs.closeSync(fd); }
  if (b.toString("latin1", 1, 4) !== "PNG") throw new Error("screenshot is not a PNG");
  return { widthPx: b.readUInt32BE(16), heightPx: b.readUInt32BE(20) };
};

async function renderOne(browser, card) {
  const started = Date.now();
  const blocked = [];
  const res = { id: card.id, ok: false, widthPx: 0, heightPx: 0, ms: 0, blocked };
  let context;
  try {
    if (!/^[a-z0-9-]+$/.test(String(card.id))) throw new Error("card id must match [a-z0-9-]+");
    const file = path.join(IN, "cards", `${card.id}.html`);
    if (!fs.existsSync(file)) throw new Error(`missing ${card.id}.html`);
    context = await browser.newContext({
      viewport: { width: Math.round(card.width), height: Math.round(card.height ?? 800) },
      deviceScaleFactor: SCALE,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith("file:") || url.startsWith("data:") || url.startsWith("about:") || url.startsWith("blob:")) return route.continue();
      blocked.push(url.slice(0, 300));
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    page.setDefaultTimeout(CARD_TIMEOUT_MS);
    await page.goto(`file://${file}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForLoadState("networkidle");
    const out = path.join(OUT, `${card.id}.png`);
    const el = page.locator("#card").first();
    if (await el.count()) await el.screenshot({ path: out, omitBackground: true, animations: "disabled" });
    else await page.screenshot({ path: out, fullPage: true, omitBackground: true, animations: "disabled" });
    // The text as actually drawn, so the caller can check the picture against the source records.
    const text = (await el.count()) ? await el.innerText() : await page.locator("body").innerText();
    Object.assign(res, pngSize(out), { ok: true, text: text.replace(/\s+/g, " ").trim() });
  } catch (e) {
    res.error = String(e?.message ?? e).split("\n")[0].slice(0, 300);
  } finally {
    await context?.close().catch(() => {});
    res.ms = Date.now() - started;
  }
  console.log(`render-guest: ${res.id} ${res.ok ? `${res.widthPx}x${res.heightPx}px` : `FAILED ${res.error}`} in ${res.ms} ms${blocked.length ? ` · blocked ${blocked.length} external request(s): ${blocked.join(" ")}` : ""}`);
  return res;
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(IN, "manifest.json"), "utf8"));
  if (!Array.isArray(manifest)) throw new Error("manifest.json must be an array");
  const { chromium } = await import(PW);
  const importMs = since();
  const executablePath = findBrowser();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--font-render-hinting=none"],
  });
  const launchMs = since() - importMs;
  console.log(`render-guest: node ${process.version} · ${executablePath ?? "playwright default browser"} · chromium ${browser.version()} · import ${importMs} ms · launch ${launchMs} ms`);

  const results = new Array(manifest.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < manifest.length; i = next++) results[i] = await renderOne(browser, manifest[i]);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(CONCURRENCY, manifest.length)) }, worker));
  await browser.close().catch(() => {});

  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(results, null, 2) + "\n");
  fs.writeFileSync(path.join(OUT, "guest.json"), JSON.stringify({ node: process.version, browser: executablePath ?? null, importMs, launchMs, totalMs: since() }) + "\n");
  const failed = results.filter((r) => !r.ok).length;
  console.log(`render-guest: ${results.length - failed}/${results.length} cards rendered in ${since()} ms (guest total)`);
  process.exit(failed ? 3 : 0);
}

main().catch((e) => {
  console.error(`render-guest: ${e?.stack ?? e}`);
  process.exit(2);
});
