"use client";

// Presentation-only instrument widgets (count-up readout, tick gauge, rubber stamp, stage pipeline), adapted from the
// owner's MongoMation dashboard. They only display the values they are given; nothing is fetched or derived here.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const NUM = /\d+(\.\d+)?/g;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Renders `text` with every number in it counting up from 0 (or from its previous value) on mount and on change. */
export function CountUp({ text, ms = 900 }: { text: string; ms?: number }) {
  const [out, setOut] = useState(text); // the server render and the no-JS page show the real value
  const prev = useRef<number[]>([]);
  useIsoLayoutEffect(() => {
    const matches = text.match(NUM) ?? [];
    const nums = matches.map(Number);
    const decs = matches.map((m) => (m.includes(".") ? m.split(".")[1].length : 0));
    if (!nums.length || reduced()) { setOut(text); prev.current = nums; return; }
    const from = nums.map((_, i) => prev.current[i] ?? 0);
    const frame = (k: number) => { let j = 0; return text.replace(NUM, () => { const i = j++; return (from[i] + (nums[i] - from[i]) * k).toFixed(decs[i]); }); };
    setOut(frame(0));
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = ease(Math.min(1, (now - t0) / ms));
      setOut(frame(k));
      if (k < 1) raf = requestAnimationFrame(step); else prev.current = nums;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); prev.current = nums; };
  }, [text, ms]);
  return <span className="ev-cu">{out}</span>;
}

/** 270 degree tick gauge. `fraction` is 0..1 or null when there is no value to show. */
export function Gauge({ fraction, readout, unit, caption, tone = "ink" }: { fraction: number | null; readout: string; unit?: string; caption: ReactNode; tone?: "ink" | "warn" }) {
  const S = 232, r = 96, c = 2 * Math.PI * r, arc = c * 0.75;
  const frac = fraction === null ? 0 : Math.max(0, Math.min(1, fraction));
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true))); return () => cancelAnimationFrame(id); }, []);
  const ticks = Array.from({ length: 41 }, (_, i) => {
    const a = (135 + (270 * i) / 40) * (Math.PI / 180), big = i % 10 === 0;
    const r1 = r + 14, r2 = r + (big ? 24 : 19);
    const f = (n: number) => n.toFixed(2); // fixed precision keeps server and client markup identical
    return <line key={i} x1={f(S / 2 + r1 * Math.cos(a))} y1={f(S / 2 + r1 * Math.sin(a))} x2={f(S / 2 + r2 * Math.cos(a))} y2={f(S / 2 + r2 * Math.sin(a))} className={big ? "ev-tk ev-tk-big" : "ev-tk"} />;
  });
  const endA = (135 + 270 * frac) * (Math.PI / 180);
  return (
    <div className={`ev-gauge ev-gauge-${tone}`} role="img" aria-label={`${readout}${unit ?? ""}`}>
      <svg viewBox={`0 0 ${S} ${S}`} aria-hidden="true">
        {ticks}
        <circle cx={S / 2} cy={S / 2} r={r} className="ev-g-track" strokeDasharray={`${arc} ${c}`} transform={`rotate(135 ${S / 2} ${S / 2})`} />
        <circle cx={S / 2} cy={S / 2} r={r} className="ev-g-val" strokeDasharray={`${drawn ? arc * frac : 0} ${c}`} transform={`rotate(135 ${S / 2} ${S / 2})`} />
        {frac > 0 && drawn ? <circle className="ev-g-tip" cx={S / 2 + r * Math.cos(endA)} cy={S / 2 + r * Math.sin(endA)} r="5" /> : null}
        <circle cx={S / 2} cy={S / 2} r={r - 22} className="ev-g-face" />
      </svg>
      <div className="ev-g-read"><b>{fraction === null ? readout : <CountUp text={readout} />}</b>{unit ? <span>{unit}</span> : null}</div>
      <div className="ev-g-cap">{caption}</div>
    </div>
  );
}

/** Rotated outline rubber stamp. The label is always text, never colour alone. */
export function Stamp({ children, tone = "go", small }: { children: ReactNode; tone?: "go" | "warn" | "fail" | "ink"; small?: boolean }) {
  return <span className={`ev-stamp ev-stamp-${tone}${small ? " ev-stamp-sm" : ""}`}><span>{children}</span></span>;
}

export type Stage = { label: string; sub?: string | null; state: "done" | "todo" | "good" | "bad" | "active" };

/** Horizontal pipeline of round nodes joined by bars. A node is filled only when the record has that step. */
export function Pipeline({ stages, label }: { stages: Stage[]; label: string }) {
  return (
    <ol className="ev-pipe" aria-label={label}>
      {stages.map((s, i) => (
        <li key={s.label} className={`ev-sn ev-sn-${s.state}`}>
          {i > 0 && <span className="ev-sn-bar" aria-hidden="true" />}
          <span className="ev-sn-c" aria-hidden="true">
            {s.state === "todo" ? i + 1 : s.state === "bad" ? (
              <svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
            ) : s.state === "active" ? null : (
              <svg viewBox="0 0 16 16" width="13" height="13"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            )}
          </span>
          <span className="ev-sn-txt"><span className="ev-sn-t">{s.label}</span><span className="ev-sn-s">{s.sub ?? (s.state === "todo" ? "not recorded" : "")}</span></span>
        </li>
      ))}
    </ol>
  );
}
