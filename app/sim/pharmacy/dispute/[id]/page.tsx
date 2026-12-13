import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDispute, listCharges } from "@/lib/sim/store";

export const dynamic = "force-dynamic";

export default async function DisputeConfirmation({ params }: { params: Promise<{ id: string }> }) {
  const session = (await cookies()).get("sim_pharmacy");
  if (!session) redirect("/sim/pharmacy");
  const key = decodeURIComponent(session.value);
  const d = getDispute((await params).id, key);
  const c = d && listCharges(key).find((x) => x.id === d.chargeId);
  return (
    <div className="pharmacy-page">
      <header className="pharmacy"><strong>Tidewater Pharmacy · Billing</strong><a href="/sim/pharmacy/billing">Back to statement</a></header>
      <div className="wrap">
        {!d || !c ? (
          <p className="error">Dispute not found.</p>
        ) : (
          <div className="ok" id="confirmation">
            <strong>Dispute submitted.</strong>
            <br />Reference number: <span id="dispute-reference">{d.id}</span>
            <br />Charge: {c.id} · {c.description} · ${c.amountUsd.toFixed(2)}
            <br />Reason: {d.reason}
            <br />We will review this within 5 business days.
          </div>
        )}
      </div>
    </div>
  );
}
