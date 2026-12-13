import { redirect } from "next/navigation";

// The earlier "care room" scene was replaced by the DNA-and-medications view on the opening screen.
export default function ScenePage() {
  redirect("/");
}
