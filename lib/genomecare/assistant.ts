// The phone is the product. This is the agent you text: it answers in plain words, asks before it acts,
// and reports back. Everything it says about medications comes from the deterministic findings; the
// language model is used only to work out what a free-form message is asking for.
import { generateText, Output } from "ai";
import { z } from "zod";
import { model } from "../llm";
import { read, update, id, now, type Run } from "../store";
import { config } from "../config";
import { decide } from "../trust/approvals";
import { sendPhoton } from "../adapters/photon";
import { runDispute } from "./dispute";
import { runFollowup, buildReviewRequest } from "./followup";
import { retrieveRecords, loadRetrievedRecords } from "./records";
import { resetKey } from "../sim/store";
import fs from "node:fs";
import path from "node:path";
import { checkMedications, wordingProblems } from "./rules";
import { loadGenotype } from "./pharmcat";
import { runGenome } from "./genome-run";
import { answerHealthQuestion, fixedSafetyReply } from "./buddy";
import { sendCardsInBackground, generativeCard } from "./visual/cards";
import { medications as directMeds, labs as directLabs, fixtureGenotype } from "./data";

export type Channel = "photon" | "console";
const INTENTS = ["greet", "medications", "genome", "doctor", "bill", "yes", "no", "status", "help", "question"] as const;
type Intent = (typeof INTENTS)[number];

/** Say something to the user. When a phone is connected every message goes there, wherever the request was typed. */
async function say(text: string, channel: Channel) {
  const bad = wordingProblems(text);
  if (bad.length) throw new Error(`Assistant message breaks the wording rules: ${bad.join(", ")}`);
  if (outcomeChannel(channel) === "photon") return sendPhoton(text);
  update((db) => void db.messages.push({ id: id("msg"), channel: "console", direction: "out", text, at: now() }));
}

/** Results and questions always reach the phone when one is connected, wherever the request was typed. */
const outcomeChannel = (channel: Channel): Channel => (!config.photon.mock && read().photonSpace?.spaceId ? "photon" : channel);

const HELP = "Here is what I can do:\n\n• GENOME: process your genome file in a private sandbox\n• MEDS: check your medications against your genome and records\n• DOCTOR: ask your cardiologist to review anything I flag\n• BILL: check your pharmacy bill for mistakes\n• STATUS: what I am working on\n\nYou can also just ask me things, or send a photo of a meal: I answer using your medications, gene results and labs.\n\nI always ask before I send or file anything.";

