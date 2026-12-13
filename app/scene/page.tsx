import type { Metadata } from "next";
import CareRoomPage from "../components/scene3d/CareRoomPage";

export const metadata: Metadata = { title: "GenomeCare · Care room", description: "A 3D view of how GenomeCare checks your prescriptions. Synthetic demo." };

export default function ScenePage() {
  return <CareRoomPage />;
}
