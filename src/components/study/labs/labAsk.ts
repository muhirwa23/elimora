"use client";
// "Ask about my graph": the lesson player gives the lab a way to ask the tutor for one hint about the student's
// current graph, without the lab knowing which lesson or step it is in.
import { createContext } from "react";
import type { GraphState } from "@/lib/study/place";

export type AskAboutGraph = (step: string, state: GraphState, tries: GraphState[]) => Promise<string>;

export const LabAskContext = createContext<{ ask: AskAboutGraph; step: string } | null>(null);

/** The lesson's own way to ask (it knows the lesson); the lab slot adds which step the lab is. */
export const AskFnContext = createContext<AskAboutGraph | null>(null);

/** "Review my code" (guide 08): the lesson's way to ask for a review of the code lab at a step, and to read what's left. */
export interface ReviewResult {
  review: { summary: string; issues: { line: number; kind: string; text: string; hint: string }[]; next: string } | null;
  safetyReply?: string;
  left: number;
}
export interface CodeReviewer {
  review: (step: string, code: string, run: unknown) => Promise<ReviewResult>;
  left: (step: string) => Promise<number>;
}
export const CodeReviewContext = createContext<CodeReviewer | null>(null);

/** Which lesson step the lab on the board is, for anything in it that asks the server about it. */
export const LabStepContext = createContext<string | null>(null);
