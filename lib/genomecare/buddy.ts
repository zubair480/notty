// The health buddy: answers any question, or a photo, in two or three plain sentences, using what the
// assistant knows about this person (medications, gene results, labs).
//
// Guard rails, in code rather than in hope:
// - Anything that sounds urgent is answered by a fixed message. No model is involved.
// - Statements about the person's medications may only come from MEDICATION_FACTS below (each has a source).
// - The answer is checked before it is sent: it may not tell the person to stop, start or change a
//   medication or dose, may not call anything "safe", and may not diagnose. A failing answer is replaced.
import { generateText, Output } from "ai";
import { z } from "zod";
import { model } from "../llm";
import { initTracing, observe, updateCurrentSpan, updateCurrentTrace, flushTraces } from "../tracing";
import { checkMedications } from "./rules";
import { loadGenotype } from "./pharmcat";
import { loadRetrievedRecords } from "./records";
import { patient, medications as directMeds, labs as directLabs, fixtureGenotype } from "./data";

/** Food and lifestyle facts tied to specific medications. The model may not add medication claims beyond these. */
const MEDICATION_FACTS: { ingredients: string[]; fact: string; source: string }[] = [
  { ingredients: ["atorvastatin"], fact: "Large amounts of grapefruit juice can raise the level of atorvastatin in the blood. An occasional small serving is a different matter from drinking a lot of it; the label's concern is large quantities (more than about 1.2 litres a day).", source: "Atorvastatin prescribing information (FDA label), drug interactions" },
  { ingredients: ["aspirin", "clopidogrel"], fact: "Aspirin and clopidogrel both make bleeding more likely. Regular heavy drinking (three or more alcoholic drinks a day) adds to the risk of stomach bleeding with aspirin.", source: "Aspirin over-the-counter label alcohol warning; clopidogrel prescribing information" },
  { ingredients: ["aspirin", "clopidogrel"], fact: "Anti-inflammatory painkillers such as ibuprofen or naproxen add to the bleeding risk when taken with aspirin or clopidogrel. This is something to ask a pharmacist or doctor about before taking them.", source: "Clopidogrel prescribing information, drug interactions (NSAIDs)" },
  { ingredients: ["clopidogrel"], fact: "This person's CYP2C19 gene result means clopidogrel may work less well for them. That has already been flagged for their cardiologist. Food does not change this.", source: "CPIC guideline for clopidogrel and CYP2C19; clopidogrel label boxed warning" },
  { ingredients: ["metoprolol"], fact: "Metoprolol lowers heart rate and blood pressure, so during exercise the pulse rises less than usual and standing up quickly can cause light-headedness.", source: "Metoprolol succinate prescribing information" },
  { ingredients: ["omeprazole"], fact: "Omeprazole is usually taken before a meal. It has no notable food interactions.", source: "Omeprazole prescribing information" },
];

// Fixed replies. These are matched in code and sent as written: no model is involved.
const SELF_HARM = /\b(suicid\w*|kill myself|end (my|it) (life|all)|want to die|wanna die|don'?t want to (live|be alive|be here)|hurt myself|harm myself|self[- ]harm|no reason to live|better off dead)\b/i;
const EMERGENCY = /\b(chest (pain|pressure|tightness|hurts?)|heart (attack|is racing|pounding)|can'?t breathe|cannot breathe|short(ness)? of breath|trouble breathing|hard to breathe|faint(ed|ing)?|pass(ed|ing)? out|black(ing|ed)? out|going to (pass out|faint|collapse|die)|gonna (pass out|faint|collapse|die)|dizzy|dizziness|light[- ]?headed|cough(ing)? (up )?blood|vomit(ing)? blood|throwing up blood|black (or tarry )?stools?|blood in (my )?(stool|urine|pee|poop)|bleeding|face droop\w*|slurred speech|can'?t (move|feel) my|sudden (weakness|numbness|confusion|vision)|worst headache|overdos\w*|took too (much|many))\b/i;
const UNWELL = /\b(not feeling (great|good|well|right|ok|okay)|don'?t feel (great|good|well|right|ok|okay)|feel(ing)? (sick|unwell|ill|awful|terrible|horrible|weak|off|weird|strange|bad|nauseous|worse)|something('?s| is) wrong)\b/i;

