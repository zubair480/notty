// Runs inside the sandbox browser: draws one card from the data embedded in the page. Charts need a real
// browser to lay themselves out, which is why this is not done on the server.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import * as T from "./templates";

const TEMPLATES = {
  genetic_profile: T.GeneticProfile, interaction_report: T.InteractionReport, lab_results: T.LabResults, prescription_summary: T.PrescriptionSummary,
  task_progress: T.TaskProgress, receipt: T.Receipt, billing_comparison: T.BillingComparison, generative: T.GenerativeCard,
} as const;
const { kind, data } = (window as unknown as { __CARD__: { kind: keyof typeof TEMPLATES; data: never } }).__CARD__;
const Template = TEMPLATES[kind] as (p: { data: never }) => React.ReactElement;
flushSync(() => createRoot(document.getElementById("root")!).render(<Template data={data} />));
