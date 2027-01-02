/**
 * Whiteboard lesson engine: turns the lesson content into a list of "beats" (steps), plays them with
 * narration, keeps time for the writing animations and handles questions asked mid-lesson.
 * It has no React in it so it can be tested in node; the view subscribes with useSyncExternalStore.
 */
import type { BoardElement, CheckQuestion, WhiteboardStep } from "@/lib/study/schemas";
import { labAnswerText, normaliseLab, type Lab } from "@/lib/study/lab";
import { isKnownModel } from "@/lib/models3d/catalog";

export interface WhiteboardContent {
  title: string;
  sections: { title: string; steps: WhiteboardStep[] }[];
  offline?: boolean;
}

export type BoardEl = BoardElement & { key: string };

export interface Beat {
  key: string;
  section: number;
  /** lesson: from the lesson; question/answer: a student's question and the tutor's answer; feedback: the tutor's
   * reply to a check question; confirm: "Does that make sense?" after an answer; resume: picking the lesson back up. */
  kind: "lesson" | "question" | "answer" | "feedback" | "confirm" | "resume";
  say: string;
  board: BoardEl[];
  mark: { target: string; style: "underline" | "circle" } | null;
  pages: number[];
  /** A quick question the tutor waits on before carrying on. */
  check?: CheckQuestion | null;
  /** confirm beats: the question the answer was for (to explain it again more simply). */
  question?: string;
  /** A check question asked again after a student's question: the key of the step that first asked it. */
  checkOf?: string;
  /** A graph, spreadsheet or code box the tutor waits on while the student works in it. */
  lab?: Lab | null;
  /** Going back to a lab after a student's question: the key of the step whose lab it is. */
  labOf?: string;
}

/** How a lab ended: a task answered right or wrong, code tests run, or the student moved on. */
export interface LabOutcome {
  status: "right" | "wrong" | "done" | "skipped";
  /** Not opened: labs open only on a laptop, desktop or tablet, and this was a phone. Nothing is remembered. */
  onPhone?: true;
  value?: string;
  passed?: number;
  total?: number;
  /** A short note of what they did (their formula, code or sheet), for the tutor's memory. */
  work?: string;
  /** Graph place tasks: where the points and sliders were, for the server's own check. */
  state?: { points: Record<string, [number, number]>; params: Record<string, number> };
}

export type Status = "intro" | "playing" | "paused" | "asking" | "waiting" | "done";

/** What the tutor is waiting for while status is "waiting". */
export type Waiting = { kind: "check"; key: string } | { kind: "confirm"; key: string; question: string } | { kind: "lab"; key: string };

export interface ElementTiming {
  key: string;
  delay: number;
  duration: number;
}

export interface BeatPlan {
  elements: ElementTiming[];
  mark: { delay: number; duration: number } | null;
  /** When all writing on the board is finished (ms from the start of the beat). */
  total: number;
}

export interface LessonState {
  beats: Beat[];
  idx: number;
  status: Status;
  /** Beat whose elements are being written right now (-1 = show everything at once). */
  animIdx: number;
  /** Writing plan for animIdx. */
  plan: BeatPlan | null;
  /** Increases each time a beat (re)starts being written, so the view can restart animations. */
  animRun: number;
  /** Character of the current beat's `say` being spoken. */
  charIndex: number;
  speaking: boolean;
  rate: number;
  sound: boolean;
  reducedMotion: boolean;
  waiting: Waiting | null;
  /** Option picked for each check, by beat key. */
  answers: Record<string, number>;
  /**
   * The writing on the board is moving. False while a step waits for its voice to really start playing, and while
   * the voice is buffering, so the drawing never runs ahead of what the student hears. The view pauses the writing
   * animations while it is false.
   */
  inkRunning: boolean;
  /** The browser stopped the voice from playing without a tap (after coming back to the tab, say): "Tap to continue". */
  blocked: boolean;
  /** How each lab ended, by the key of the step it belongs to. */
  labs: Record<string, LabOutcome>;
}

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

function keyElements(beatKey: string, board: BoardElement[]): BoardEl[] {
  const seen = new Set<string>();
  // Only models from Algojua's own library are drawn; anything else the AI names becomes a plain note.
  const safe = board
    .map((el): BoardElement =>
      el.type === "model3d" && !isKnownModel(el.model ?? "") ? { id: el.id, type: "note", text: el.text || `3D model: ${el.model ?? ""}` } : el,
    )
    // An element with nothing to show would draw as an empty card, so it is left off the board.
    .map((el): BoardElement => (el.type === "list" && !el.items?.length && el.text ? { ...el, type: "text" } : el))
    .filter(hasContent);
  return safe.map((el, i) => {
    let k = `${beatKey}/${el.id || `x${i}`}`;
    if (seen.has(k)) k += `~${i}`;
    seen.add(k);
    return { ...el, key: k };
  });
}

/** Flattens sections into beats with stable, unique element keys. */
export function buildBeats(content: WhiteboardContent): Beat[] {
  const beats: Beat[] = [];
  content.sections.forEach((sec, s) => {
    sec.steps.forEach((st, i) => {
      const key = `s${s}-${i}`;
      beats.push({
        key,
        section: s,
        kind: "lesson",
        say: st.say ?? "",
        board: keyElements(key, st.board ?? []),
        mark: st.mark ? { target: String(st.mark.target), style: st.mark.style === "circle" ? "circle" : "underline" } : null,
        pages: st.pages ?? [],
        check: st.check ?? null,
        // The lab exactly as the server checks it (the lab route runs the stored lab through normaliseLab too), so
        // a lesson made before a fix to the labs shows the same answer the server marks against.
        lab: st.lab ? normaliseLab(st.lab) : null,
      });
    });
  });
  return beats;
}

