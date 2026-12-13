"use client";
import dynamic from "next/dynamic";

export type { CareRoomMed, CareRoomProps, CareRoomTarget } from "./CareRoom";

/** Client-only loader: three.js needs the browser, so the scene is never rendered on the server. */
export const CareRoomLazy = dynamic(() => import("./CareRoom"), {
  ssr: false,
  loading: () => <div style={{ width: "100%", height: "100%", minHeight: 280, background: "#f1f2f4" }} aria-hidden />,
});