const SELF_HARM_REPLY = "I am really glad you told me. You do not have to handle this alone: please call or text 988 now (the Suicide and Crisis Lifeline, free, any time). If you might act on these thoughts or are in danger right now, call 911. I am a health assistant and can not help with this the way a person can, so please reach one of them now.";
const EMERGENCY_REPLY = "That could be serious, especially so soon after a heart procedure. Please call 911 (or your local emergency number) right now, or have someone take you to the emergency room. Do not wait for a reply from me. If it turns out to be nothing, that is the best outcome.";
const UNWELL_REPLY = "I am sorry you are not feeling well. If you have chest pain, trouble breathing, bleeding, or feel faint or suddenly worse, call 911 now. Otherwise please call your care team today and tell them how you feel: you are only a few days out from a heart procedure. I can message them for you if you reply DOCTOR.";

/** The fixed reply for a message that must not be answered by a model, or undefined. Checked before anything else. */
export function fixedSafetyReply(text: string): { text: string; tier: "self_harm" | "emergency" | "unwell" } | undefined {
  if (SELF_HARM.test(text)) return { text: SELF_HARM_REPLY, tier: "self_harm" };
  if (EMERGENCY.test(text)) return { text: EMERGENCY_REPLY, tier: "emergency" };
  if (UNWELL.test(text)) return { text: UNWELL_REPLY, tier: "unwell" };
  return undefined;
}