/** Key of the newest element with this id at or before beat `idx`, or null. */
export function resolveMarkTarget(beats: Beat[], idx: number, target: string): string | null {
  for (let b = Math.min(idx, beats.length - 1); b >= 0; b--) {
    const hit = [...beats[b].board].reverse().find((e) => e.id === target);
    if (hit) return hit.key;
  }
  return null;
}

/** How much "ink" an element needs, roughly in characters. */
export function inkWeight(el: BoardElement): number {
  switch (el.type) {
    case "heading":
      return (el.text?.length ?? 8) * 1.1 + 6;
    case "math":
      return (el.latex?.length ?? 10) * 0.7 + 18;
    case "list":
      return (el.items ?? []).reduce((a, t) => a + t.length + 8, 0);
    case "table":
      return (el.rows ?? []).reduce((a, r) => a + r.join("").length * 0.55 + 10, 0);
    case "diagram":
      return (el.nodes?.length ?? 0) * 26 + (el.edges?.length ?? 0) * 16 + 10;
    case "model3d":
      return 30;
    default:
      return (el.text?.length ?? 10) + 4;
  }
}

const MS_PER_INK = 42;
const GAP = 220;

/**
 * Times the writing of a beat's elements so it fits the narration: elements are written one after
 * another, a little faster than the teacher speaks; long narration doesn't stretch writing too much.
 */
export function planBeat(beat: Pick<Beat, "board" | "mark">, narrationMs: number, rate = 1, reducedMotion = false, lead = 0): BeatPlan {
  if (reducedMotion) {
    return { elements: beat.board.map((e) => ({ key: e.key, delay: 0, duration: 0 })), mark: beat.mark ? { delay: 0, duration: 0 } : null, total: 0 };
  }
  const r = Math.max(0.5, rate);
  const natural = beat.board.map((e) => (inkWeight(e) * MS_PER_INK) / r);
  const sum = natural.reduce((a, b) => a + b, 0);
  const gaps = Math.max(0, beat.board.length - 1) * GAP;
  const budget = narrationMs > 0 ? Math.max(900, narrationMs * 0.82 - gaps) : sum;
  const k = sum > 0 ? Math.min(1.25, budget / sum) : 1;
  let t = 150 + lead;
  const elements = beat.board.map((e, i) => {
    const min = e.type === "diagram" || e.type === "table" || e.type === "model3d" ? 1200 : 450;
    const duration = Math.round(Math.min(9000, Math.max(min, natural[i] * k)));
    const out = { key: e.key, delay: Math.round(t), duration };
    t += duration + GAP;
    return out;
  });
  const writingEnd = beat.board.length ? t - GAP : 0;
  const mark = beat.mark ? { delay: Math.round(beat.board.length ? writingEnd + 150 : lead + Math.min(900, narrationMs * 0.3)), duration: 750 } : null;
  const total = Math.round(mark ? mark.delay + mark.duration : writingEnd);
  return { elements, mark, total };
}

/**
 * Times the rest of a beat's writing once the voice's real length is known (the plan was made from an estimate).
 * `elapsedMs` is how long the writing has run; `speechMs` how long the voice still speaks from now. Elements that
 * have started keep their timing (what is drawn stays drawn, and nothing jumps); the ones still to come are spread
 * over the speech that is left, at about 82% of it, the same rule as planBeat.
 */
export function replanRest(beat: Pick<Beat, "board" | "mark">, plan: BeatPlan, elapsedMs: number, speechMs: number, rate = 1, reducedMotion = false, lead = 0): BeatPlan {
  if (reducedMotion) return plan;
  if (elapsedMs <= 0) return planBeat(beat, speechMs, rate, false, lead);
  const r = Math.max(0.5, rate);
  const byKey = new Map(plan.elements.map((e) => [e.key, e]));
  const started = beat.board.filter((e) => (byKey.get(e.key)?.delay ?? 0) <= elapsedMs);
  const rest = beat.board.filter((e) => (byKey.get(e.key)?.delay ?? 0) > elapsedMs);
  let cursor = elapsedMs;
  for (const e of started) {
    const t = byKey.get(e.key);
    if (t && t.delay + t.duration > elapsedMs) cursor = Math.max(cursor, t.delay + t.duration + GAP);
  }
  const natural = rest.map((e) => (inkWeight(e) * MS_PER_INK) / r);
  const sum = natural.reduce((a, b) => a + b, 0);
  const gaps = Math.max(0, rest.length - 1) * GAP;
  const left = speechMs * 0.82 - (cursor - elapsedMs) - gaps;
  const budget = speechMs > 0 ? Math.max(rest.length ? 450 * rest.length : 0, left) : sum;
  const k = sum > 0 ? Math.min(1.25, budget / sum) : 1;
  const timed = new Map<string, ElementTiming>();
  let t = cursor;
  rest.forEach((e, i) => {
    const min = e.type === "diagram" || e.type === "table" || e.type === "model3d" ? 1200 : 450;
    const duration = Math.round(Math.min(9000, Math.max(min, natural[i] * k)));
    timed.set(e.key, { key: e.key, delay: Math.round(t), duration });
    t += duration + GAP;
  });
  const elements = beat.board.map((e) => timed.get(e.key) ?? byKey.get(e.key) ?? { key: e.key, delay: 0, duration: 0 });
  const writingEnd = elements.reduce((m, e) => Math.max(m, e.delay + e.duration), 0);
  let mark = plan.mark;
  if (beat.mark && (!mark || mark.delay > elapsedMs)) {
    const at = beat.board.length ? writingEnd + 150 : Math.max(elapsedMs, lead + Math.min(900, speechMs * 0.3));
    mark = { delay: Math.round(Math.max(at, elapsedMs)), duration: 750 };
  }
  const total = Math.round(mark ? Math.max(writingEnd, mark.delay + mark.duration) : writingEnd);
  return { elements, mark, total };
}

/** Time for the "Part N" title before a section's first step, when the step doesn't write its own heading. */
export const SECTION_TITLE_MS = 450;

