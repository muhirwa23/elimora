import { z } from "zod";
import { MOTION_MAX_CHARS } from "./text";

export const motionInput = z.object({
  text: z.string().trim().min(8, "Write the motion in a full sentence.").max(MOTION_MAX_CHARS, `Keep the motion under ${MOTION_MAX_CHARS} characters.`),
  sourceDocumentIds: z.array(z.string().uuid()).max(10).default([]),
});
export const settingsInput = z.object({ allowStudentMotions: z.boolean() });
export const startInput = z
  .object({
    motionId: z.string().uuid().optional(),
    motionText: z.string().trim().max(MOTION_MAX_CHARS, `Keep the motion under ${MOTION_MAX_CHARS} characters.`).optional(),
    side: z.enum(["for", "against"]),
    rounds: z.union([z.literal(3), z.literal(5)]).default(3),
  })
  .refine((v) => !!v.motionId !== !!v.motionText, "Pick one of the motions, or write your own.");
// Generous: the server cuts each turn at its word limit and says so.
export const turnInput = z.object({ text: z.string().max(8000) });
export const finishInput = z.object({ text: z.string().max(8000).optional() });
