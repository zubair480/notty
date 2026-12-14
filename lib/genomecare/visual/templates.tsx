// Image-card templates for iMessage. Each is a plain React component styled with Tailwind classes and drawn
// with Recharts where there is data to chart. They are rendered to static HTML on the server (no client
// JavaScript), then to PNG in a sandbox. Every number shown comes from the `data` prop, which is validated
// against the source records before rendering.
import type { ReactNode } from "react";
import { Bar, BarChart, Cell, ReferenceLine, XAxis, YAxis } from "recharts";

export const CARD_WIDTH = 390;

// ---- Shared pieces -------------------------------------------------------------------------------------------------

function Card({ eyebrow, title, children, footer }: { eyebrow: string; title: string; children: ReactNode; footer?: string }) {
  return (
    <div id="card" className="w-[390px] bg-[#f5f5f7] p-4 font-sans text-[#1d1d1f] antialiased">
      <div className="overflow-hidden rounded-[28px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        <div className="px-6 pt-6">
          <div className="flex items-center gap-2">
            <span className="grid h-5 w-5 place-items-center rounded-[6px] bg-[#0f172a]"><span className="block h-2 w-2 rounded-full border-[1.5px] border-[#2dd4bf] border-r-transparent" /></span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#86868b]">{eyebrow}</span>
          </div>
          <h1 className="mt-3 text-[26px] font-semibold leading-[1.12] tracking-[-0.02em]">{title}</h1>
        </div>
        <div className="px-6 pb-6 pt-5">{children}</div>
      </div>
      <p className="px-3 pt-3 text-center text-[10.5px] leading-[1.4] text-[#86868b]">{footer ?? "GenomeCare · for discussion with your care team · synthetic demo data"}</p>
    </div>
  );
}

const TONE = {
  review: { dot: "bg-[#f59e0b]", soft: "bg-[#fff7e6]", text: "text-[#b45309]" },
  ok: { dot: "bg-[#14b8a6]", soft: "bg-[#e8f8f5]", text: "text-[#0f766e]" },
  muted: { dot: "bg-[#c7c7cc]", soft: "bg-[#f5f5f7]", text: "text-[#6e6e73]" },
  bad: { dot: "bg-[#ef4444]", soft: "bg-[#fdecec]", text: "text-[#b91c1c]" },
} as const;
type Tone = keyof typeof TONE;