/** True when beat `i` starts its section on the board (the view writes the section title before it). */
export function startsSection(beats: Beat[], i: number): boolean {
  const b = beats[i];
  return !!b && b.kind === "lesson" && !beats.slice(0, i).some((x) => x.kind === "lesson" && x.section === b.section);
}

/** Section start indices for the outline/progress bar. */
export function sectionStarts(beats: Beat[], sectionCount: number): number[] {
  const out: number[] = [];
  for (let s = 0; s < sectionCount; s++) {
    const i = beats.findIndex((b) => b.section === s);
    out.push(i < 0 ? (out[s - 1] ?? 0) : i);
  }
  return out;
}

/** Plain text of the last few board elements (for the "ask" request). */
export function recentBoardText(beats: Beat[], idx: number, count = 6, max = 2800): string {
  const els: BoardEl[] = [];
  for (let b = Math.min(idx, beats.length - 1); b >= 0 && els.length < count; b--) {
    for (const e of [...beats[b].board].reverse()) {
      if (els.length >= count) break;
      els.unshift(e);
    }
  }
  const text = els
    .map((e) => {
      switch (e.type) {
        case "math":
          return e.latex ?? "";
        case "list":
          return (e.items ?? []).map((t) => `- ${t}`).join("\n");
        case "table":
          return (e.rows ?? []).map((r) => r.join(" | ")).join("\n");
        case "model3d":
          return `3D model: ${e.model ?? ""}`;
        case "diagram":
          return [
            (e.nodes ?? []).map((n) => n.label).join(", "),
            (e.edges ?? []).map((x) => `${x.from} -> ${x.to}${x.label ? ` (${x.label})` : ""}`).join("; "),
          ].join("\n");
        default:
          return e.text ?? "";
      }
    })
    .filter(Boolean)
    .join("\n");
  return text.length > max ? text.slice(text.length - max) : text;
}

/** Index of the word in `text` that contains `charIndex` (word = run of non-spaces). */
export function wordAt(words: { start: number; end: number }[], charIndex: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= charIndex) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** The rest of `say` from the start of the sentence that was being spoken at `charIndex` ("" when it was finished). */
/**
 * Which steps show their quick-question card. When the tutor asks a question again after a student's question, only
 * the newest copy shows (where the student is looking), so the same question is never on the board twice.
 */
export function visibleCheckKeys(beats: Beat[]): Set<string> {
  const last = new Map<string, string>();
  for (const b of beats) if (b.check) last.set(b.checkOf ?? b.key, b.key);
  return new Set(last.values());
}

export function restOfSpeech(say: string, charIndex: number): string {
  if (charIndex <= 0 || charIndex >= say.trim().length) return charIndex <= 0 ? say : "";
  let start = 0;
  const re = /[.!?]\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(say)) && m.index + m[0].length <= charIndex) start = m.index + m[0].length;
  return say.slice(start).trim();
}

/** What the tutor says after a check question is answered. */
/** What the tutor says after an answer: a wrong pick hears why it's wrong, then the right answer and why. */
export function checkFeedback(check: CheckQuestion, picked: number): string {
  const right = picked === check.answer;
  const why = check.explain ? ` ${sentence(check.explain)}` : "";
  if (right) return `That's right!${why}`;
  const notThis = check.whyNot?.[picked]?.trim();
  const wrongPart = notThis ? ` "${check.options[picked]}" isn't it: ${sentence(notThis, false)}` : "";
  return `Not quite.${wrongPart} The answer is "${check.options[check.answer]}".${why}`;
}

/** Why the picked option is wrong, for the card; empty when the lesson gave no reason. */
export function whyNotText(check: CheckQuestion, picked: number): string {
  return picked === check.answer ? "" : (check.whyNot?.[picked]?.trim() ?? "");
}

function sentence(t: string, capital = true): string {
  const s = t.trim();
  const c = capital ? s.charAt(0).toUpperCase() + s.slice(1) : s.charAt(0).toLowerCase() + s.slice(1);
  return /[.!?]$/.test(c) ? c : `${c}.`;
}

function hasContent(el: BoardElement): boolean {
  const t = (v?: string) => Boolean(v && v.trim());
  switch (el.type) {
    case "math":
      return t(el.latex) || t(el.text);
    case "list":
      return Boolean(el.items?.some((i) => t(i)));
    case "table":
      return Boolean(el.rows?.length);
    case "diagram":
      return Boolean(el.nodes?.length);
    case "model3d":
      return t(el.model);
    default:
      return t(el.text);
  }
}

