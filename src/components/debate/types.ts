import type { Feedback, Side, StudentKind, Turn } from "@/lib/debate/text";

export interface DebateSession {
  id: string;
  spaceId: string;
  motionId: string | null;
  motion: string;
  side: Side;
  rounds: 3 | 5;
  turns: Turn[];
  feedback: Feedback | null;
  status: "open" | "finished" | "abandoned";
  createdAt: string;
}
export interface SessionResponse { session: DebateSession; course: { id: string; name: string }; next: StudentKind | null; limit: number | null }
export const SIDE_LABEL: Record<Side, string> = { for: "For the motion", against: "Against the motion" };
export const KIND_LABEL: Record<Turn["kind"], string> = { opening: "Your opening", rebuttal: "Your answer", closing: "Your closing", reply: "Opponent", prompt: "Opponent" };
