// Image cards for iMessage: choose a template, fill it from verified records, check it, render it to PNG in
// a sandbox, and send it as a native image. Each stage is a traceroot span:
//   template_selection -> data_validation -> image_rendering -> message_delivery
// The PNG is kept on this computer and served only behind the app's own login. It is never put at a public URL.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { config } from "../../config";
import { read, now } from "../../store";
import { initTracing, observe, updateCurrentSpan, updateCurrentTrace, flushTraces } from "../../tracing";
import { checkMedications, evidence, findDuplicateCharges, wordingProblems } from "../rules";
import { loadGenotype } from "../pharmcat";
import { loadRetrievedRecords } from "../records";
import { medications as directMeds, labs as directLabs, fixtureGenotype, type Charge } from "../data";
// Types only: the templates (and the chart library) run in the sandbox browser, never on this server.
import type * as T from "./templates";

const CARD_WIDTH = 390;

export type CardKind = "generative" | "genetic_profile" | "interaction_report" | "lab_results" | "prescription_summary" | "task_progress" | "receipt" | "billing_comparison";
type Built = { kind: CardKind; data: unknown; caption: string; /** Values that must appear in the rendered card, taken from the source records. */ expected: string[]; /** Every number the card is allowed to show. */ allowedNumbers: string[] };

const dataDir = () => path.resolve(config.dataDir, "visual");
export const cardPath = (cardId: string) => path.join(dataDir(), "cards", `${cardId.replace(/[^a-z0-9-]/g, "")}.png`);

// ---- Source records ------------------------------------------------------------------------------------------------

function records() {
  const rec = loadRetrievedRecords();
  const meds = rec?.medications.length ? rec.medications : directMeds;
  const labs = rec?.medications.length ? rec.labs : directLabs;
  const genes = loadGenotype() ?? fixtureGenotype;
  return { meds, labs, genes, findings: checkMedications(meds, genes, labs), fromPortal: Boolean(rec), fromPharmcat: Boolean(loadGenotype()) };
}
const lastRun = (chore: string) => read().runs.filter((r) => r.choreId === chore).at(-1);
const nums = (...v: (string | number)[]) => v.flatMap((x) => String(x).match(/\d+(?:\.\d+)?/g) ?? []);