export function splitWords(text: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export interface Narrator {
  speak(
    text: string,
    opts: {
      rate: number;
      muted: boolean;
      onBoundary: (c: number) => void;
      onStart: () => void;
      onEnd: () => void;
      /** The step's whole line and where `text` starts in it, so a voice may restart a cut-off sentence from its beginning. */
      full?: string;
      from?: number;
      /** The voice is really playing again after buffering (onStart is the first time it plays). */
      onPlaying?: () => void;
      /** The voice stopped to buffer: the writing waits for it. */
      onWaiting?: () => void;
      /** How long the voice will really speak from now, in ms, once the audio's length is known. */
      onDuration?: (ms: number) => void;
      /** The browser won't play the voice without a tap. */
      onBlocked?: () => void;
      /** The phone paused the voice itself (another app took the sound, headphones came out): wait for a tap. */
      onPaused?: () => void;
    },
  ): { cancel(): void };
  estimate(text: string, rate: number): number;
}

export interface AskResult {
  steps: WhiteboardStep[];
}

export interface EngineDeps {
  narrator: Narrator;
  ask?: (input: { question: string; sectionTitle: string; recent: string }, signal: AbortSignal) => Promise<AskResult>;
  /** Told about each answer to a quick question from the lesson itself ("s0-2"), so the tutor can remember it. */
  onCheckAnswer?: (info: { step: string; choice: number }) => void;
  /** Told how a lab from the lesson itself ended, so the tutor can remember it. */
  onLabResult?: (info: { step: string; outcome: LabOutcome }) => void;
  /** The lesson starts again from the beginning (Start, Restart lesson): work kept from the last run is forgotten. */
  onNewRun?: () => void;
  now?: () => number;
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/**
 * Longest a step's writing waits for its voice to start. The voice falls back to the device's own voice after 6 s,
 * so this only matters when nothing at all can speak; then the board must still move on.
 */
export const INK_WAIT_MAX_MS = 8000;

/** Pause after the teacher stops talking, before the next step. */
export const STEP_GAP_MS = 650;
/** After the tutor asks something (even a question they answer themselves), a moment to think. */
export const QUESTION_GAP_MS = 1100;
/** Before a new part of the lesson, the pause a teacher takes to step back and start a new topic. */
export const SECTION_GAP_MS = 1200;

/**
 * The pause after beat `i` before the next one starts, like a teacher's natural pacing: a short breath between
 * steps, longer after a question, longest before a new part. Faster playback shortens it.
 */
export function gapAfter(beats: Beat[], i: number, rate = 1): number {
  const beat = beats[i];
  const r = rate > 0 ? rate : 1;
  if (!beat) return STEP_GAP_MS / r;
  let ms = STEP_GAP_MS;
  if (/\?["')\]]?\s*$/.test(beat.say)) ms = QUESTION_GAP_MS;
  if (i + 1 < beats.length && startsSection(beats, i + 1)) ms = Math.max(ms, SECTION_GAP_MS);
  return Math.round(ms / r);
}

/** What the tutor says when a lab ends: the answer for a task, the tests for code, nothing when the student moves on. */
export function labFeedback(lab: Lab, o: LabOutcome): string {
  if (o.status === "skipped" || o.status === "done") return "";
  if (lab.kind === "code") {
    const why = lab.task?.explain ? ` ${sentence(lab.task.explain, false)}` : "";
    if (o.total && o.passed === o.total) return `All ${o.total} tests pass. Well done.`;
    return `${o.passed ?? 0} of ${o.total ?? 0} tests pass, so not quite yet.${why} You can keep working on it in the lab.`;
  }
  const t = lab.task;
  if (lab.kind === "graph" && t?.place) {
    // The lab itself showed the exact check; the tutor says how it went and why, without reading out the spot.
    const why = t.explain ? ` ${sentence(t.explain, false)}` : "";
    return o.status === "right" ? `That's right.${why}` : `Not quite yet.${why} You can keep trying it on the graph.`;
  }
  if (!t || t.answer === undefined) return "";
  const ans = labAnswerText(t, formatAnswer);
  const why = t.explain ? ` ${sentence(t.explain, false)}` : "";
  return o.status === "right" ? `That's right: ${ans}.${why}` : `Not quite. The answer is ${ans}.${why}`;
}

function formatAnswer(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString("en-US") : String(Number(n.toPrecision(8)));
}

export class LessonEngine {
  private state: LessonState;
  private listeners = new Set<() => void>();
  private handle: { cancel(): void } | null = null;
  private timer: unknown = null;
  private resumeChar = 0;
  /** Narration for the current beat has finished; only the gap timer is left. */
  private narrated = false;
  /** Writing clock for the beat being written (pause-aware). */
  private writeStartedAt = 0;
  private writeElapsed = 0;
  private askAbort: AbortController | null = null;
  /** Where a question stopped the lesson: the rest of the sentence, or a check question still to answer. */
  private interrupted: { section: number; rest: string; check: CheckQuestion | null; checkKey?: string; labKey?: string } | null = null;
  private askSeq = 0;
  /** Counts narrations, so a callback from a voice that was stopped can't touch the step that followed. */
  private narrationSeq = 0;
  /** Safety timer: starts the writing if the voice never starts. */
  private inkTimer: unknown = null;
  /** Speech length the current plan was made for, and the lead before the first element (section title). */
  private planSpeechMs = 0;
  private lead = 0;
  /** The lesson was playing when the page was hidden: it plays again when the student comes back. */
  private resumeOnShow = false;
  /** The page is hidden (between hide() and show()). */
  private hidden = false;
  private readonly now: () => number;
  private readonly setTimer: (f: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  /** Labs open only on a laptop, desktop or tablet; on a phone the lesson goes on past them (see setLabsHere). */
  private labsHere = true;

  constructor(
    private content: WhiteboardContent,
    private deps: EngineDeps,
  ) {
    this.now = deps.now ?? (() => Date.now());
    this.setTimer = deps.setTimer ?? ((f, ms) => setTimeout(f, ms));
    this.clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.state = {
      beats: buildBeats(content),
      idx: 0,
      status: "intro",
      animIdx: -1,
      plan: null,
      animRun: 0,
      charIndex: 0,
      speaking: false,
      rate: 1,
      sound: true,
      reducedMotion: false,
      waiting: null,
      answers: {},
      labs: {},
      inkRunning: true,
      blocked: false,
    };
  }

  /* store */
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  getState = () => this.state;
  private set(patch: Partial<LessonState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((f) => f());
  }

  get sectionTitles() {
    return this.content.sections.map((s) => s.title);
  }

  /* internals */
  private stopNarration() {
    this.narrationSeq++;
    if (this.handle) this.handle.cancel();
    this.handle = null;
    if (this.timer != null) this.clearTimer(this.timer);
    this.timer = null;
    if (this.inkTimer != null) this.clearTimer(this.inkTimer);
    this.inkTimer = null;
  }

  /** Writing time so far for the beat being written. */
  private writeElapsedNow() {
    return this.writeElapsed + (this.writeStartedAt ? this.now() - this.writeStartedAt : 0);
  }

  /** The voice is really playing: the writing (and its clock) runs. */
  private startInk() {
    if (this.inkTimer != null) this.clearTimer(this.inkTimer);
    this.inkTimer = null;
    if (!this.writeStartedAt) this.writeStartedAt = this.now();
    if (!this.state.inkRunning) this.set({ inkRunning: true });
  }

  /** The voice stopped to buffer: the writing waits with it. */
  private holdInk() {
    this.pauseWriteClock();
    if (this.state.inkRunning) this.set({ inkRunning: false });
  }

  /** The voice's real length is known: the writing still to come is fitted to it. */
  private fitToSpeech(ms: number) {
    const { plan, animIdx, idx, beats } = this.state;
    if (!plan || animIdx !== idx || !(ms > 0)) return;
    const elapsed = this.writeElapsedNow();
    // The plan already fits (or nothing is left to draw).
    if (elapsed <= 0 && Math.abs(ms - this.planSpeechMs) < 120) return;
    if (elapsed > 0 && elapsed >= plan.total) return;
    const next = replanRest(beats[idx], plan, elapsed, ms, this.state.rate, this.state.reducedMotion, this.lead);
    this.planSpeechMs = elapsed + ms;
    this.set({ plan: next });
  }

  private pauseWriteClock() {
    if (this.writeStartedAt) this.writeElapsed += this.now() - this.writeStartedAt;
    this.writeStartedAt = 0;
  }

  private writeRemaining() {
    const plan = this.state.animIdx === this.state.idx ? this.state.plan : null;
    if (!plan) return 0;
    return Math.max(0, plan.total - this.writeElapsedNow());
  }

  private narrate() {
    this.stopNarration();
    const beat = this.state.beats[this.state.idx];
    if (!beat) return;
    this.narrated = false;
    this.pauseWriteClock();
    const from = this.resumeChar;
    const text = beat.say.slice(from);
    const silent = !this.state.sound || !text.trim();
    // The writing starts when the voice really starts playing (onStart below), so the two stay together. With the
    // voice off (captions only), or nothing to say, it starts at once.
    if (silent) this.startInk();
    else {
      if (this.state.inkRunning || this.state.blocked) this.set({ inkRunning: false, blocked: false });
      this.inkTimer = this.setTimer(() => {
        this.inkTimer = null;
        if (this.state.status !== "playing") return;
        this.startInk();
        // No voice has started at all (the audio never played and no other voice took over): the lesson goes on
        // without it, after about the time the step would take to say, and the usual pause.
        const seq = this.narrationSeq;
        const speakMs = this.deps.narrator.estimate(text, this.state.rate);
        this.timer = this.setTimer(() => {
          this.timer = null;
          if (seq !== this.narrationSeq || this.state.status !== "playing" || this.narrated) return;
          this.handle?.cancel();
          this.handle = null;
          this.narrationSeq++; // a voice that starts this late is ignored
          this.narrated = true;
          this.resumeChar = beat.say.length;
          this.set({ speaking: false, charIndex: beat.say.length });
          if (this.waitIfNeeded()) return;
          if (this.state.idx < this.state.beats.length - 1) this.go(this.state.idx + 1, true);
          else this.finish();
        }, Math.max(speakMs, this.writeRemaining()) + gapAfter(this.state.beats, this.state.idx, this.state.rate));
      }, INK_WAIT_MAX_MS);
    }
    if (!text.trim()) {
      this.narrated = true;
      if (!this.waitIfNeeded()) this.scheduleAdvance(Math.max(400, this.writeRemaining() + 300));
      return;
    }
    const seq = this.narrationSeq;
    const live = () => seq === this.narrationSeq && this.state.status === "playing";
    this.handle = this.deps.narrator.speak(text, {
      rate: this.state.rate,
      muted: !this.state.sound,
      full: beat.say,
      from,
      onBoundary: (c) => {
        if (seq !== this.narrationSeq) return;
        const at = Math.max(0, from + c);
        this.resumeChar = at;
        this.set({ charIndex: at });
      },
      onStart: () => {
        if (!live()) return;
        // A voice that starts after the writing gave up waiting: it speaks the step, and its end moves on.
        if (this.timer != null && !this.narrated) {
          this.clearTimer(this.timer);
          this.timer = null;
        }
        this.startInk();
        this.set({ speaking: true });
      },
      onPlaying: () => live() && this.startInk(),
      onWaiting: () => live() && this.holdInk(),
      onDuration: (ms) => live() && this.fitToSpeech(ms),
      onBlocked: () => {
        if (!live()) return;
        // Nothing can play until the student taps: stop here, and the view shows "Tap to continue".
        this.stopNarration();
        this.pauseWriteClock();
        this.set({ status: "paused", speaking: false, blocked: true, inkRunning: true });
      },
      onPaused: () => {
        if (!live()) return;
        // The phone paused the voice (a call, another app's sound, headphones out): the lesson pauses with it,
        // instead of showing "playing" while nothing plays. "Tap to continue" picks it up from that sentence.
        this.stopNarration();
        this.pauseWriteClock();
        this.set({ status: "paused", speaking: false, blocked: true, inkRunning: true });
      },
      onEnd: () => {
        if (seq !== this.narrationSeq) return;
        this.startInk();
        this.handle = null;
        this.narrated = true;
        this.resumeChar = beat.say.length;
        this.set({ speaking: false, charIndex: beat.say.length });
        if (!this.waitIfNeeded()) this.scheduleAdvance(Math.max(gapAfter(this.state.beats, this.state.idx, this.state.rate), this.writeRemaining() + 250));
      },
    });
  }

  /** At the end of a step with a check question or a "Does that make sense?", stop and wait for the student. */
  private waitIfNeeded(): boolean {
    const beat = this.state.beats[this.state.idx];
    if (!beat || this.state.status !== "playing") return false;
    const labKey = beat.labOf ?? beat.key;
    if (beat.lab && this.state.labs[labKey] === undefined && !this.labsHere) {
      // On a phone the board shows a note in the lab's place and the lesson goes on. The lab isn't marked as skipped
      // or failed anywhere: nothing goes to the student's memory or mastery.
      this.set({ labs: { ...this.state.labs, [labKey]: { status: "skipped", onPhone: true } } });
    } else if (beat.lab && this.state.labs[labKey] === undefined) {
      this.pauseWriteClock();
      this.set({ status: "waiting", waiting: { kind: "lab", key: beat.key } });
      return true;
    }
    if (beat.check && this.state.answers[beat.key] === undefined) {
      this.pauseWriteClock();
      this.set({ status: "waiting", waiting: { kind: "check", key: beat.key } });
      return true;
    }
    if (beat.kind === "confirm") {
      this.pauseWriteClock();
      this.set({ status: "waiting", waiting: { kind: "confirm", key: beat.key, question: beat.question ?? "" } });
      return true;
    }
    return false;
  }

  private scheduleAdvance(ms: number) {
    if (this.timer != null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (this.state.status !== "playing") return;
      if (this.state.idx < this.state.beats.length - 1) this.go(this.state.idx + 1, true);
      else this.finish();
    }, ms);
  }

  private finish() {
    this.stopNarration();
    this.pauseWriteClock();
    this.set({ status: "done", speaking: false, inkRunning: true });
  }

  /** Moves to beat i; when `animate`, its elements are written as it plays. */
  private go(i: number, animate: boolean) {
    const beats = this.state.beats;
    const idx = Math.max(0, Math.min(beats.length - 1, i));
    this.stopNarration();
    this.resumeChar = 0;
    this.narrated = false;
    this.writeElapsed = 0;
    this.writeStartedAt = 0;
    const beat = beats[idx];
    const lead = startsSection(beats, idx) && beat.board[0]?.type !== "heading" ? SECTION_TITLE_MS : 0;
    this.lead = this.state.reducedMotion ? 0 : lead;
    this.planSpeechMs = this.deps.narrator.estimate(beat.say, this.state.rate);
    const plan = animate ? planBeat(beat, this.planSpeechMs, this.state.rate, this.state.reducedMotion, this.lead) : null;
    this.set({
      idx,
      animIdx: animate ? idx : -1,
      plan,
      animRun: this.state.animRun + 1,
      charIndex: 0,
      speaking: false,
      waiting: null,
      inkRunning: true,
    });
    if (this.state.status === "playing") this.narrate();
  }

  /** Leaves a waiting state the way a pause would, so the step buttons work from there. */
  private unwait() {
    if (this.state.status === "waiting") this.set({ status: "paused", waiting: null });
  }

  /* public controls */
  /** Starts the lesson, from part `section` or a specific beat `stepKey` (e.g. a lab linked from "Your next step"). */
  start(section = 0, stepKey?: string) {
    this.interrupted = null;
    try {
      this.deps.onNewRun?.();
    } catch {
      /* forgetting old work never stops the lesson */
    }
    const beats = buildBeats(this.content);
    this.set({ status: "playing", answers: {}, labs: {}, waiting: null, beats });
    const byStep = stepKey ? beats.findIndex((b) => b.key === stepKey) : -1;
    const i = byStep >= 0 ? byStep : section > 0 ? beats.findIndex((b) => b.section === section) : 0;
    this.go(Math.max(0, i), true);
  }

  play() {
    this.resumeOnShow = false;
    const st = this.state.status;
    if (st === "intro" || st === "done") return this.start();
    if (st !== "paused") return;
    this.set({ status: "playing", blocked: false });
    if (this.narrated) {
      this.startInk();
      this.scheduleAdvance(Math.max(gapAfter(this.state.beats, this.state.idx, this.state.rate), this.writeRemaining() + 250));
    } else this.narrate();
  }

  pause() {
    this.resumeOnShow = false;
    if (this.state.status !== "playing") return;
    this.stopNarration();
    this.pauseWriteClock();
    this.set({ status: "paused", speaking: false, inkRunning: true });
  }

  /**
   * The page was hidden (another app or tab): the lesson pauses, and remembers it was playing. A question being
   * answered counts as playing: its answer waits for the student to come back.
   */
  hide() {
    this.hidden = true;
    const playing = this.state.status === "playing" || this.state.status === "asking";
    this.pause();
    this.resumeOnShow = playing;
  }

  /**
   * The student came back: a lesson that was playing when they left plays on, from the start of the sentence it
   * stopped in. If the browser then won't play the voice without a tap, the view shows "Tap to continue".
   */
  show() {
    this.hidden = false;
    if (!this.resumeOnShow) return;
    this.resumeOnShow = false;
    if (this.state.status === "paused") this.play();
  }

  toggle() {
    if (this.state.status === "playing") this.pause();
    else this.play();
  }

  next() {
    if (this.state.status === "asking") return;
    if (this.state.status === "waiting") this.set({ status: "playing", waiting: null }); // skipping the question
    if (this.state.idx >= this.state.beats.length - 1) {
      if (this.state.status !== "intro") this.finish();
      return;
    }
    if (this.state.status === "done" || this.state.status === "intro") this.set({ status: "paused" });
    this.go(this.state.idx + 1, this.state.status === "playing");
  }

  prev() {
    if (this.state.status === "asking") return;
    this.unwait();
    if (this.state.status === "done" || this.state.status === "intro") this.set({ status: "paused" });
    // Like a music player: first go back to the start of this step, then to the one before.
    const back = this.state.charIndex > 12 && this.state.status === "playing" ? this.state.idx : this.state.idx - 1;
    this.go(back, this.state.status === "playing");
  }

  goTo(i: number) {
    if (this.state.status === "asking") return;
    if (this.state.status === "waiting") this.set({ status: "playing", waiting: null });
    if (this.state.status === "done" || this.state.status === "intro") this.set({ status: "playing" });
    this.go(i, this.state.status === "playing");
  }

  jumpSection(s: number) {
    const i = this.state.beats.findIndex((b) => b.section === s);
    if (i >= 0) this.goTo(i);
  }

  restart() {
    this.cancelAsk();
    this.start();
  }

  /** Whether labs open on this device. Turning them off while the tutor waits on a lab moves the lesson on. */
  setLabsHere(here: boolean) {
    if (this.labsHere === here) return;
    this.labsHere = here;
    const w = this.state.waiting;
    if (here || this.state.status !== "waiting" || w?.kind !== "lab") return;
    const i = this.state.beats.findIndex((b) => b.key === w.key);
    const beat = this.state.beats[i];
    const step = beat?.labOf ?? beat?.key;
    if (!beat?.lab || !step) return;
    this.set({ labs: { ...this.state.labs, [step]: { status: "skipped", onPhone: true } }, status: "playing", waiting: null });
    if (i + 1 < this.state.beats.length) this.go(i + 1, true);
    else this.finish();
  }

  setRate(rate: number) {
    this.set({ rate });
    if (this.state.status === "playing" && !this.narrated) this.narrate();
  }

  setSound(sound: boolean) {
    this.set({ sound });
    if (this.state.status === "playing" && !this.narrated) this.narrate();
  }

  setReducedMotion(reducedMotion: boolean) {
    if (reducedMotion !== this.state.reducedMotion) this.set({ reducedMotion });
  }

  /** The student's answer to the check question the tutor is waiting on. */
  answerCheck(choice: number) {
    const w = this.state.waiting;
    if (this.state.status !== "waiting" || w?.kind !== "check") return;
    const i = this.state.beats.findIndex((b) => b.key === w.key);
    const beat = this.state.beats[i];
    if (!beat?.check || choice < 0 || choice >= beat.check.options.length) return;
    const fb: Beat = { key: `${beat.key}/fb`, section: beat.section, kind: "feedback", say: checkFeedback(beat.check, choice), board: [], mark: null, pages: beat.pages };
    const beats = [...this.state.beats];
    beats.splice(i + 1, 0, fb);
    // An answer to a question asked again also answers the step that first asked it, so both cards show it.
    const answers = { ...this.state.answers, [beat.key]: choice, ...(beat.checkOf ? { [beat.checkOf]: choice } : {}) };
    const step = beat.checkOf ?? beat.key;
    if (/^s\d+-\d+$/.test(step)) {
      try {
        this.deps.onCheckAnswer?.({ step, choice });
      } catch {
        /* remembering the answer never stops the lesson */
      }
    }
    this.set({ beats, answers, status: "playing", waiting: null });
    this.go(i + 1, true);
  }

  /** The student finished (or skipped) the lab the tutor is waiting on. */
  finishLab(outcome: LabOutcome) {
    const w = this.state.waiting;
    if (this.state.status !== "waiting" || w?.kind !== "lab") return;
    const i = this.state.beats.findIndex((b) => b.key === w.key);
    const beat = this.state.beats[i];
    if (!beat?.lab) return;
    const step = beat.labOf ?? beat.key;
    const say = labFeedback(beat.lab, outcome);
    const beats = [...this.state.beats];
    if (say) beats.splice(i + 1, 0, { key: `${beat.key}/lab`, section: beat.section, kind: "feedback", say, board: [], mark: null, pages: beat.pages });
    if (/^s\d+-\d+$/.test(step)) {
      try {
        this.deps.onLabResult?.({ step, outcome });
      } catch {
        /* remembering the lab never stops the lesson */
      }
    }
    this.set({ beats, labs: { ...this.state.labs, [step]: outcome }, status: "playing", waiting: null });
    if (i + 1 < beats.length) this.go(i + 1, true);
    else this.finish();
  }

  /** "Yes, carry on" after an answer: the tutor picks the lesson up where the question stopped it. */
  continueLesson() {
    const w = this.state.waiting;
    if (this.state.status !== "waiting" || w?.kind !== "confirm") return;
    const at = this.state.beats.findIndex((b) => b.key === w.key);
    const back: Beat[] = [];
    const it = this.interrupted;
    if (it?.rest) back.push({ key: `${w.key}/r`, section: it.section, kind: "resume", say: `So, back to where we were. ${it.rest}`, board: [], mark: null, pages: [] });
    if (it?.labKey) {
      const orig = this.state.beats.find((b) => b.key === it.labKey);
      if (orig?.lab) back.push({ key: `${w.key}/l`, section: it.section, kind: "resume", say: back.length ? "" : "Now, back to the lab.", board: [], mark: null, pages: [], lab: orig.lab, labOf: it.labKey });
    }
    if (it?.check)
      back.push({ key: `${w.key}/c`, section: it.section, kind: "resume", say: back.length ? "" : "Now, back to my question.", board: [], mark: null, pages: [], check: it.check, checkOf: it.checkKey });
    this.interrupted = null;
    const beats = [...this.state.beats];
    beats.splice(at + 1, 0, ...back);
    this.set({ beats, status: "playing", waiting: null });
    if (at + 1 < beats.length) this.go(at + 1, true);
    else this.finish();
  }

  /** "Explain it more simply" after an answer. */
  explainSimpler() {
    const w = this.state.waiting;
    if (this.state.status !== "waiting" || w?.kind !== "confirm") return Promise.resolve(false);
    return this.ask(`Please explain that again more simply: ${w.question}`, { shown: "Can you explain that more simply?", keepPlace: true });
  }

  /**
   * Stops the lesson (mid-sentence if need be), writes the student's question on the board, asks the tutor and
   * plays the answer, then asks "Does that make sense?". Resolves true when the answer is playing, false when the
   * question was cancelled; throws (after undoing the question note) if the request fails.
   */
  async ask(question: string, opts: { shown?: string; keepPlace?: boolean } = {}): Promise<boolean> {
    const q = question.trim();
    if (!q || !this.deps.ask || this.state.status === "asking") return false;
    const wasIntro = this.state.status === "intro" || this.state.status === "done";
    const at0 = this.state.idx;
    const cur0 = this.state.beats[at0];
    // Remember where the lesson was, so it can pick up from there after the answer.
    if (!opts.keepPlace) {
      const w = this.state.waiting;
      const waitingOnCheck = w?.kind === "check" && !!cur0?.check;
      // A step's quick question is still to come (or still waiting for its answer): ask it again after the answer.
      const unanswered = cur0?.check && this.state.answers[cur0.key] === undefined ? cur0.check : null;
      const labKey = cur0?.lab && this.state.labs[cur0.labOf ?? cur0.key] === undefined ? (cur0.labOf ?? cur0.key) : undefined;
      const midSentence =
        !wasIntro && !waitingOnCheck && !this.narrated && (cur0?.kind === "lesson" || cur0?.kind === "resume") ? restOfSpeech(cur0.say, this.resumeChar) : "";
      this.interrupted = wasIntro
        ? null
        : { section: cur0?.section ?? 0, rest: midSentence, check: unanswered, checkKey: unanswered ? (cur0?.checkOf ?? cur0?.key) : undefined, labKey };
    }
    this.stopNarration();
    this.pauseWriteClock();
    const seq = ++this.askSeq;
    const at = wasIntro ? Math.max(0, this.state.idx) : this.state.idx;
    const cur = this.state.beats[at];
    const qBeat: Beat = {
      key: `q${seq}`,
      section: cur?.section ?? 0,
      kind: "question",
      say: "",
      board: [{ key: `q${seq}/note`, id: `q${seq}`, type: "note", text: opts.shown ?? q }],
      mark: null,
      pages: [],
    };
    const recent = recentBoardText(this.state.beats, at);
    const sectionTitle = this.content.sections[cur?.section ?? 0]?.title ?? "";
    const beats = [...this.state.beats];
    const insertAt = wasIntro && this.state.status === "intro" ? 0 : at + 1;
    beats.splice(insertAt, 0, qBeat);
    const savedIdx = this.state.idx;
    const savedStatus = this.state.status;
    const savedWaiting = this.state.waiting;
    this.resumeChar = 0;
    this.set({
      beats,
      idx: insertAt,
      status: "asking",
      waiting: null,
      animIdx: insertAt,
      plan: planBeat(qBeat, 0, 1, this.state.reducedMotion),
      animRun: this.state.animRun + 1,
      charIndex: 0,
      speaking: false,
      inkRunning: true,
      blocked: false,
    });
    const ctrl = new AbortController();
    this.askAbort = ctrl;
    try {
      const res = await this.deps.ask({ question: q, sectionTitle, recent }, ctrl.signal);
      if (ctrl.signal.aborted || seq !== this.askSeq) return false;
      const steps = (res.steps ?? []).filter((s) => s && (s.say || s.board?.length));
      if (!steps.length) throw new Error("The tutor didn't send an answer.");
      const answers: Beat[] = steps.map((st, k) => {
        const key = `a${seq}-${k}`;
        return {
          key,
          section: qBeat.section,
          kind: "answer",
          say: st.say ?? "",
          board: keyElements(key, st.board ?? []),
          mark: st.mark ? { target: String(st.mark.target), style: st.mark.style === "circle" ? "circle" : "underline" } : null,
          pages: st.pages ?? [],
        };
      });
      // A real tutor checks the answer landed before going on.
      answers.push({ key: `c${seq}`, section: qBeat.section, kind: "confirm", say: "Does that make sense?", board: [], mark: null, pages: [], question: q });
      const b2 = [...this.state.beats];
      const qi = b2.findIndex((b) => b.key === qBeat.key);
      b2.splice(qi + 1, 0, ...answers);
      this.askAbort = null;
      if (this.hidden) {
        // The answer came while the student was away: it waits, and plays when they come back.
        this.set({ beats: b2, status: "paused" });
        this.go(qi + 1, true);
        this.resumeOnShow = true;
        return true;
      }
      this.set({ beats: b2, status: "playing" });
      this.go(qi + 1, true);
      return true;
    } catch (e) {
      if (ctrl.signal.aborted || seq !== this.askSeq) return false;
      this.askAbort = null;
      if (savedStatus === "waiting") {
        this.removeBeat(qBeat.key, savedIdx, "waiting");
        this.set({ waiting: savedWaiting });
      } else this.removeBeat(qBeat.key, savedIdx, savedStatus === "intro" ? "intro" : "paused");
      throw e;
    }
  }

  /** Stops waiting for an answer and takes the question note off the board. */
  cancelAsk() {
    if (this.state.status !== "asking") return;
    this.askAbort?.abort();
    this.askAbort = null;
    this.askSeq++;
    this.interrupted = null;
    const q = this.state.beats[this.state.idx];
    this.removeBeat(q?.key ?? "", Math.max(0, this.state.idx - 1), "paused");
  }

  private removeBeat(key: string, idx: number, status: Status) {
    const beats = this.state.beats.filter((b) => b.key !== key);
    this.resumeChar = 0;
    this.narrated = false;
    this.set({ beats, idx: Math.max(0, Math.min(beats.length - 1, idx)), status, waiting: null, animIdx: -1, plan: null, animRun: this.state.animRun + 1, charIndex: 0, speaking: false, inkRunning: true });
  }

  /** Stops sound and timers (on unmount). Safe to call more than once; the engine can be used again. */
  dispose() {
    this.askAbort?.abort();
    this.stopNarration();
    if (this.state.status === "asking") this.cancelAsk();
    if (this.state.status === "playing") {
      this.pauseWriteClock();
      this.set({ status: "paused", speaking: false, inkRunning: true });
    }
  }
}
