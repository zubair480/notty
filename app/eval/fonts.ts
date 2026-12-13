// Type for the evaluation dashboard: wide technical display face, humanist body, mono captions.
import { Chakra_Petch, IBM_Plex_Sans, JetBrains_Mono } from "next/font/google";

const display = Chakra_Petch({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--ev-font-display", display: "swap" });
const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--ev-font-sans", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--ev-font-mono", display: "swap" });

export const evalFontClass = `${display.variable} ${sans.variable} ${mono.variable}`;
