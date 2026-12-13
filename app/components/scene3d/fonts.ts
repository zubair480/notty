import { Chakra_Petch, IBM_Plex_Sans, JetBrains_Mono } from "next/font/google";

// Scoped to the 3D care room: the classes are only applied on the scene host and the /scene page.
export const crDisplay = Chakra_Petch({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--cr-display", display: "swap" });
export const crSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--cr-sans", display: "swap" });
export const crMono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--cr-mono", display: "swap" });

export const crFontVars = `${crDisplay.variable} ${crSans.variable} ${crMono.variable}`;
export const crFontFamilies = {
  display: crDisplay.style.fontFamily,
  sans: crSans.style.fontFamily,
  mono: crMono.style.fontFamily,
};