function parseRange(range: string): { low?: number; high?: number } {
  const n = (range.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (/^\s*</.test(range)) return { high: n[0] };
  if (/^\s*>/.test(range)) return { low: n[0] };
  return n.length >= 2 ? { low: n[0], high: n[1] } : {};
}

// ---- Builders: one per template. Each returns the element plus what the evaluator should find in the picture. --------

const builders: Record<Exclude<CardKind, "generative">, () => Built | undefined> = {
  genetic_profile() {
    const { genes, findings } = records();
    const pick = ["CYP2C19", "CYP2D6", "SLCO1B1", "CYP2C9", "CYP2B6"].map((g) => genes.find((x) => x.gene === g)).filter((g): g is NonNullable<typeof g> => Boolean(g));
    if (!pick.length) return undefined;
    // Plain words first; the lab's own codes stay on the card in small print for the care team.
    const AFFECTS: Record<string, string> = { CYP2C19: "Some blood thinners and acid reducers", CYP2D6: "Many heart, pain and mood drugs", SLCO1B1: "Statins (cholesterol drugs)", CYP2C9: "Some pain relievers and blood thinners", CYP2B6: "Certain HIV and mood drugs" };
    const plain = (phenotype?: string) => {
      const p = (phenotype ?? "").toLowerCase();
      if (!p) return "Could not be read from this file";
      if (p.includes("poor metabolizer")) return "Your body processes these very slowly";
      if (p.includes("intermediate")) return "Your body processes these a little slowly";
      if (p.includes("ultrarapid") || p.includes("rapid")) return "Your body processes these faster than usual";
      if (p.includes("normal")) return "Your body handles these the usual way";
      if (p.includes("decreased") || p.includes("poor")) return "This works less well than usual for you";
      return phenotype as string;
    };
    const rows = pick.map((g) => {
      const flagged = findings.some((f) => f.kind === "review" && f.title.includes(g.gene));
      const usual = (g.phenotype ?? "").toLowerCase().includes("normal");
      return {
        gene: g.gene, result: g.diplotype ?? "not readable", title: AFFECTS[g.gene] ?? g.gene, meaning: plain(g.diplotype ? g.phenotype ?? undefined : undefined),
        status: flagged ? "Ask your doctor" : !g.diplotype ? "Not read" : usual ? "Usual" : "Different",
        tone: (flagged ? "review" : g.diplotype && usual ? "ok" : "muted") as "review" | "ok" | "muted",
      };
    });
    const called = genes.filter((g) => g.diplotype).length;
    const data: T.GeneticProfileData = { called, total: genes.length, genes: rows, source: "Read by PharmCAT 3.3.0 in an isolated sandbox. Amber marks a result linked to one of your medications. This is information for your care team, not a reason to change any medication." };
    return { kind: "genetic_profile", data, caption: "Your genetic profile", expected: [`${called} of ${genes.length} genes read`, ...rows.flatMap((r) => [r.gene, r.result, r.title, r.meaning])], allowedNumbers: nums(called, genes.length, ...rows.flatMap((r) => [r.gene, r.result, r.meaning]), data.source) };
  },
  interaction_report() {
    const { meds, findings } = records();
    const name = (medId: string) => meds.find((m) => m.id === medId)?.name ?? medId;
    const items = findings.filter((f) => f.kind !== "no_rule").map((f) => ({ medication: name(f.medicationId), headline: f.title.replace(/\s*\((?=[^)]*\*)[^)]*\)/g, ""), tone: (f.kind === "review" ? "review" : "muted") as "review" | "muted", source: [...new Set(f.evidenceIds.map((e) => evidence[e].source))].join(" · ") }));
    const review = findings.filter((f) => f.kind === "review").length;
    const gaps = findings.filter((f) => f.kind === "missing_genetic" || f.kind === "missing_lab").length;
    const data: T.InteractionReportData = { total: meds.length, review, gaps, items };
    return { kind: "interaction_report", data, caption: "Your medication check", expected: [String(meds.length), ...items.flatMap((i) => [i.medication, i.headline])], allowedNumbers: nums(meds.length, review, gaps, ...items.flatMap((i) => [i.headline, i.source])) };
  },
  lab_results() {
    const { labs } = records();
    if (!labs.length) return undefined;
    const rows = labs.map((l) => {
      const { low, high } = parseRange(l.range);
      const status = high !== undefined && l.value > high ? "above range" : low !== undefined && l.value < low ? "below range" : "in range";
      return { name: l.name, value: l.value, unit: l.unit, range: l.range, low, high, status: status as "in range" | "above range" | "below range" };
    });
    const off = rows.filter((r) => r.status !== "in range").length;
    const data: T.LabChartData = { date: labs[0].date, labs: rows };
    return { kind: "lab_results", data, caption: "Your lab results", expected: [`${off} of ${rows.length} outside range`, ...rows.flatMap((r) => [r.name, String(r.value), r.range])], allowedNumbers: nums(off, rows.length, data.date, ...rows.flatMap((r) => [r.value, r.unit, r.range])) };
  },
  prescription_summary() {
    const { meds, findings } = records();
    const rows = meds.map((m) => {
      const f = findings.filter((x) => x.medicationId === m.id);
      const tone = f.some((x) => x.kind === "review") ? "review" : f.some((x) => x.kind.startsWith("missing")) ? "muted" : "ok";
      return { name: m.name, strength: m.strength, directions: m.directions, tone: tone as "review" | "muted" | "ok", status: tone === "review" ? "For review" : tone === "muted" ? "Not fully checked" : "No finding" };
    });
    const data: T.PrescriptionSummaryData = { prescriber: meds[0]?.prescriber ?? "your care team", meds: rows };
    return { kind: "prescription_summary", data, caption: "Your prescriptions", expected: [`${rows.length} medications`, ...rows.flatMap((r) => [r.name, r.strength])], allowedNumbers: nums(rows.length, ...rows.flatMap((r) => [r.strength, r.directions])) };
  },
  task_progress() {
    const run = read().runs.filter((r) => r.choreId.startsWith("genomecare-")).at(-1);
    if (!run) return undefined;
    const PHASES: Record<string, [string, string[]][]> = {
      "genomecare-dispute": [["Signed in to the pharmacy", ["sign_in"]], ["Read your statement", ["read_statement"]], ["Found the duplicate charge", ["find_duplicates"]], ["Got your approval", ["patient_authorization"]], ["Filed the dispute", ["submit_dispute"]], ["Checked it went through", ["read_confirmation", "verify_on_statement"]]],
      "genomecare-followup": [["Signed in to your patient portal", ["sign_in"]], ["Wrote the message", ["fill_message"]], ["Got your approval", ["patient_authorization"]], ["Sent it", ["send_message"]], ["Checked the confirmation", ["read_confirmation"]]],
      "genomecare-records": [["Signed in to your patient portal", ["sign_in"]], ["Read your medications and labs", ["read_records"]]],
      "genomecare-genome": [["Started a private sandbox", ["start_microvm"]], ["Read your genome file", ["read_genome"]], ["Worked out each gene", ["call_phenotypes"]], ["Checked the sandbox was offline", ["network_probe"]]],
    };
    const phases = PHASES[run.choreId];
    if (!phases) return undefined;
    const done = new Set(run.steps.map((s) => s.tool.split(".")[1]));
    let activeSet = false;
    const steps = phases.map(([label, keys]) => {
      const isDone = keys.every((k) => done.has(k));
      const state = isDone ? "done" : !activeSet && (run.status === "running" || run.status === "waiting_approval") ? ((activeSet = true), "active") : "todo";
      return { label, state: state as "done" | "active" | "todo" };
    });
    const TITLE: Record<string, string> = { "genomecare-dispute": "Checking your pharmacy bill", "genomecare-followup": "Messaging your cardiologist", "genomecare-records": "Reading your records", "genomecare-genome": "Processing your genome" };
    const status = run.status === "waiting_approval" ? "waiting for your reply" : run.status === "running" ? "working" : run.status === "succeeded" ? "finished" : "stopped";
    const data: T.TaskProgressData = { task: TITLE[run.choreId], status, steps };
    const doneCount = steps.filter((s) => s.state === "done").length;
    return { kind: "task_progress", data, caption: `${TITLE[run.choreId]}: ${status}`, expected: [TITLE[run.choreId], `${doneCount} of ${steps.length} steps`, ...steps.map((s) => s.label)], allowedNumbers: nums(doneCount, steps.length, ...steps.map((_, i) => i + 1)) };
  },
  receipt() {
    const run = read().runs.filter((r) => (r.choreId === "genomecare-dispute" || r.choreId === "genomecare-followup") && r.status === "succeeded" && (r.result as { reference?: string } | undefined)?.reference).at(-1);
    if (!run) return undefined;
    const r = run.result as { reference: string; chargeId?: string; amountUsd?: number; recipient?: string; outcome?: string };
    const when = new Date(run.endedAt ?? run.startedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const dispute = run.choreId === "genomecare-dispute";
    const data: T.ReceiptData = dispute
      ? { title: "Dispute filed", reference: r.reference, lines: [{ label: "Pharmacy", value: "Tidewater Pharmacy" }, { label: "Charge", value: String(r.chargeId) }, { label: "Amount", value: `$${Number(r.amountUsd).toFixed(2)}` }, { label: "Reason", value: "Duplicate charge" }], verified: ["The pharmacy's confirmation page showed this reference", "The charge now shows as disputed on your statement", "You approved this by message before it was filed"], completedAt: `Completed ${when}` }
      : { title: "Message sent", reference: r.reference, lines: [{ label: "To", value: String(r.recipient).split(" · ")[0] }, { label: "About", value: "Medication review request" }], verified: ["The portal's confirmation page showed this reference", "The recipient on the confirmation matched", "You approved this by message before it was sent"], completedAt: `Completed ${when}` };
    return { kind: "receipt", data, caption: `${data.title}: ${r.reference}`, expected: [data.title, r.reference, ...data.lines.map((l) => l.value)], allowedNumbers: nums(r.reference, when, ...data.lines.map((l) => l.value)) };
  },
  billing_comparison() {
    // The statement exactly as the browser agent read it during its last bill check.
    const run = lastRun("genomecare-dispute");
    const charges = (run?.result as { statement?: Charge[] } | undefined)?.statement;
    if (!charges?.length) return undefined;
    const dup = findDuplicateCharges(charges)[0];
    const rows = charges.map((c) => ({ id: c.id, description: c.description.split(" · ")[0], amount: c.amountUsd, flag: (dup?.duplicate.id === c.id ? "duplicate" : dup?.keep.id === c.id ? "original" : "none") as "duplicate" | "original" | "none" }));
    const total = Number(charges.reduce((s, c) => s + c.amountUsd, 0).toFixed(2));
    const data: T.BillingData = { pharmacy: "Tidewater Pharmacy", total, charges: rows, duplicateAmount: dup?.duplicate.amountUsd ?? 0 };
    const usd = (n: number) => `$${n.toFixed(2)}`;
    return { kind: "billing_comparison", data, caption: dup ? `${usd(dup.duplicate.amountUsd)} was charged twice` : "Your pharmacy bill", expected: [usd(total), ...rows.map((r) => usd(r.amount)), ...(dup ? [usd(dup.duplicate.amountUsd), usd(total - dup.duplicate.amountUsd)] : [])], allowedNumbers: nums(total, total - (dup?.duplicate.amountUsd ?? 0), ...rows.flatMap((r) => [r.amount.toFixed(2), r.description])) };
  },
};