/** Only short, unmistakable commands are matched here. Anything conversational goes to the model, then the buddy. */
function quickIntent(text: string): Intent | undefined {
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (/^(yes|y|yep|yeah|ok|okay|sure|approve|send it|go ahead|do it)$/.test(t)) return "yes";
  if (/^(no|n|nope|don'?t|stop|cancel|deny)$/.test(t)) return "no";
  if (/^(hi|hey|hello|start|yo)$/.test(t)) return "greet";
  if (/^(help|menu|options|\?|what can you do)$/.test(t)) return "help";
  if (/^(status|progress|any update|update)$/.test(t)) return "status";
  if (/^(genome|(please )?(process|run|read|analy[sz]e)\b.{0,20}\b(genome|dna|genes?|pharmcat))$/.test(t)) return "genome";
  if (/^(meds|(please )?(check|review)\b.{0,12}\b(meds|medications?|medicines?|prescriptions?))$/.test(t)) return "medications";
  if (/^(doctor|(please )?(ask|message|contact)\b.{0,12}\b(doctor|cardiologist|care team))$/.test(t)) return "doctor";
  if (/^(bill|(please )?(check|review|dispute)\b.{0,12}\b(bill|charges?|statement|pharmacy bill))$/.test(t)) return "bill";
  return undefined;
}

/** "Show my labs" and friends: a request for one of the picture cards. */
function cardRequest(text: string): "labs" | "prescriptions" | "genes" | undefined {
  const t = text.trim().toLowerCase().replace(/[.!?]+$/, "");
  if (!/^(show|send|see|view|give|what are|what'?s|my|labs?|genes?|genetic|prescriptions?|medication list)\b/.test(t) || t.length > 60) return undefined;
  if (/\b(labs?|lab results?|blood (work|tests?)|test results?)\b/.test(t)) return "labs";
  if (/\b(genes?|genetic (profile|results?)|dna results?)\b/.test(t)) return "genes";
  if (/\b(prescriptions?|medication list|list of (my )?(meds|medications)|what (meds|medications) am i (on|taking))\b/.test(t)) return "prescriptions";
  return undefined;
}

/** Free-form messages: ask the model which of our fixed intents this is. It never writes the reply. */
async function modelIntent(text: string): Promise<Intent> {
  try {
    const { output } = await generateText({
      model: model(),
      output: Output.object({ schema: z.object({ intent: z.enum(INTENTS) }) }),
      prompt: `A patient texted their health assistant. Classify the message into exactly one intent.\n- question: asks a question or wants advice (food, exercise, sleep, their records, their medications, their results), or shares how they feel. This is the default for anything conversational.\n- medications: an instruction to run the full medication check now\n- genome: an instruction to process their genome file now\n- doctor: an instruction to contact their doctor or care team now\n- bill: an instruction to check or dispute their pharmacy bill now\n- status: asks what the assistant is working on\n- yes / no: answers a pending question\n- greet: only a greeting\n- help: asks what the assistant can do\n\nMessage: ${JSON.stringify(text.slice(0, 400))}`,
    });
    return output.intent;
  } catch {
    return "question";
  }
}

const liveRun = () => read().runs.find((r) => r.choreId.startsWith("genomecare-") && (r.status === "running" || r.status === "waiting_approval"));
const pendingApproval = () => read().approvals.find((a) => a.status === "pending");

function currentFindings() {
  const rec = loadRetrievedRecords();
  const meds = rec?.medications.length ? rec.medications : directMeds;
  const labs = rec?.medications.length ? rec.labs : directLabs;
  return { meds, findings: checkMedications(meds, loadGenotype() ?? fixtureGenotype, labs), connected: Boolean(rec) };
}

/** Sign in to the patient portal and read the records, recorded as a run so the live screen can show it. */
async function connectRecords(): Promise<boolean> {
  const run: Run = { id: id("run"), userId: "me", choreId: "genomecare-records", status: "running", steps: [], startedAt: now() };
  update((db) => void db.runs.push(run));
  const patch = (p: Partial<Run>) => update((db) => void Object.assign(db.runs.find((r) => r.id === run.id)!, p));
  try {
    const rec = await retrieveRecords({ onStart: (viewerUrl) => patch({ viewerUrl }) });
    patch({
      status: "succeeded", traceId: rec.traceId, endedAt: now(),
      steps: rec.steps.map((s) => ({ at: now(), tool: `browser.${s.step}`, input: {}, output: s.note ?? (s.ok ? "ok" : "failed") })),
      summary: `Retrieved ${rec.medications.length} medications and ${rec.labs.length} lab results from the patient portal.`,
      result: { outcome: "records_retrieved", ms: rec.ms, toolCalls: rec.steps.length },
    });
    return true;
  } catch (e) {
    patch({ status: "failed", endedAt: now(), error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    return false;
  }
}

async function checkMedicationsFlow(channel: Channel) {
  if (!loadRetrievedRecords()) {
    await say("Let me sign in to your patient portal and read your records. One moment.", channel);
    if (!(await connectRecords())) return say("I could not reach your patient portal just now. Please try again in a minute.", channel);
  }
  const { meds, findings } = currentFindings();
  const review = findings.filter((f) => f.kind === "review");
  const gaps = findings.filter((f) => f.kind === "missing_genetic" || f.kind === "missing_lab");
  const lines = [`I checked your ${meds.length} medications against your genome and your records.`];
  if (review.length) lines.push(`${review.length} ${review.length === 1 ? "needs" : "need"} your doctor's review:\n${review.map((f) => `• ${f.title}`).join("\n")}`);
  else lines.push("None of my rules flagged anything for your doctor to review.");
  if (gaps.length) lines.push(`I could not fully check ${gaps.length}:\n${gaps.map((f) => `• ${f.title}`).join("\n")}`);
  lines.push(review.length ? "Reply DOCTOR and I will ask your cardiologist to review these. Reply BILL to check your pharmacy bill." : "Reply BILL to check your pharmacy bill.");
  sendCardsInBackground("medications_checked");
  lines.push("These are flags from published guidance for a professional to look at. Please keep taking your medications as prescribed unless your care team tells you otherwise.");
  return say(lines.join("\n\n"), channel);
}

async function genomeFlow(channel: Channel) {
  await say("On it. I am starting an isolated sandbox with no internet access and running PharmCAT on your genome file. This takes about 25 seconds.", channel);
  const run = await runGenome();
  if (run.status !== "succeeded") return say("I could not process your genome just now. Nothing changed. Please try again in a minute.", channel);
  const cyp = (loadGenotype() ?? []).find((g) => g.gene === "CYP2C19");
  sendCardsInBackground("genome_processed");
  return say(`Done. ${run.summary}${cyp?.diplotype ? ` For example, your CYP2C19 result is ${cyp.diplotype} (${cyp.phenotype}).` : ""}\n\nReply MEDS and I will check your medications against these results.`, channel);
}

async function doctorFlow(channel: Channel) {
  if (!buildReviewRequest()) return say("Nothing is flagged for your doctor right now, so there is nothing to send.", channel);
  await say("On it. I am signing in to your patient portal now and drafting a message to your cardiologist. I will show you what it says and ask before I send it.", channel);
  const run = await runFollowup();
  const r = (run.result ?? {}) as { outcome?: string; reference?: string; recipient?: string };
  if (r.outcome === "message_sent") sendCardsInBackground("task_finished");
  if (r.outcome === "message_sent") return say(`Sent. ${String(r.recipient).split(" · ")[0]}'s office received your review request. Reference ${r.reference}.`, outcomeChannel(channel));
  if (r.outcome === "not_authorized") return say("Okay, I did not send anything.", outcomeChannel(channel));
  return say("I could not send the message. Nothing was sent. Please try again in a minute.", outcomeChannel(channel));
}

async function billFlow(channel: Channel) {
  await say("On it. I am signing in to your pharmacy account now and will go through every charge on your statement. This takes about 15 seconds.", channel);
  const run = await runDispute();
  const r = (run.result ?? {}) as { outcome?: string; reference?: string; amountUsd?: number };
  if (r.outcome === "dispute_filed") sendCardsInBackground("bill_finished");
  if (r.outcome === "dispute_filed") return say(`Done. I filed a dispute for the duplicate $${Number(r.amountUsd).toFixed(2)} charge. Reference ${r.reference}. I checked the statement afterwards and the charge now shows as disputed.`, outcomeChannel(channel));
  if (r.outcome === "no_dispute_needed") return say("I went through your pharmacy statement and every charge looks distinct. Nothing to dispute.", outcomeChannel(channel));
  if (r.outcome === "already_disputed") return say("There is a duplicate charge on your statement, and a dispute for it is already open. I did not file another one.", outcomeChannel(channel));
  if (r.outcome === "not_authorized") return say("Okay, I did not file anything.", outcomeChannel(channel));
  return say("I could not finish checking your pharmacy bill. Nothing was filed. Please try again in a minute.", outcomeChannel(channel));
}

/** A buddy answer: the text first, then a picture card if the model composed one and it passes the checks. */
async function answerAsBuddy(text: string, channel: Channel, image?: string) {
  const a = await answerHealthQuestion(text, image);
  await say(a.text, channel);
  // Numbers in the person's own message may appear on the card; numbers read from a photo may not.
  if (a.card) sendCardsInBackground(generativeCard(a.card, text.match(/\d+(?:\.\d+)?/g) ?? []));
}

/** Handle one message from the user. Long work continues in the background; replies arrive as it progresses. */
export async function handleUserMessage(text: string, channel: Channel, image?: string): Promise<void> {
  if (channel === "console") update((db) => void db.messages.push({ id: id("msg"), channel: "console", direction: "in", text: image ? `[Photo] ${text}`.trim() : text, at: now() }));
  // Safety first: these fixed replies are sent before anything else is considered, and no model sees the message.
  const fixed = fixedSafetyReply(text);
  if (fixed) return say(fixed.text, channel);
  // A photo is always a question for the buddy ("can I eat this?").
  if (image) return answerAsBuddy(text, channel, image);
  const card = cardRequest(text);
  if (card) {
    sendCardsInBackground(card);
    return say(card === "labs" ? "Here are your latest lab results. The picture is on its way." : card === "genes" ? "Here is your genetic profile. The picture is on its way." : "Here are your prescriptions. The picture is on its way.", channel);
  }
  const quick = quickIntent(text);
  const intent = quick ?? (await modelIntent(text));
  const approval = pendingApproval();

  if (intent === "yes" || intent === "no") {
    if (!approval) {
      // A second "yes" right after the first (for example from the phone and the console) needs no reply.
      const recent = read().approvals.some((a) => a.decidedAt && Date.now() - Date.parse(a.decidedAt) < 120_000);
      return recent ? undefined : say("Nothing is waiting for your answer right now.", channel);
    }
    decide(approval.id, intent === "yes", channel === "photon" ? "phone" : "console");
    const isMessage = /review request|message/i.test(approval.action);
    if (intent === "no") return say(isMessage ? "Okay. I will not send the message." : "Okay. I will not file the dispute.", channel);
    return say(isMessage ? `Okay. Sending it to ${approval.payee.split(" · ")[0]} now. I will text you the confirmation in a few seconds.` : `Okay. Filing the dispute with ${approval.payee} now, then I will check your statement to make sure it went through. I will text you the reference in a few seconds.`, channel);
  }
  if (approval && intent !== "question" && intent !== "help") return say("I am waiting for your answer to my last question. Reply YES or NO.", channel);
  if (intent === "status") {
    const r = read().runs.filter((x) => x.choreId.startsWith("genomecare-")).at(-1);
    sendCardsInBackground("status");
    return say(liveRun() ? "I am working on it now. I will text you when I am done or need your answer." : r?.summary ? `Last thing I did: ${r.summary}` : "I am not working on anything right now.", channel);
  }
  if (liveRun() && (intent === "doctor" || intent === "bill" || intent === "medications" || intent === "genome")) return say("I am still finishing the last thing you asked for. I will text you when it is done.", channel);

  const background = (p: Promise<unknown>) => void p.catch((e) => console.error("[assistant]", e instanceof Error ? e.message : e));
  if (intent === "genome") return background(genomeFlow(channel));
  if (intent === "medications") return background(checkMedicationsFlow(channel));
  if (intent === "doctor") return background(doctorFlow(channel));
  if (intent === "bill") return background(billFlow(channel));
  if (intent === "greet") return say(`Hi, I am your GenomeCare assistant.\n\n${HELP}`, channel);
  if (intent === "help") return say(HELP, channel);
  // Everything else is a question for the health buddy.
  return answerAsBuddy(text, channel);
}

/** The walkthrough, one step per click: genome, records, medication check, doctor, bill. Each step is unchanged; it only waits to be started. */
const DEMO_ORDER = ["genome", "records", "medications", "doctor", "bill"] as const;
export type DemoState = { active: boolean; startedAt: string; stage: "" | "genome" | "records" | "medications" | "doctor" | "bill" | "done" | "stopped"; next: number };
const demoHolder = globalThis as { __gcDemo?: DemoState };
export const demoState = (): DemoState => {
  const d = (demoHolder.__gcDemo ??= { active: false, startedAt: "", stage: "", next: 0 });
  d.next ??= 0;
  return d;
};

/** Run the next step of the walkthrough, and only that step. */
export function startDemo(): { ok: boolean; reason?: string } {
  const d = demoState();
  if (d.active) return { ok: false, reason: "This step is still running." };
  if (liveRun() || pendingApproval()) return { ok: false, reason: "The agent is busy. Let it finish first." };
  if (d.next === 0 || d.next >= DEMO_ORDER.length || d.stage === "stopped") {
    // Start from a clean slate so every step visibly happens: records disconnected, no dispute or message on file.
    fs.rmSync(path.resolve(config.dataDir, "records.json"), { force: true });
    fs.rmSync(path.resolve(config.dataDir, "sim-messages.json"), { force: true });
    resetKey();
    Object.assign(d, { startedAt: now(), next: 0 });
  }
  const step = DEMO_ORDER[d.next];
  Object.assign(d, { active: true, stage: step });
  const channel: Channel = "console";
  void (async () => {
    try {
      if (step === "genome") await genomeFlow(channel);
      else if (step === "records") {
        await say("Next, your records. Signing in to your patient portal now.", channel);
        if (!(await connectRecords())) throw new Error("portal");
      } else if (step === "medications") await checkMedicationsFlow(channel);
      else if (step === "doctor") await doctorFlow(channel);
      else await billFlow(channel);
      d.next += 1;
      if (d.next >= DEMO_ORDER.length) d.stage = "done";
    } catch (e) {
      d.stage = "stopped";
      console.error("[demo]", e instanceof Error ? e.message : e);
      await say("I had to stop that step part way. Nothing was sent or filed without your yes.", channel).catch(() => {});
    } finally {
      d.active = false;
    }
  })();
  return { ok: true };
}
