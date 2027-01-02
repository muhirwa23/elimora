import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity, studySetAccess } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { recordOutcomes, safely } from "@/lib/memory";
import { scrub } from "@/lib/memory/core";
import { checkLabAnswer, describeLab, graphStateSchema as graphState, labAnswerText, normaliseLab, type Lab } from "@/lib/study/lab";
import { checkPlacement, fmt, resolveState } from "@/lib/study/place";

const body = z.object({
  step: z.string().regex(/^s\d{1,3}-\d{1,3}$/),
  status: z.enum(["right", "wrong", "done", "skipped"]),
  value: z.string().max(40).optional(),
  passed: z.number().int().min(0).max(20).optional(),
  total: z.number().int().min(0).max(20).optional(),
  work: z.string().max(300).optional(),
  clientId: z.string().max(64).optional(),
  /** Graph place tasks: where the student's points and sliders were. Checked here; the browser's "right" is ignored. */
  state: graphState.optional(),
});

interface Content {
  title?: string;
  sections?: { title?: string; steps?: { lab?: unknown }[] }[];
}

/**
 * How a lab in a whiteboard lesson ended, remembered like a quiz answer. A number answer is checked here against
 * the lesson's own key (never the browser's word); code tests run in the student's browser, so they count half.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/lab">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const input = body.parse(await readJson(req));
  const [set] = await db()<{ spaceId: string; documentId: string | null; kind: string; title: string; content: Content | null }[]>`
    select space_id, document_id, kind, title, content from study_sets where id = ${id}`;
  if (!set || set.kind !== "whiteboard") throw notFound();
  await studySetAccess(user, set, id);
  const [s, i] = input.step.slice(1).split("-").map(Number);
  const section = set.content?.sections?.[s];
  // The same lab the page shows: the page builds its lesson with normaliseLab on the stored lab too (lesson.ts
  // buildBeats), so an older lesson is marked against the answer the student was shown.
  const lab: Lab | null = section?.steps?.[i]?.lab ? normaliseLab(section.steps[i].lab) : null;
  if (!lab) throw badRequest("That lab isn't in this lesson.");
  const label = section?.title || set.content?.title || set.title;
  if (input.status === "skipped") return Response.json({ remembered: false });

  let outcome: number | null = null;
  let weight = 1;
  let mistake: string | null = null;
  if (lab.kind === "code") {
    const total = lab.tests.length;
    if (total) {
      const passed = Math.min(input.passed ?? 0, total);
      outcome = passed / total;
      weight = 0.5;
      if (passed < total) mistake = `Code passed ${passed} of ${total} tests in the lab.`;
    }
  } else if (lab.kind === "graph" && lab.task?.place && (input.status === "right" || input.status === "wrong")) {
    // The placement is judged here from the points' positions, by the lesson's rules (fixed points stay put, points
    // on a curve sit on it, sliders stay in range). Without positions there is nothing right to record.
    const result = input.state ? checkPlacement(lab, input.state) : null;
    // A spot the check can't judge (the curve isn't defined there) is no outcome at all.
    if (!result || result.counts) {
      outcome = result?.ok ? 1 : 0;
      if (outcome === 0) mistake = placeMistake(lab, input.state ?? null);
    }
    if (result) input.work = result.work;
  } else if (lab.task?.answer !== undefined && (input.status === "right" || input.status === "wrong")) {
    const ok = checkLabAnswer(lab.task, input.value ?? "");
    outcome = ok ? 1 : 0;
    if (!ok) mistake = `Got ${input.value?.trim() || "no answer"} instead of ${labAnswerText(lab.task)} in the ${lab.kind === "sheet" ? "spreadsheet" : "graph"} lab.`;
  }

  let saved: boolean | undefined;
  if (outcome !== null) {
    saved = await safely("lab", () =>
      recordOutcomes(user.id, set.spaceId, [
        {
          label,
          outcome: outcome!,
          kind: "lab",
          weight,
          mistake,
          detail: { lab: describeLab(lab).slice(0, 120), ...(lab.task?.prompt ? { question: lab.task.prompt.slice(0, 160) } : {}), ...(input.work ? { work: scrub(input.work, 300) } : {}), step: input.step },
          source: { type: "study_set", id },
          // A second go at the same lab counts for less (it may be remembered rather than understood).
          items: [{ ref: `${id}:${input.step}:lab`, outcome: outcome!, type: lab.kind === "code" ? "code" : "lab", weight: weight }],
          clientId: input.clientId,
        },
      ]),
    );
  }
  await recordActivity(user.id, set.spaceId);
  return Response.json({ remembered: saved === true, correct: outcome === null ? null : outcome >= 0.7 });
});

/** The wrong spot in words the app writes itself, so the class view can count the most common one. */
function placeMistake(lab: Extract<Lab, { kind: "graph" }>, state: z.infer<typeof graphState> | null): string {
  const place = lab.task!.place!;
  if (!state) return "Didn't place the point in the graph lab.";
  const r = resolveState(lab, state);
  if (place.kind === "through" && place.param) return `Set ${place.param} to ${fmt(r.params[place.param] ?? NaN)} in the graph lab.`;
  const id = place.kind === "slopeIs" ? (place.other ?? place.point) : place.point;
  const p = id ? r.points[id] : undefined;
  if (!id || !p || !Number.isFinite(p.y)) return "Didn't place the point in the graph lab.";
  return `Placed ${id} at (${fmt(p.x)}, ${fmt(p.y)}) in the graph lab.`;
}