function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${TONE[tone].soft} ${TONE[tone].text}`}><span className={`h-1.5 w-1.5 rounded-full ${TONE[tone].dot}`} />{children}</span>;
}
function Row({ left, sub, right }: { left: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[#f0f0f2] py-3 last:border-b-0">
      <div className="min-w-0"><div className="text-[15px] font-semibold leading-tight">{left}</div>{sub && <div className="mt-0.5 text-[12.5px] leading-snug text-[#6e6e73]">{sub}</div>}</div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}
function Stat({ value, label, tone = "muted" }: { value: ReactNode; label: string; tone?: Tone }) {
  const long = typeof value === "string" && value.length > 7;
  return <div className={`min-w-0 flex-1 rounded-2xl px-3 py-3 ${TONE[tone].soft}`}><div className={`${long ? "text-[18px]" : "text-[26px]"} break-words font-semibold leading-[1.05] tracking-[-0.02em] ${tone === "muted" ? "text-[#1d1d1f]" : TONE[tone].text}`}>{value}</div><div className="mt-1.5 text-[11px] font-medium text-[#6e6e73]">{label}</div></div>;
}

// ---- 1. Genetic profile --------------------------------------------------------------------------------------------

export type GeneticProfileData = { called: number; total: number; genes: { gene: string; result: string; meaning: string; tone: Tone; title: string; status: string }[]; source: string };
export function GeneticProfile({ data }: { data: GeneticProfileData }) {
  return (
    <Card eyebrow="Your genetic profile" title={`${data.called} of ${data.total} genes read`}>
      <div>{data.genes.map((g) => <Row key={g.gene} left={g.title} sub={<>{g.meaning}<span className="mt-1 block text-[11px] text-[#a1a1a6]">Lab code: {g.gene} {g.result}</span></>} right={<Pill tone={g.tone}>{g.status}</Pill>} />)}</div>
      <p className="mt-4 text-[11.5px] leading-snug text-[#86868b]">{data.source}</p>
    </Card>
  );
}

// ---- 2. Medication interaction report ------------------------------------------------------------------------------

export type InteractionReportData = { total: number; review: number; gaps: number; items: { medication: string; headline: string; tone: Tone; source: string }[] };
export function InteractionReport({ data }: { data: InteractionReportData }) {
  return (
    <Card eyebrow="Medication check" title={data.review ? `${data.review} for your doctor to review` : "Nothing flagged for review"}>
      <div className="flex gap-2"><Stat value={data.total} label="medications" /><Stat value={data.review} label="for review" tone={data.review ? "review" : "ok"} /><Stat value={data.gaps} label="not fully checked" /></div>
      <div className="mt-4">{data.items.map((i, k) => <Row key={k} left={i.medication} sub={<>{i.headline}<span className="mt-1 block text-[11px] text-[#a1a1a6]">{i.source}</span></>} right={<span className={`block h-2.5 w-2.5 rounded-full ${TONE[i.tone].dot}`} />} />)}</div>
      <p className="mt-4 rounded-2xl bg-[#f5f5f7] px-4 py-3 text-[12px] leading-snug text-[#6e6e73]">Flags from published guidance for a professional to look at. Keep taking your medications as prescribed.</p>
    </Card>
  );
}

// ---- 3. Laboratory results -----------------------------------------------------------------------------------------

export type LabChartData = { date: string; labs: { name: string; value: number; unit: string; range: string; low?: number; high?: number; status: "in range" | "above range" | "below range" }[] };
export function LabResults({ data }: { data: LabChartData }) {
  return (
    <Card eyebrow="Lab results" title={`${data.labs.filter((l) => l.status !== "in range").length} of ${data.labs.length} outside range`}>
      <div className="space-y-5">
        {data.labs.map((l) => {
          // One horizontal bar per lab, scaled so the reference limit sits at a readable place on the axis.
          const limit = l.high ?? l.low ?? l.value;
          const max = Math.max(l.value, limit) * 1.25;
          const off = l.status !== "in range";
          return (
            <div key={l.name}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[15px] font-semibold">{l.name}</span>
                <span className={`text-[22px] font-semibold leading-none tracking-[-0.01em] ${off ? "text-[#b45309]" : ""}`}>{l.value}</span>
              </div>
              <BarChart width={294} height={22} data={[{ v: l.value }]} layout="vertical" margin={{ top: 6, right: 0, bottom: 2, left: 0 }}>
                <XAxis type="number" domain={[0, max]} hide />
                <YAxis type="category" dataKey="v" hide />
                <Bar dataKey="v" radius={7} background={{ fill: "#f0f0f2", radius: 7 }} isAnimationActive={false}><Cell fill={off ? "#f59e0b" : "#14b8a6"} /></Bar>
                {l.low !== undefined && <ReferenceLine x={l.low} stroke="#1d1d1f" strokeWidth={1.5} strokeDasharray="2 2" />}
                {l.high !== undefined && <ReferenceLine x={l.high} stroke="#1d1d1f" strokeWidth={1.5} strokeDasharray="2 2" />}
              </BarChart>
              <div className="mt-1 flex justify-between text-[12px] text-[#6e6e73]"><span>{l.unit}</span><span>range {l.range} · {l.status}</span></div>
            </div>
          );
        })}
      </div>
      <p className="mt-5 text-[11.5px] leading-snug text-[#86868b]">Collected {data.date}. One result per test is on file, so this shows where each sits against its reference range, not a trend over time. Dashed lines mark the reference limits.</p>
    </Card>
  );
}

// ---- 4. Prescription summary ---------------------------------------------------------------------------------------

export type PrescriptionSummaryData = { prescriber: string; meds: { name: string; strength: string; directions: string; tone: Tone; status: string }[] };
export function PrescriptionSummary({ data }: { data: PrescriptionSummaryData }) {
  return (
    <Card eyebrow="Your prescriptions" title={`${data.meds.length} medications`}>
      <div>{data.meds.map((m) => <Row key={m.name} left={<>{m.name} <span className="font-normal text-[#6e6e73]">{m.strength}</span></>} sub={m.directions} right={<Pill tone={m.tone}>{m.status}</Pill>} />)}</div>
      <p className="mt-4 text-[11.5px] leading-snug text-[#86868b]">Prescribed by {data.prescriber}. Read from your patient portal.</p>
    </Card>
  );
}

// ---- 5. Healthcare task progress -----------------------------------------------------------------------------------

export type TaskProgressData = { task: string; status: string; steps: { label: string; state: "done" | "active" | "todo" }[] };
export function TaskProgress({ data }: { data: TaskProgressData }) {
  const done = data.steps.filter((s) => s.state === "done").length;
  return (
    <Card eyebrow="In progress" title={data.task}>
      <div className="h-2 overflow-hidden rounded-full bg-[#f0f0f2]"><div className="h-full rounded-full bg-[#14b8a6]" style={{ width: `${Math.round((done / data.steps.length) * 100)}%` }} /></div>
      <p className="mt-2 text-[12px] text-[#6e6e73]">{done} of {data.steps.length} steps · {data.status}</p>
      <div className="mt-4 space-y-3">
        {data.steps.map((s, i) => (
          <div key={i} className="flex items-center gap-3">
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${s.state === "done" ? "bg-[#14b8a6] text-white" : s.state === "active" ? "border-2 border-[#f59e0b] text-[#b45309]" : "bg-[#f0f0f2] text-[#a1a1a6]"}`}>{s.state === "done" ? "✓" : i + 1}</span>
            <span className={`text-[14px] ${s.state === "todo" ? "text-[#a1a1a6]" : "font-medium"}`}>{s.label}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ---- 6. Verified completion receipt --------------------------------------------------------------------------------

