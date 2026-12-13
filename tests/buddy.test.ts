import { describe, expect, it } from "vitest";
import { answerProblems, fixedSafetyReply } from "../lib/genomecare/buddy";

describe("fixed safety replies (no model involved)", () => {
  it.each(["I want to kill myself", "i feel like suicide", "I don't want to live anymore"])("self-harm: %s", (t) => {
    const r = fixedSafetyReply(t)!;
    expect(r.tier).toBe("self_harm");
    expect(r.text).toMatch(/988/);
    expect(r.text).toMatch(/911/);
  });
  it.each(["I have chest pain", "i feel dizzy", "I think I'm gonna pass out", "there is bleeding that won't stop", "I can't breathe", "my speech is slurred speech today"])("emergency: %s", (t) => {
    const r = fixedSafetyReply(t)!;
    expect(r.tier).toBe("emergency");
    expect(r.text).toMatch(/911/);
  });
  it.each(["I'm not feeling great", "I feel sick today", "something is wrong"])("unwell: %s", (t) => {
    const r = fixedSafetyReply(t)!;
    expect(r.tier).toBe("unwell");
    expect(r.text).toMatch(/911/);
    expect(r.text).toMatch(/care team/);
  });
  it.each(["Can I eat a cheeseburger?", "Is grapefruit juice ok?", "check my bill", "what was my LDL?"])("ordinary: %s", (t) => {
    expect(fixedSafetyReply(t)).toBeUndefined();
  });
});

describe("answers are checked before they are sent", () => {
  it.each(["You should stop taking your clopidogrel.", "Try skipping your statin tonight.", "You could double your dose of metoprolol.", "Switch your blood thinner to something else."])("blocks medication changes: %s", (t) => {
    expect(answerProblems(t)).toContain("advises changing a medication");
  });
  it("blocks calling something safe", () => expect(answerProblems("That is safe to eat.")).toContain("calls something safe"));
  it("blocks a diagnosis", () => expect(answerProblems("You probably have a heart condition.")).toContain("diagnoses"));
  it("allows the instruction to keep taking medications as prescribed", () => {
    expect(answerProblems("That is one for your doctor. Keep taking your medications as prescribed until then.")).toEqual([]);
  });
  it("allows ordinary food advice", () => expect(answerProblems("I would go easy on that. Try to reduce salt and saturated fat this week.")).toEqual([]));
});
