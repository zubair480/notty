import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { patient, medications, labs } from "@/lib/genomecare/data";

export const dynamic = "force-dynamic";

export default async function Records() {
  if (!(await cookies()).get("sim_portal")) redirect("/sim/portal");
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
              <tr key={m.id}><td>{m.name}</td><td>{m.strength}</td><td>{m.directions}</td><td>{m.rxNumber}</td><td>{m.prescriber}</td><td>{m.startedOn}</td></tr>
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
      </div>
    </>
  );
}
