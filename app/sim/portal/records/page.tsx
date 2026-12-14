import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { patient, labs } from "@/lib/genomecare/data";
import { listMedications, isChanged } from "@/lib/sim/medications";

export const dynamic = "force-dynamic";

export default async function Records({ searchParams }: { searchParams: Promise<{ error?: string; updated?: string }> }) {
  if (!(await cookies()).get("sim_portal")) redirect("/sim/portal");
  const { error, updated } = await searchParams;
  const medications = listMedications();
  return (
    <>
      <header><strong>Harborview Health · MyChart</strong><a href="/sim/portal">Sign out</a></header>
      <div className="wrap">
        <h1 id="patient-name">{patient.name}</h1>
        <p><a className="btn small" id="message-care-team" href="/sim/portal/messages/new">Message your care team</a></p>
        <p className="muted" id="visit-summary">Patient ID {patient.id} · {patient.summary}</p>

        <h2>Current medications</h2>
        <table id="medications">
          <thead><tr><th>Medication</th><th>Strength</th><th>Directions</th><th>Rx number</th><th>Prescriber</th><th>Started</th></tr></thead>
          <tbody>
            {medications.map((m) => (
              <tr key={m.rxNumber}><td>{m.name}</td><td>{m.strength}</td><td>{m.directions}</td><td>{m.rxNumber}</td><td>{m.prescriber}</td><td>{m.startedOn}</td></tr>
            ))}
          </tbody>
        </table>

        <h2>Laboratory results</h2>
        <table id="labs">
          <thead><tr><th>Test</th><th>Code</th><th>Result</th><th>Unit</th><th>Reference range</th><th>Collected</th></tr></thead>
          <tbody>
            {labs.map((l) => (
              <tr key={l.code}><td>{l.name}</td><td>{l.code}</td><td>{l.value}</td><td>{l.unit}</td><td>{l.range}</td><td>{l.date}</td></tr>
            ))}
          </tbody>
        </table>

        <h2>Change a prescription</h2>
        <p className="muted">Demo control. Changes what this simulated portal shows; the agent reads the list above the next time it signs in.</p>
        {error && <p className="error" id="medication-error">{error}</p>}
        {updated && <p className="ok" id="medication-updated">Prescription updated.</p>}
        <form className="box" method="post" action="/sim/api/medication" style={{ maxWidth: 520 }}>
          <label htmlFor="rxNumber">Prescription</label>
          <select id="rxNumber" name="rxNumber" defaultValue="">
            <option value="" disabled>Select a prescription</option>
            {medications.map((m) => <option key={m.rxNumber} value={m.rxNumber}>{m.rxNumber} · {m.name}</option>)}
          </select>
          <label htmlFor="name">New medication</label>
          <input id="name" name="name" autoComplete="off" placeholder="e.g. Pantoprazole" />
          <label htmlFor="strength">Strength (leave empty to keep)</label>
          <input id="strength" name="strength" autoComplete="off" placeholder="e.g. 40 mg" />
          <button id="change-medication" type="submit">Change prescription</button>
        </form>
        {isChanged() && (
          <form method="post" action="/sim/api/medication">
            <input type="hidden" name="reset" value="1" />
            <button id="reset-medications" type="submit">Restore the original prescriptions</button>
          </form>
        )}
      </div>
    </>
  );
}
