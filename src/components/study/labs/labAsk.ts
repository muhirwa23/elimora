"use client";
// "Ask about my graph": the lesson player gives the lab a way to ask the tutor for one hint about the student's
// current graph, without the lab knowing which lesson or step it is in.
import { createContext } from "react";
import type { GraphState } from "@/lib/study/place";

export type AskAboutGraph = (step: string, state: GraphState, tries: GraphState[]) => Promise<string>;

export const LabAskContext = createContext<{ ask: AskAboutGraph; step: string } | null>(null);

/** The lesson's own way to ask (it knows the lesson); the lab slot adds which step the lab is. */
export const AskFnContext = createContext<AskAboutGraph | null>(null);
