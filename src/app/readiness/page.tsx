import type { Metadata } from "next";
import ReadinessCheckClient from "@/components/v4/ReadinessCheckClient";

export const metadata: Metadata = {
  title: "Free 10-minute Readiness Check",
  description:
    "Five questions, ten minutes, no hints and no AI. Get a shareable Algojua Readiness Card with your cold score. Self-tested, not proctored.",
};

/** /readiness — track picker and the 10-minute AI-off cold run. Works signed-in or anonymously. */
export default function ReadinessPage() {
  return <ReadinessCheckClient />;
}
