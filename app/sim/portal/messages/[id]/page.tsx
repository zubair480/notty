import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMessage } from "@/lib/sim/messages";

export const dynamic = "force-dynamic";

export default async function MessageSent({ params }: { params: Promise<{ id: string }> }) {
  if (!(await cookies()).get("sim_portal")) redirect("/sim/portal");
  const m = getMessage((await params).id);
  return (
    <>
      <header><strong>Harborview Health · MyChart</strong><a href="/sim/portal/records">Back to records</a></header>
      <div className="wrap">
        {!m ? <p className="error">Message not found.</p> : (
          <div className="ok" id="message-confirmation">
            <strong>Message sent.</strong>
            <br />Reference number: <span id="message-reference">{m.id}</span>
            <br />To: <span id="message-recipient">{m.recipient}</span>
            <br />Subject: {m.subject}
            <br />Your care team usually replies within 2 business days.
          </div>
        )}
      </div>
    </>
  );
}
