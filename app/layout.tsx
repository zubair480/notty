import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Archivo, Figtree, Instrument_Sans, Martian_Mono } from "next/font/google";

// --font-gc is still read by the evaluation dashboard; the patient app uses the three --gc-* faces.
const figtree = Figtree({ subsets: ["latin"], variable: "--font-gc", display: "swap" });
const display = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--gc-display", display: "swap" });
const sans = Instrument_Sans({ subsets: ["latin"], variable: "--gc-sans", display: "swap" });
const mono = Martian_Mono({ subsets: ["latin"], axes: ["wdth"], variable: "--gc-mono", display: "swap" });

export const metadata: Metadata = { title: "GenomeCare", description: "Your medications, checked against your genome and records. Synthetic demo." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#15171a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${figtree.variable} ${display.variable} ${sans.variable} ${mono.variable}`}>
      {/* Browser extensions (e.g. Grammarly) add attributes to <body> before React hydrates. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