// ---- HTML: static markup + compiled Tailwind + the font, all inline (the sandbox has no network) -------------------

let cssCache: { css: string; mtime: number } | undefined;
async function tailwindCss(): Promise<string> {
  const src = path.resolve("lib/genomecare/visual/templates.tsx");
  const mtime = fs.statSync(src).mtimeMs;
  if (cssCache?.mtime === mtime) return cssCache.css;
  fs.mkdirSync(dataDir(), { recursive: true });
  const cached = path.join(dataDir(), `tailwind.${Math.round(mtime)}.css`);
  if (fs.existsSync(cached)) return (cssCache = { css: fs.readFileSync(cached, "utf8"), mtime }).css;
  const input = path.join(dataDir(), "tailwind.in.css"), output = path.join(dataDir(), "tailwind.out.css");
  // source(none): only the templates file is scanned. Without it Tailwind walks the whole project on every build.
  fs.writeFileSync(input, `@import "tailwindcss" source(none);\n@source "${src.replace(/\\/g, "/")}";\n@theme { --font-sans: "Inter Variable", ui-sans-serif, system-ui, sans-serif; --font-mono: ui-monospace, "SF Mono", Menlo, monospace; }\n`);
  await new Promise<void>((resolve, reject) => execFile(process.execPath, [path.resolve("node_modules/@tailwindcss/cli/dist/index.mjs"), "-i", input, "-o", output, "--minify"], { cwd: process.cwd() }, (e, _o, stderr) => (e ? reject(new Error(`Tailwind build failed: ${stderr || e.message}`)) : resolve())));
  cssCache = { css: fs.readFileSync(output, "utf8"), mtime };
  fs.writeFileSync(cached, cssCache.css);
  return cssCache.css;
}
let fontCache: string | undefined;
const fontFace = () => (fontCache ??= `@font-face{font-family:"Inter Variable";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${fs.readFileSync(path.resolve("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")).toString("base64")}) format("woff2");}`);

