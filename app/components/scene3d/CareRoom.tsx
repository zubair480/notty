"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, JSX } from "react";
import { crFontFamilies, crFontVars } from "./fonts";
import type { CareRoomHandle } from "./careRoomScene";

export type CareRoomMed = { id: string; name: string; strength: string; status: "review" | "missing" | "none" };
export type CareRoomTarget =
  | { kind: "medication"; id: string }
  | { kind: "genome" | "microvm" | "browser" | "portal" | "pharmacy" | "phone" };
export type CareRoomProps = {
  medications?: CareRoomMed[]; // absent = five blank bottles
  live?: Partial<Record<"pharmcat" | "notte" | "portal" | "pharmacy" | "traceroot" | "phone", boolean>>; // which flows animate
  highlight?: "phone" | "agent" | "portal" | "pharmacy" | "genome" | null; // e.g. during a billing run
  disputeReference?: string | null; // shown on the pharmacy receipt when set
  onSelect?: (target: CareRoomTarget) => void;
  /** Optional addition: fired when the selection is cleared (Esc, or a click on empty floor). */
  onDeselect?: () => void;
  className?: string;
  style?: CSSProperties;
  interactive?: boolean; // interactive=false: slow auto-orbit only
};

const BG = "#e6e8eb";

function Fallback({ medications }: { medications?: CareRoomMed[] }) {
  const meds = medications?.length ? medications.slice(0, 5) : Array.from({ length: 5 }, (_, i) => ({ id: String(i), name: "", strength: "", status: "none" as const }));
  return (
    <div role="img" aria-label="Care room: five prescriptions, genome, sandbox, browser agent and phone" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: BG }}>
      <svg viewBox="0 0 640 300" style={{ width: "min(92%, 760px)", height: "auto" }}>
        <rect x="20" y="210" width="600" height="14" rx="4" fill="#f6f7f8" stroke="#d3d7dc" />
        {meds.map((m, i) => {
          const x = 70 + i * 104;
          const stroke = m.status === "review" ? "#d97706" : m.status === "missing" ? "#8a9099" : "#d3d7dc";
          return (
            <g key={m.id + i}>
              <rect x={x + 14} y="96" width="44" height="16" rx="3" fill="#2b2e33" />
              <rect x={x} y="112" width="72" height="98" rx="8" fill="#fff" stroke={stroke} strokeWidth="2" strokeDasharray={m.status === "missing" ? "6 5" : undefined} />
              <rect x={x + 8} y="134" width="56" height="50" rx="3" fill="#f3f4f6" />
              <text x={x + 36} y="158" textAnchor="middle" fontSize="9" fontWeight="600" fill="#0b0b0c" fontFamily="var(--cr-mono), monospace">{m.name.slice(0, 11)}</text>
              <text x={x + 36} y="172" textAnchor="middle" fontSize="8" fill="#6b7079" fontFamily="var(--cr-mono), monospace">{m.strength.slice(0, 12)}</text>
            </g>
          );
        })}
        <text x="320" y="262" textAnchor="middle" fontSize="11" letterSpacing="1.5" fill="#6b7079" fontFamily="var(--cr-mono), monospace">CARE ROOM · 3D VIEW NEEDS WEBGL, WHICH THIS BROWSER HAS TURNED OFF</text>
        <text x="320" y="50" textAnchor="middle" fontSize="11" letterSpacing="1.5" fill="#0f766e" fontFamily="var(--cr-mono), monospace">GENOME · PHARMCAT — SMOL MICROVM — NOTTE · BROWSER AGENT — YOU</text>
      </svg>
    </div>
  );
}

export default function CareRoom(props: CareRoomProps): JSX.Element {
  const { medications, live, highlight, disputeReference, className, style, interactive = true } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<CareRoomHandle | null>(null);
  const propsRef = useRef(props);
  const [failed, setFailed] = useState(false);

  useEffect(() => { propsRef.current = props; });

  useEffect(() => {
    let cancelled = false;
    let handle: CareRoomHandle | null = null;
    import("./careRoomScene")
      .then((m) => {
        const host = hostRef.current;
        if (cancelled || !host) return;
        handle = m.createCareRoom(host, {
          fonts: crFontFamilies,
          interactive,
          onSelect: (t) => propsRef.current.onSelect?.(t),
          onDeselect: () => propsRef.current.onDeselect?.(),
        });
        handleRef.current = handle;
        const p = propsRef.current;
        handle.update({ medications: p.medications, live: p.live, highlight: p.highlight, disputeReference: p.disputeReference });
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      handle?.dispose();
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [interactive]);

  // Prop changes patch the running scene (labels, lights, flows, highlight); nothing is rebuilt.
  useEffect(() => {
    handleRef.current?.update({ medications, live, highlight, disputeReference });
  }, [medications, live, highlight, disputeReference]);

  return (
    <div
      ref={hostRef}
      className={`${crFontVars}${className ? ` ${className}` : ""}`}
      style={{ position: "relative", width: "100%", height: "100%", minHeight: 160, overflow: "hidden", background: BG, ...style }}
    >
      {failed ? <Fallback medications={medications} /> : null}
    </div>
  );
}

/** Client-only loader: use this from server components or anywhere SSR would otherwise run. */
export const CareRoomLazy = dynamic<CareRoomProps>(() => import("./CareRoom"), {
  ssr: false,
  loading: () => (
    <div style={{ width: "100%", height: "100%", minHeight: 160, display: "grid", placeItems: "center", background: BG, color: "#6b7079", font: "500 11px ui-monospace, monospace", letterSpacing: ".12em" }}>
      LOADING CARE ROOM
    </div>
  ),
});
