"use client";
import { createElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True once the element has scrolled into view (stays true). */
export function useInView<T extends Element>(margin = "0px 0px -8% 0px") {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) { setInView(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setInView(true); io.disconnect(); }
    }, { rootMargin: margin, threshold: 0.05 });
    io.observe(el);
    return () => io.disconnect();
  }, [margin]);
  return [ref, inView] as const;
}

type RevealProps = { as?: string; delay?: number; className?: string; children?: ReactNode; style?: CSSProperties; [k: string]: unknown };
/** Panel rise-in (fade + 10px) when scrolled into view. `delay` is a stagger index. */
export function Reveal({ as = "div", delay = 0, className = "", children, style, ...rest }: RevealProps) {
  const [ref, inView] = useInView<HTMLElement>();
  return createElement(as, { ref, className: `gc-reveal${inView ? " in" : ""} ${className}`, style: { ...style, "--d": delay } as CSSProperties, ...rest }, children);
}

/** Counts up to `value` once visible. Screen readers get the final value straight away. */
export function CountUp({ value, ms = 900 }: { value: number; ms?: number }) {
  const [ref, inView] = useInView<HTMLSpanElement>("0px");
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!inView) return;
    if (reducedMotion() || value === 0) { setN(value); return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [inView, value, ms]);
  return <span ref={ref}><span aria-hidden="true">{n}</span><span className="gc-sr">{value}</span></span>;
}

/** A turning DNA double helix: two dots and a base-pair bar per rung, phase-shifted down the strand. */
export function Helix({ rungs = 14, className = "" }: { rungs?: number; className?: string }) {
  return (
    <div className={`gc-helix ${className}`} aria-hidden="true">
      {Array.from({ length: rungs }, (_, i) => (
        <div key={i} className="gc-rung" style={{ "--i": i } as CSSProperties}><i className="bar" /><i className="dot a" /><i className="dot b" /></div>
      ))}
    </div>
  );
}

/** Circular lab-instrument gauge with tick marks; the arc sweeps to value/total once visible. */
export function Gauge({ value, total, label }: { value: number; total: number; label: string }) {
  const [ref, inView] = useInView<HTMLDivElement>("0px");
  const R = 84, C = 2 * Math.PI * R, ARC = 0.75; // 270 degree dial
  const frac = total > 0 ? Math.min(1, value / total) : 0;
  const shown = inView ? frac : 0;
  const ticks = Array.from({ length: 31 }, (_, i) => i);
  const tipAngle = (135 + 270 * frac) * (Math.PI / 180);
  return (
    <div ref={ref} className={`gc-gauge${inView ? " in" : ""}`} role="img" aria-label={`${value} of ${total} ${label}`}>
      <svg viewBox="0 0 232 232" width="232" height="232">
        {ticks.map((i) => {
          const a = (135 + (270 / 30) * i) * (Math.PI / 180), big = i % 5 === 0;
          const r1 = 104, r2 = big ? 114 : 110;
          return <line key={i} className={big ? "tk big" : "tk"} x1={116 + r1 * Math.cos(a)} y1={116 + r1 * Math.sin(a)} x2={116 + r2 * Math.cos(a)} y2={116 + r2 * Math.sin(a)} />;
        })}
        <circle className="g-track" cx="116" cy="116" r={R} strokeDasharray={`${C * ARC} ${C}`} transform="rotate(135 116 116)" />
        <circle className="g-val" cx="116" cy="116" r={R} strokeDasharray={`${C * ARC * shown} ${C}`} transform="rotate(135 116 116)" />
        <circle className="g-face" cx="116" cy="116" r="66" />
        {total > 0 && <circle className="g-tip" cx={116 + R * Math.cos(tipAngle)} cy={116 + R * Math.sin(tipAngle)} r="5.5" />}
      </svg>
      <div className="g-read"><b><CountUp value={value} /></b><span>/ {total}</span></div>
      <div className="g-label">{label}</div>
    </div>
  );
}
