import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { CARE_TEAM } from "@/lib/sim/messages";

export const dynamic = "force-dynamic";

export default async function NewMessage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!(await cookies()).get("sim_portal")) redirect("/sim/portal");
  const { error } = await searchParams;
  return (
    <>
      <header><strong>Harborview Health · MyChart</strong><a href="/sim/portal/records">Back to records</a></header>
      <div className="wrap">
        <h1>Message your care team</h1>
        {error && <p className="error" id="message-error">{error}</p>}
        <form className="box" method="post" action="/sim/api/message" style={{ maxWidth: 620 }}>
          <label htmlFor="recipient">To</label>
          <select id="recipient" name="recipient" defaultValue="">
            <option value="" disabled>Select a recipient</option>
            {CARE_TEAM.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <label htmlFor="subject">Subject</label>
          <input id="subject" name="subject" autoComplete="off" />
          <label htmlFor="message">Message</label>
          <textarea id="message" name="message" rows={12} />
          <button id="send-message" type="submit">Send message</button>
        </form>
      </div>
    </>
  );
}