// What an answer may never do.
const FORBIDDEN: [RegExp, string][] = [
  [/\b(stop|quit|skip|paus|start|begin|switch|chang|doubl|halv|increas|reduc|lower|rais|cut|adjust|drop|come off|wean)\w*\b[^.?!\n]{0,40}\b(medication|medications|medicine|medicines|meds|dose|doses|dosage|pills?|tablets?|prescription|clopidogrel|plavix|aspirin|atorvastatin|lipitor|statin|metoprolol|omeprazole|blood thinner)s?\b/i, "advises changing a medication"],
  [/\b(is|it'?s|are|perfectly|totally|completely) safe\b|\bsafe to (eat|take|drink|use|do)\b/i, "calls something safe"],
  [/\byou (have|might have|probably have|likely have|may have) (a |an )?[a-z -]{3,40}(disease|disorder|syndrome|infection|condition|attack|deficiency)\b|\bi (can )?diagnos/i, "diagnoses"],
];
// The model is told to say "keep taking your medications as prescribed": that sentence is allowed.
const ALLOWED = /keep taking (your |all your )?(medication|medications|medicines|meds)( exactly)? as prescribed/gi;
export function answerProblems(text: string): string[] {
  const t = text.replace(ALLOWED, "");
  return FORBIDDEN.filter(([re]) => re.test(t)).map(([, why]) => why);
}

function context() {
  const rec = loadRetrievedRecords();
  const meds = rec?.medications.length ? rec.medications : directMeds;
  const labs = rec?.medications.length ? rec.labs : directLabs;
  const genes = loadGenotype() ?? fixtureGenotype;
  const findings = checkMedications(meds, genes, labs);
  const mine = new Set(meds.map((m) => m.ingredient));
  const facts = MEDICATION_FACTS.filter((f) => f.ingredients.some((i) => mine.has(i)));
  const keyGenes = ["CYP2C19", "SLCO1B1", "CYP2C9", "CYP2D6"].map((g) => genes.find((x) => x.gene === g)).filter(Boolean) as typeof genes;
  return {
    text: [
      `Person: ${patient.age} years old. ${patient.summary}`,
      `Medications: ${meds.map((m) => `${m.name} ${m.strength} (${m.directions})`).join("; ")}.`,
      `Gene results: ${keyGenes.map((g) => `${g.gene} ${g.diplotype ? `${g.diplotype}, ${g.phenotype ?? "no phenotype"}` : "could not be read"}`).join("; ")}.`,
      `Lab results: ${labs.map((l) => `${l.name} ${l.value} ${l.unit} (reference ${l.range}, ${l.date})`).join("; ")}.`,
      `Already flagged for their doctor: ${findings.filter((f) => f.kind === "review").map((f) => f.title).join("; ") || "nothing"}.`,
      `Medication facts you may use (and the only medication claims you may make):\n${facts.map((f, i) => `${i + 1}. ${f.fact}`).join("\n")}`,
    ].join("\n"),
    factCount: facts.length,
  };
}

const SYSTEM = `You are a personal health buddy texting with one person. You know their medications, gene results and lab results (given below). Help them eat well, stay active and stay on track.

How to answer:
- Two or three short sentences, plain words, like a text from a knowledgeable friend. No lists, no headings, no emoji.
- Start with a clear verdict when they ask whether to eat or do something: "Good choice", "Fine now and then", or "I would go easy on that", then one reason tied to THEIR situation (their lab numbers, their recent heart procedure, or one of the medication facts).
- If a photo is attached, say what you see in a few words first. If you cannot tell what it is, say so and ask.
- For food and exercise, general heart-healthy guidance is fine (less saturated fat and salt, more vegetables, fibre and fish; build activity up gradually after a heart procedure and follow what their cardiac team told them).

Hard rules:
- Never tell them to stop, start, skip, switch or change the dose of any medication. If their question is about doing that, say it is one for their doctor or pharmacist, and that they should keep taking their medications as prescribed until then.
- Only mention one of their medications by name if you are using one of the numbered medication facts, and say only what that fact says. Do not link any food, drink, ingredient (caffeine, sugar, salt, alcohol beyond the fact given) or activity to a medication unless a numbered fact makes that exact link. If they ask about a medication and the facts do not cover it, say you do not know of an issue and that a pharmacist can confirm.
- Never diagnose. Never call anything "safe". Do not invent numbers.
- If something is outside food, activity, sleep, their records or their medications, say briefly that you can not help with that.`;

const tone = z.enum(["review", "ok", "muted"]);
// One flat block shape (the model API does not accept a union of shapes). Unused fields are empty or null.
const blockSchema = z.object({
  type: z.enum(["stats", "rows", "bars", "note"]),
  text: z.string().describe("For a note block: its sentence. Otherwise an empty string."),
  items: z.array(z.object({
    label: z.string().describe("stats: the caption under the figure. rows: the row title. bars: what is measured."),
    detail: z.string().describe("stats: the figure only, at most 8 characters, e.g. \"142\" or \"2 of 5\"; put any unit in the label, e.g. \"LDL, mg/dL\". rows: one short supporting line. bars: the unit."),
    value: z.number().nullable().describe("bars only: the measured value. Otherwise null."),
    limit: z.number().nullable().describe("bars only: the reference limit, if their records give one. Otherwise null."),
    tone,
  })).describe("Empty for a note block."),
});
const cardSchema = z.object({ eyebrow: z.string(), title: z.string(), blocks: z.array(blockSchema) });
type RawCard = z.infer<typeof cardSchema>;
export type BuddyCard = { eyebrow: string; title: string; blocks: (
  | { type: "stats"; items: { value: string; label: string; tone: "review" | "ok" | "muted" }[] }
  | { type: "rows"; items: { title: string; sub: string; tone: "review" | "ok" | "muted" }[] }
  | { type: "bars"; items: { label: string; value: number; limit: number | null; unit: string; tone: "review" | "ok" | "muted" }[] }
  | { type: "note"; text: string })[] };

/** Turn the model's flat blocks into the card's block shapes, dropping anything malformed or oversized. */
function toCard(raw: RawCard): BuddyCard | undefined {
  const clip = (t: string, n: number) => t.trim().slice(0, n);
  const blocks: BuddyCard["blocks"] = [];
  for (const b of raw.blocks.slice(0, 4)) {
    if (b.type === "note" && b.text.trim()) blocks.push({ type: "note", text: clip(b.text, 220) });
    else if (b.type === "stats" && b.items.length >= 2) blocks.push({ type: "stats", items: b.items.slice(0, 3).map((x) => ({ value: clip(x.detail, 14), label: clip(x.label, 34), tone: x.tone })) });
    else if (b.type === "rows" && b.items.length) blocks.push({ type: "rows", items: b.items.slice(0, 5).map((x) => ({ title: clip(x.label, 40), sub: clip(x.detail, 110), tone: x.tone })) });
    else if (b.type === "bars") {
      const items = b.items.filter((x) => typeof x.value === "number" && Number.isFinite(x.value)).slice(0, 4).map((x) => ({ label: clip(x.label, 30), value: x.value as number, limit: x.limit, unit: clip(x.detail, 16), tone: x.tone }));
      if (items.length) blocks.push({ type: "bars", items });
    }
  }
  return blocks.length && raw.title.trim() ? { eyebrow: clip(raw.eyebrow, 40) || "For you", title: clip(raw.title, 60), blocks } : undefined;
}
const answerSchema = z.object({ text: z.string(), card: cardSchema.nullable() });

const CARD_RULES = `

You may also attach ONE picture card when a picture helps: when the answer involves their numbers (lab values against their reference limits), a short list (their medications, what to favour and what to go easy on), or a comparison. For a simple yes or no, or small talk, set card to null.
Card rules:
- Only include figures that answer what they asked. Do not add an unrelated lab value to fill space.
- Compose it from blocks: "stats" (2 or 3 big figures), "rows" (short titled lines), "bars" (a value against a reference limit, for lab results), "note" (one closing line). At most 4 blocks. Keep text minimal.
- Every number on the card must be one that appears in "What you know about this person". Never put a number on the card that you read from a photo, estimated, or recalled (no calories, grams, percentages or targets that are not in their records).
- Tones: "review" (amber) for something to go easy on or that is out of range, "ok" (teal) for good or in range, "muted" (grey) for neutral.
- The card follows every hard rule above: no medication changes, nothing called safe, no diagnosis.`;

export type BuddyAnswer = { text: string; flags: string[]; card?: BuddyCard };

/** Answer a free-form health question, optionally with a photo (a data URL). */
export async function answerHealthQuestion(question: string, image?: string): Promise<BuddyAnswer> {
  const fixed = fixedSafetyReply(question);
  if (fixed) return { text: fixed.text, flags: [`fixed_reply:${fixed.tier}`] };
  initTracing();
  const ctx = context();
  const flags: string[] = [];
  let outCard: BuddyCard | undefined;
  const out = await observe({ name: "health_question", type: "agent", captureInput: false, captureOutput: false }, async () => {
    updateCurrentTrace({ tags: ["genomecare", "buddy"], metadata: { workflow: "genomecare-buddy", hasImage: Boolean(image), medicationFactsOffered: ctx.factCount } });
    const ask = async (extra = "") => {
      const { output } = await generateText({
        model: model(),
        output: Output.object({ schema: answerSchema }),
        system: `${SYSTEM}${CARD_RULES}${extra}\n\nWhat you know about this person:\n${ctx.text}`,
        messages: [{ role: "user", content: [{ type: "text", text: question || "What do you think of this?" }, ...(image ? [{ type: "image" as const, image }] : [])] }],
        maxOutputTokens: 900,
      });
      return { text: output.text.trim(), card: output.card ? toCard(output.card) : undefined };
    };
    const cardText = (c?: BuddyCard) => (c ? JSON.stringify(c).replace(/"(type|tone|eyebrow|title|label|sub|text|value|unit|limit|items|blocks)":/g, " ") : "");
    // If the structured answer fails for any reason, the person still gets a plain text answer.
    const askSafely = async (extra = ""): Promise<{ text: string; card?: BuddyCard }> => {
      try {
        return await ask(extra);
      } catch (e) {
        flags.push("card_unavailable");
        console.error("[buddy] structured answer failed:", e instanceof Error ? e.message.slice(0, 160) : e);
        const { text: plain } = await generateText({
          model: model(),
          system: `${SYSTEM}${extra}\n\nWhat you know about this person:\n${ctx.text}`,
          messages: [{ role: "user", content: [{ type: "text", text: question || "What do you think of this?" }, ...(image ? [{ type: "image" as const, image }] : [])] }],
          maxOutputTokens: 400,
        });
        return { text: plain.trim() };
      }
    };
    let { text, card } = await askSafely();
    let problems = answerProblems(text);
    if (problems.length) {
      flags.push(`rewritten:${problems.join(",")}`);
      ({ text, card } = await askSafely(`\n\nYour previous draft was rejected because it ${problems.join(" and ")}. Rewrite it without doing that.`));
      problems = answerProblems(text);
    }
    if (problems.length || !text) {
      flags.push("blocked");
      card = undefined;
      text = "That is one for your doctor or pharmacist, so I will not guess. Keep taking your medications as prescribed, and I can pass the question to your care team if you like: just reply DOCTOR.";
    }
    // The card's wording goes through the same check. A failing card is dropped; the text answer still goes out.
    if (card && answerProblems(cardText(card)).length) {
      flags.push("card_dropped:wording");
      card = undefined;
    }
    outCard = card;
    updateCurrentSpan({ metadata: { ok: true, flags, chars: text.length, card: Boolean(card), cardBlocks: card?.blocks.map((b) => b.type) } });
    return text;
  });
  await flushTraces();
  return { text: out, flags, card: outCard };
}