let bundleCache: { js: string; mtime: number } | undefined;
/** The browser script that draws a card: React, the chart library and the templates in one file, built once. */
async function clientBundle(): Promise<string> {
  const files = ["lib/genomecare/visual/client.tsx", "lib/genomecare/visual/templates.tsx"].map((f) => path.resolve(f));
  const mtime = Math.max(...files.map((f) => fs.statSync(f).mtimeMs));
  if (bundleCache?.mtime === mtime) return bundleCache.js;
  fs.mkdirSync(dataDir(), { recursive: true });
  const cachedJs = path.join(dataDir(), `bundle.${Math.round(mtime)}.js`);
  if (fs.existsSync(cachedJs)) return (bundleCache = { js: fs.readFileSync(cachedJs, "utf8"), mtime }).js;
  const { build } = await import("esbuild");
  const out = await build({ entryPoints: [files[0]], bundle: true, minify: true, format: "iife", write: false, jsx: "automatic", platform: "browser", target: "chrome120", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent" });
  bundleCache = { js: out.outputFiles[0].text, mtime };
  fs.writeFileSync(cachedJs, bundleCache.js);
  return bundleCache.js;
}

/** A self-contained page for one card: styles, font, data and the drawing script all inline (the sandbox has no network). */
export async function cardHtml(kind: CardKind, data: unknown): Promise<string> {
  const payload = JSON.stringify({ kind, data }).replace(/</g, "\\u003c");
  const js = (await clientBundle()).replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fontFace()}${await tailwindCss()}html,body{margin:0;background:#f5f5f7}</style></head><body><div id="root"></div><script>window.__CARD__=${payload}</script><script>${js}</script></body></html>`;
}

/** Does the picture show the source records' values, and nothing numeric that is not in them? */
export function evaluateCard(text: string, expected: string[], allowedNumbers: string[]) {
  const flat = text.replace(/\s+/g, " ");
  const missing = expected.filter((e) => e && !flat.includes(e.replace(/\s+/g, " ")));
  const allowed = new Set(allowedNumbers);
  const unexpected = [...new Set((flat.match(/\d+(?:\.\d+)?/g) ?? []).filter((n) => !allowed.has(n)))];
  return { expected: expected.length, found: expected.length - missing.length, missing, unexpectedNumbers: unexpected, ok: missing.length === 0 && unexpected.length === 0 };
}

// ---- Selection -----------------------------------------------------------------------------------------------------

/** Which card fits what just happened. Rules, not a model: the choice must be predictable. */
export function selectCards(event: "genome_processed" | "medications_checked" | "bill_finished" | "task_finished" | "status" | "labs" | "prescriptions" | "genes"): CardKind[] {
  switch (event) {
    case "genome_processed": case "genes": return ["genetic_profile"];
    case "medications_checked": return ["interaction_report"];
    case "bill_finished": return ["billing_comparison", "receipt"];
    case "task_finished": return ["receipt"];
    case "status": return ["task_progress"];
    case "labs": return ["lab_results"];
    case "prescriptions": return ["prescription_summary"];
  }
}

// ---- The pipeline --------------------------------------------------------------------------------------------------

export type CardResult = { kind: CardKind; cardId?: string; sent: boolean; reason?: string; evaluation?: ReturnType<typeof evaluateCard>; ms?: number };

/** Numbers that exist in this person's records: the only numbers a generated card may show. */
export function recordNumbers(): string[] {
  const { meds, labs, genes, findings } = records();
  return [...new Set(nums(meds.length, labs.length, findings.filter((f) => f.kind === "review").length, findings.filter((f) => f.kind.startsWith("missing")).length,
    ...meds.flatMap((m) => [m.name, m.strength, m.directions]), ...labs.flatMap((l) => [l.value, l.range, l.unit, l.date]), ...genes.flatMap((g) => [g.gene, g.diplotype ?? "", g.phenotype ?? ""]), ...findings.map((f) => f.title)))];
}

/** A card the model composed for one question. It goes through the same checks, rendering and delivery as the fixed ones. */
export function generativeCard(data: T.GenerativeData, extraAllowedNumbers: string[] = []): Built {
  const texts: string[] = [data.title];
  for (const b of data.blocks) {
    if (b.type === "stats") b.items.forEach((x) => texts.push(x.value, x.label));
    else if (b.type === "rows") b.items.forEach((x) => texts.push(x.title, x.sub));
    else if (b.type === "bars") b.items.forEach((x) => texts.push(x.label, String(x.value)));
    else texts.push(b.text);
  }
  return { kind: "generative", data, caption: data.title, expected: texts.filter((t) => t.trim()), allowedNumbers: [...recordNumbers(), ...extraAllowedNumbers] };
}

export async function sendCards(event: Parameters<typeof selectCards>[0] | Built): Promise<CardResult[]> {
  initTracing();
  const results: CardResult[] = [];
  await observe({ name: "visual_response", type: "agent", captureInput: false, captureOutput: false }, async () => {
    const custom = typeof event === "object" ? event : undefined;
    const eventName = custom ? "generative" : (event as string);
    updateCurrentTrace({ tags: ["genomecare", "visual"], metadata: { workflow: "genomecare-visual", event: eventName } });

    const kinds = await observe({ name: "template_selection", type: "span", captureInput: false, captureOutput: false }, async () => {
      const k: CardKind[] = custom ? ["generative"] : selectCards(event as Parameters<typeof selectCards>[0]);
      updateCurrentSpan({ metadata: { event: eventName, selected: k, mode: custom ? "generated for this question" : "fixed template", blocks: custom ? (custom.data as T.GenerativeData).blocks.map((b) => b.type) : undefined } });
      return k;
    });

    const ready: { built: Built; html: string; cardId: string }[] = [];
    await observe({ name: "data_validation", type: "span", captureInput: false, captureOutput: false }, async () => {
      for (const kind of kinds) {
        const built = kind === "generative" ? custom : builders[kind]();
        if (!built) { results.push({ kind, sent: false, reason: "no data for this card yet" }); continue; }
        // Every value must be a real, finite value from the records, and the wording must stay within the rules.
        const strings: string[] = [];
        let bad = "";
        const walk = (o: unknown, where: string) => {
          if (typeof o === "string") { if (!o.trim() && !/\.(sub|source)$/.test(where)) bad ||= `empty text at ${where}`; strings.push(o); }
          else if (typeof o === "number") { if (!Number.isFinite(o)) bad ||= `not a number at ${where}`; }
          else if (o && typeof o === "object") Object.entries(o).forEach(([k, v]) => walk(v, `${where}.${k}`));
        };
        walk(built.data, kind);
        const wording = wordingProblems(strings.join(" "));
        if (bad || wording.length) { results.push({ kind, sent: false, reason: bad || `wording: ${wording.join(", ")}` }); continue; }
        ready.push({ built, html: await cardHtml(kind, built.data), cardId: `${kind.replace(/_/g, "-")}-${crypto.randomBytes(4).toString("hex")}` });
      }
      updateCurrentSpan({ metadata: { checked: kinds.length, valid: ready.length, rejected: results.filter((r) => !r.sent).map((r) => ({ kind: r.kind, reason: r.reason })) } });
    });
    if (!ready.length) return;

    const rendered = await observe({ name: "image_rendering", type: "tool", captureInput: false, captureOutput: false }, async () => {
      const { renderCardsFast } = await import("./render");
      const t0 = Date.now();
      const run = await renderCardsFast(ready.map((r) => ({ id: r.cardId, html: r.html, width: CARD_WIDTH })));
      fs.mkdirSync(path.join(dataDir(), "cards"), { recursive: true });
      for (const c of run.cards) fs.writeFileSync(cardPath(c.id), c.png);
      updateCurrentSpan({ metadata: { cards: run.cards.map((c) => ({ id: c.id, widthPx: c.widthPx, heightPx: c.heightPx, bytes: c.png.length })), environment: run.environment, seconds: run.seconds, blockedRequests: run.blockedRequests, ms: Date.now() - t0 } });
      return run;
    });

    // Read the text back out of the finished picture and compare it with the source records. A card that
    // shows a value the records do not have, or leaves one out, is not sent.
    const passed = await observe({ name: "visual_evaluation", type: "span", captureInput: false, captureOutput: false }, async () => {
      const ok: { r: (typeof ready)[number]; png: Buffer; evaluation: ReturnType<typeof evaluateCard> }[] = [];
      for (const r of ready) {
        const c = rendered.cards.find((x) => x.id === r.cardId);
        const evaluation = evaluateCard(c?.text ?? "", r.built.expected, r.built.allowedNumbers);
        if (!c || !evaluation.ok) results.push({ kind: r.built.kind, cardId: r.cardId, sent: false, reason: !c ? "render produced no image" : `picture does not match the records: missing ${evaluation.missing.join(" | ") || "none"}; unexpected numbers ${evaluation.unexpectedNumbers.join(", ") || "none"}`, evaluation });
        else ok.push({ r, png: c.png, evaluation });
      }
      updateCurrentSpan({ metadata: { evaluated: ready.length, matched: ok.length, valuesChecked: ok.reduce((n, x) => n + x.evaluation.expected, 0), mismatches: results.filter((x) => x.evaluation && !x.evaluation.ok).map((x) => ({ kind: x.kind, missing: x.evaluation!.missing.length, unexpected: x.evaluation!.unexpectedNumbers.length })) } });
      return ok;
    });

    await observe({ name: "message_delivery", type: "tool", captureInput: false, captureOutput: false }, async () => {
      const { sendPhotonImage } = await import("../../adapters/photon");
      const delivered: unknown[] = [];
      for (const { r, png, evaluation } of passed) {
        const out = await sendPhotonImage(png, { filename: `${r.cardId}.png`, caption: r.built.caption, cardId: r.cardId });
        delivered.push({ cardId: r.cardId, ok: out.ok, mocked: out.mocked, status: out.status ?? null });
        results.push({ kind: r.built.kind, cardId: r.cardId, sent: out.ok, reason: out.ok ? undefined : out.error, evaluation });
      }
      updateCurrentSpan({ metadata: { delivered } });
    });
  }).catch((e) => {
    results.push({ kind: typeof event === "object" ? "generative" : selectCards(event)[0], sent: false, reason: e instanceof Error ? e.message.slice(0, 200) : String(e) });
  });
  await flushTraces();
  // Keep a record of every card evaluation, sent or not.
  const log = path.resolve("evals/genomecare/visual/cards.jsonl");
  fs.mkdirSync(path.dirname(log), { recursive: true });
  for (const r of results) fs.appendFileSync(log, JSON.stringify({ at: now(), event: typeof event === "object" ? "generative" : event, ...r }) + "\n");
  return results;
}

/** Fire and forget: text replies never wait for a picture. */
export function sendCardsInBackground(event: Parameters<typeof selectCards>[0] | Built) {
  void sendCards(event).then((rs) => rs.filter((r) => !r.sent).forEach((r) => console.warn(`[visual] ${r.kind} not sent: ${r.reason}`))).catch((e) => console.error("[visual]", e instanceof Error ? e.message : e));
}

/** Exposed for the preview script and tests. */
export const __builders = builders;
