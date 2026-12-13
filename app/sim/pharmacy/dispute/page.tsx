import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { listCharges } from "@/lib/sim/store";

export const dynamic = "force-dynamic";

export default async function DisputeForm({ searchParams }: { searchParams: Promise<{ charge?: string; error?: string }> }) {
  const session = (await cookies()).get("sim_pharmacy");
  if (!session) redirect("/sim/pharmacy");
  const { charge, error } = await searchParams;
  const c = listCharges(decodeURIComponent(session.value)).find((x) => x.id === charge);
  return (
    <div className="pharmacy-page">
      <header className="pharmacy"><strong>Tidewater Pharmacy · Billing</strong><a href="/sim/pharmacy/billing">Back to statement</a></header>
      <div className="wrap">
        <h1>Dispute a charge</h1>
        {!c ? (
          <p className="error">Charge not found.</p>
        ) : (
          <>
            <p id="charge-summary">{c.id} · {c.date} · {c.rxNumber} · {c.description} · ${c.amountUsd.toFixed(2)}</p>
            {error && <p className="error" id="dispute-error">{error}</p>}
            <form className="box" method="post" action="/sim/api/dispute">
              <input type="hidden" name="charge_id" value={c.id} />
              <label htmlFor="reason">Reason</label>
              <select id="reason" name="reason" defaultValue="">
                <option value="" disabled>Select a reason</option>
                <option value="duplicate_charge">Duplicate charge</option>
                <option value="wrong_amount">Wrong amount</option>
                <option value="not_received">Medication not received</option>
                <option value="other">Other</option>
              </select>
              <label htmlFor="details">Details</label>
              <textarea id="details" name="details" rows={4} />
              <button id="submit-dispute" type="submit">Submit dispute</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
