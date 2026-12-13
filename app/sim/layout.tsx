import "./sim.css";

export const metadata = { title: "Simulated portal" };

export default function SimLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="sim">
      <div className="sim-banner">Simulated site for the GenomeCare demo. Synthetic patient, no real records or payments.</div>
      {children}
    </div>
  );
}
