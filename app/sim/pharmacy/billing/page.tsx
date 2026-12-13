import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { patient } from "@/lib/genomecare/data";
import { listCharges, listDisputes, statementAvailable } from "@/lib/sim/store";

export const dynamic = "force-dynamic";

export default async function Billing() {
  const session = (await cookies()).get("sim_pharmacy");
  if (!session) redirect("/sim/pharmacy");
  const key = decodeURIComponent(session.value);
  if (!statementAvailable(key))
    return (
      <div className="pharmacy-page">
        <header className="pharmacy"><strong>Tidewater Pharmacy · Billing</strong></header>
        <div className="wrap"><p className="error" id="statement-unavailable">Your statement is temporarily unavailable. Please reload the page.</p></div>
      </div>
    );
  const charges = listCharges(key);
  const disputes = listDisputes(key);
  const total = charges.reduce((s, c) => s + c.amountUsd, 0);
  return (
    <div className="pharmacy-page">
      <header className="pharmacy"><strong>Tidewater Pharmacy · Billing</strong><a href="/sim/pharmacy">Sign out</a></header>
      <div className="wrap">
        <h1>Statement for {patient.name}</h1>
        <p className="muted">Account {patient.id} · Statement total <span id="statement-total">${total.toFixed(2)}</span></p>
        <table id="charges">
          <thead><tr><th>Charge</th><th>Date</th><th>Rx number</th><th>Description</th><th>Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {charges.map((c) => (
              <tr key={c.id} data-charge-id={c.id}>
                <td>{c.id}</td><td>{c.date}</td><td>{c.rxNumber}</td><td>{c.description}</td><td>${c.amountUsd.toFixed(2)}</td>
                <td><span className={`tag ${c.status}`}>{c.status}</span></td>
                <td>{c.status === "posted" && <a className="btn small" id={`dispute-${c.id}`} href={`/sim/pharmacy/dispute?charge=${c.id}`}>Dispute</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {disputes.length > 0 && (
          <>
            <h2>Open disputes</h2>
            <table id="disputes">
              <thead><tr><th>Reference</th><th>Charge</th><th>Reason</th><th>Filed</th></tr></thead>
              <tbody>{disputes.map((d) => <tr key={d.id}><td>{d.id}</td><td>{d.chargeId}</td><td>{d.reason}</td><td>{d.filedAt.slice(0, 16).replace("T", " ")}</td></tr>)}</tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
