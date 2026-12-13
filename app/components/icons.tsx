import type { ReactNode, SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: P & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

/** Brand mark: two strands and their rungs, on an ink square. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" className="gc-logo">
      <rect width="32" height="32" rx="4" fill="currentColor" />
      <g fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
        <path d="M11 6c0 6 10 6 10 10s-10 4-10 10" />
        <path d="M21 6c0 6-10 6-10 10s10 4 10 10" opacity=".55" />
      </g>
      <g stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity=".8">
        <path d="M12.6 9.5h6.8M12.6 22.5h6.8" />
      </g>
    </svg>
  );
}

export const IconHome = (p: P) => <Svg {...p}><path d="M4 11.5 12 5l8 6.5" /><path d="M6 10.5V19h12v-8.5" /></Svg>;
export const IconPill = (p: P) => <Svg {...p}><rect x="3" y="8.5" width="18" height="7" rx="3.5" transform="rotate(-40 12 12)" /><path d="m9.3 9.2 5.4 5.6" /></Svg>;
export const IconDna = (p: P) => <Svg {...p}><path d="M8 3c0 5 8 5 8 9s-8 4-8 9" /><path d="M16 3c0 5-8 5-8 9s8 4 8 9" /><path d="M9.5 6.5h5M9.5 17.5h5" /></Svg>;
export const IconReceipt = (p: P) => <Svg {...p}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></Svg>;
export const IconAlert = (p: P) => <Svg {...p}><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.5" /><path d="M12 17.2v.1" /></Svg>;
export const IconHelp = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.5a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.9" /><path d="M12 16.8v.1" /></Svg>;
export const IconFlask = (p: P) => <Svg {...p}><path d="M9.5 3h5M10 3v6.5L4.8 18.6A1.6 1.6 0 0 0 6.2 21h11.6a1.6 1.6 0 0 0 1.4-2.4L14 9.5V3" /><path d="M7.5 15h9" /></Svg>;
export const IconMinus = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M8.5 12h7" /></Svg>;
export const IconChevron = (p: P) => <Svg {...p}><path d="m6 9 6 6 6-6" /></Svg>;
export const IconExternal = (p: P) => <Svg {...p}><path d="M14 5h5v5" /><path d="m19 5-8 8" /><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4" /></Svg>;
export const IconUpload = (p: P) => <Svg {...p}><path d="M12 16V5" /><path d="m7.5 9.5 4.5-4.5 4.5 4.5" /><path d="M5 19h14" /></Svg>;
export const IconBrowser = (p: P) => <Svg {...p}><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M3 9h18" /><path d="M6.3 6.8v.1M9 6.8v.1" /></Svg>;
export const IconWrench = (p: P) => <Svg {...p}><path d="M14.5 6.5a4 4 0 0 0 5 5L11 20a2.1 2.1 0 0 1-3-3z" transform="rotate(8 12 12)" /><path d="M14.5 6.5 17 4" /></Svg>;
export const IconShield = (p: P) => <Svg {...p}><path d="M12 3 5 5.8v5.4c0 4.3 2.9 7.9 7 9.3 4.1-1.4 7-5 7-9.3V5.8z" /><path d="m9.2 12 2 2 3.6-3.8" /></Svg>;
export const IconCheck = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="m8.3 12.3 2.5 2.5 4.9-5.3" /></Svg>;
export const IconDot = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="3.5" /></Svg>;
export const IconPlay = (p: P) => <Svg {...p}><path d="M8 5.5v13l10.5-6.5z" /></Svg>;
export const IconLock = (p: P) => <Svg {...p}><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></Svg>;
export const IconArrow = (p: P) => <Svg {...p}><path d="M4 12h15" /><path d="m13.5 6.5 5.5 5.5-5.5 5.5" /></Svg>;
export const IconChart = (p: P) => <Svg {...p}><path d="M4 20V4" /><path d="M4 20h16" /><path d="m7.5 15 3.5-4 3 2.5 4.5-6" /></Svg>;
export const IconPhone = (p: P) => <Svg {...p}><rect x="7" y="2.8" width="10" height="18.4" rx="2.2" /><path d="M10.8 18h2.4" /></Svg>;
export const IconBox = (p: P) => <Svg {...p}><path d="M12 3 4 7.2v9.6L12 21l8-4.2V7.2z" /><path d="M4 7.2 12 11.5l8-4.3" /><path d="M12 11.5V21" /></Svg>;
export const IconBook = (p: P) => <Svg {...p}><path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h10.5" /><path d="M9 8.5h5.5" /></Svg>;
export const IconLoop = (p: P) => <Svg {...p}><path d="M19.5 12a7.5 7.5 0 0 1-13 5.1" /><path d="M4.5 12a7.5 7.5 0 0 1 13-5.1" /><path d="M17.8 3.5v3.6h-3.6" /><path d="M6.2 20.5v-3.6h3.6" /></Svg>;
export const IconMessage = (p: P) => <Svg {...p}><path d="M4 5.5h16v11H10l-4.5 3.5v-3.5H4z" /><path d="M8 10h8M8 13h5" /></Svg>;
export const IconActivity =(p: P) => <Svg {...p}><path d="M3 12h4l2.5-6 4.5 12 2.5-6H21" /></Svg>;