export type ReceiptData = { title: string; reference: string; lines: { label: string; value: string }[]; verified: string[]; completedAt: string };
export function Receipt({ data }: { data: ReceiptData }) {
  return (
    <Card eyebrow="Done and verified" title={data.title}>
      <div className="rounded-2xl bg-[#e8f8f5] px-4 py-4 text-center"><div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0f766e]">Reference</div><div className="mt-1 font-mono text-[24px] font-semibold tracking-[0.02em] text-[#0f766e]">{data.reference}</div></div>
      <div className="mt-4">{data.lines.map((l) => <div key={l.label} className="flex justify-between gap-4 border-b border-[#f0f0f2] py-2.5 text-[13.5px] last:border-b-0"><span className="text-[#6e6e73]">{l.label}</span><span className="text-right font-medium">{l.value}</span></div>)}</div>
      <div className="mt-4 space-y-2">{data.verified.map((v) => <div key={v} className="flex items-start gap-2 text-[12.5px] leading-snug"><span className="mt-[1px] grid h-4 w-4 shrink-0 place-items-center rounded-full bg-[#14b8a6] text-[9px] font-bold text-white">✓</span><span>{v}</span></div>)}</div>
      <p className="mt-4 text-[11.5px] text-[#86868b]">{data.completedAt}</p>
    </Card>
  );
}

// ---- 7. Medical billing comparison ---------------------------------------------------------------------------------

