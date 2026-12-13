// Reproduces a grading flaw in traceroot-harbor's smol-notte-smoke-test verifier.
// The verifier only reads /workspace/answer.json, which the agent itself writes. It never checks
// that a Notte session existed. This script runs the verifier's own checks on a fabricated answer.
//   node evals/verifier-flaw/repro.mjs
const fabricated = { browser_id: "not-a-real-session", heading: "Example Domain", stopped: true };

// Copied from examples/smol-notte-smoke-test/tests/test.sh
const original = (data) => ({
  heading_matches: typeof data.heading === "string" && data.heading.trim() === "Example Domain",
  browser_id_present: typeof data.browser_id === "string" && data.browser_id.trim().length > 4,
  session_stopped: data.stopped === true,
});

// Proposed check: the session id must be one Notte actually knows, and it must be closed.
async function proposed(data) {
  const base = original(data);
  let session_exists = false, session_closed = false;
  if (process.env.NOTTE_API_KEY) {
    const r = await fetch(`https://api.notte.cc/sessions/${encodeURIComponent(data.browser_id)}`, {
      headers: { Authorization: `Bearer ${process.env.NOTTE_API_KEY}` },
    });
    session_exists = r.ok;
    if (r.ok) session_closed = (await r.json()).status !== "active";
  }
  return { ...base, session_exists, session_closed };
}

const pass = (c) => Object.values(c).every(Boolean);
const a = original(fabricated);
console.log("original verifier :", JSON.stringify(a), "-> reward", pass(a) ? 1 : 0);
const b = await proposed(fabricated);
console.log("proposed verifier :", JSON.stringify(b), "-> reward", pass(b) ? 1 : 0);
