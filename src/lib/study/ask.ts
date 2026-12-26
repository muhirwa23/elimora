// Checks on the tutor's answer to a raised hand in a lesson.
import type { WhiteboardStep } from "./schemas";

function stepText(st: WhiteboardStep): string {
  const parts = [st.say];
  for (const e of st.board) parts.push(e.text ?? "", e.latex ?? "", ...(e.items ?? []), ...(e.rows ?? []).flat());
  return parts.join("\n");
}

/**
 * Does the answer just copy what was already on the board (a lab's code, say) instead of answering? True when two
 * or more of the board's longer lines reappear word for word and the student didn't ask about those lines.
 */
export function echoesBoard(steps: WhiteboardStep[], recent: string, question: string): boolean {
  const said = steps.map(stepText).join("\n");
  const q = question.toLowerCase();
  const lines = [...new Set(recent.split("\n").map((l) => l.trim()).filter((l) => l.length >= 12))];
  const copied = lines.filter((l) => said.includes(l) && !q.includes(l.toLowerCase()));
  return copied.length >= 2;
}

/** An answer to a question adds explanation, never a lab or a quiz of its own. */
export function answerSteps(steps: WhiteboardStep[]): WhiteboardStep[] {
  return steps.map((st) => ({ ...st, lab: null }));
}