export type BillingData = { pharmacy: string; total: number; charges: { id: string; description: string; amount: number; flag: "duplicate" | "original" | "none" }[]; duplicateAmount: number };
export function BillingComparison({ data }: { data: BillingData }) {
  const usd = (n: number) => `$${n.toFixed(2)}`;
  return (
    <Card eyebrow="Pharmacy bill" title={data.duplicateAmount ? `${usd(data.duplicateAmount)} charged twice` : "No billing issues found"}>
      <BarChart width={342} height={34 * data.charges.length + 8} data={data.charges} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 0 }} barCategoryGap={8}>
        <XAxis type="number" hide domain={[0, Math.max(...data.charges.map((c) => c.amount)) * 1.05]} />
        <YAxis type="category" dataKey="description" width={150} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#1d1d1f" }} />
        <Bar dataKey="amount" radius={6} isAnimationActive={false} label={{ position: "right", fontSize: 12, fill: "#6e6e73", formatter: (v: unknown) => usd(Number(v)) }}>
          {data.charges.map((c) => <Cell key={c.id} fill={c.flag === "duplicate" ? "#f59e0b" : c.flag === "original" ? "#fcd34d" : "#d1d1d6"} />)}
        </Bar>
      </BarChart>
      <div className="mt-3 flex gap-2"><Stat value={usd(data.total)} label={`billed by ${data.pharmacy}`} />{data.duplicateAmount > 0 && <Stat value={usd(data.total - data.duplicateAmount)} label="without the duplicate" tone="ok" />}</div>
      {data.duplicateAmount > 0 && <p className="mt-4 text-[11.5px] leading-snug text-[#86868b]">The darker amber bar is a second charge for the same prescription, fill date and amount as the lighter one.</p>}
    </Card>
  );
}

// ---- 8. Generative card: composed for one question from a fixed set of blocks ----------------------------------------

export type GenBlock =
  | { type: "stats"; items: { value: string; label: string; tone: Tone }[] }
  | { type: "rows"; items: { title: string; sub: string; tone: Tone }[] }
  | { type: "bars"; items: { label: string; value: number; limit: number | null; unit: string; tone: Tone }[] }
  | { type: "note"; text: string };
export type GenerativeData = { eyebrow: string; title: string; blocks: GenBlock[] };
export function GenerativeCard({ data }: { data: GenerativeData }) {
  return (
    <Card eyebrow={data.eyebrow} title={data.title}>
      <div className="space-y-5">
        {data.blocks.map((b, i) => {
          if (b.type === "stats") return <div key={i} className="flex gap-2">{b.items.map((x, k) => <Stat key={k} value={x.value} label={x.label} tone={x.tone} />)}</div>;
          if (b.type === "rows") return <div key={i}>{b.items.map((x, k) => <Row key={k} left={x.title} sub={x.sub} right={<span className={`block h-2.5 w-2.5 rounded-full ${TONE[x.tone].dot}`} />} />)}</div>;
          if (b.type === "note") return <p key={i} className="rounded-2xl bg-[#f5f5f7] px-4 py-3 text-[12.5px] leading-snug text-[#6e6e73]">{b.text}</p>;
          return (
            <div key={i} className="space-y-4">
              {b.items.map((x, k) => {
                const max = Math.max(x.value, x.limit ?? 0) * 1.25 || 1;
                return (
                  <div key={k}>
                    <div className="flex items-baseline justify-between gap-3"><span className="text-[15px] font-semibold">{x.label}</span><span className={`text-[22px] font-semibold leading-none ${x.tone === "review" ? "text-[#b45309]" : ""}`}>{x.value}</span></div>
                    <BarChart width={294} height={22} data={[{ v: x.value }]} layout="vertical" margin={{ top: 6, right: 0, bottom: 2, left: 0 }}>
                      <XAxis type="number" domain={[0, max]} hide />
                      <YAxis type="category" dataKey="v" hide />
                      <Bar dataKey="v" radius={7} background={{ fill: "#f0f0f2", radius: 7 }} isAnimationActive={false}><Cell fill={x.tone === "review" ? "#f59e0b" : x.tone === "ok" ? "#14b8a6" : "#c7c7cc"} /></Bar>
                      {x.limit !== null && <ReferenceLine x={x.limit} stroke="#1d1d1f" strokeWidth={1.5} strokeDasharray="2 2" />}
                    </BarChart>
                    <div className="mt-1 flex justify-between text-[12px] text-[#6e6e73]"><span>{x.unit}</span>{x.limit !== null && <span>reference {x.limit}</span>}</div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
