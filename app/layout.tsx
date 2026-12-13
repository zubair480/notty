import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Figtree } from "next/font/google";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-gc", display: "swap" });

export const metadata: Metadata = { title: "GenomeCare", description: "Your medications, checked against your genome and records. Synthetic demo." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b3b3c" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={figtree.variable}>
      {/* Browser extensions (e.g. Grammarly) add attributes to <body> before React hydrates. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
