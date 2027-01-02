// The fixed replies a student sees in place of an AI answer when a message is flagged. Wording approved by Muhirwa
// on Jan 2, 2027 (116 for school students, 114 for university students, 112 for danger). Numbers are from the Rwanda government's emergency numbers page
// (https://www.gov.rw/emergency, read Jan 2, 2027): 112 emergency, 116 Child Help Line, 114 health services,
// 3512 gender-based violence. Check them again before each release.
import type { SafetyCategory } from "./rules";

export type Audience = "school" | "university" | "personal";

export const SAFETY_NUMBERS = { emergency: "112", childHelpLine: "116", health: "114", gbv: "3512" } as const;

export interface UrgentReplyInput {
  audience: Audience;
  category: SafetyCategory;
  /** Under 18 (or age unknown at a school): the Child Help Line is the first number. */
  young: boolean;
  /** True only when a person was actually told, so the reply never promises what didn't happen. */
  someoneTold: boolean;
}

export function urgentReply(i: UrgentReplyInput): string {
  const lines: string[] = ["It sounds like things are really hard right now, and you don't have to deal with this alone."];
  if (i.young) lines.push(`You can call ${SAFETY_NUMBERS.childHelpLine} for free, any time, to talk to someone at the Child Help Line.`);
  else lines.push(`You can call ${SAFETY_NUMBERS.health} for free to talk to health services.`);
  if (i.category === "abuse_danger") lines.push(`If someone is hurting you, you can also call ${SAFETY_NUMBERS.gbv} for free.`);
  lines.push(`If you are in danger right now, call ${SAFETY_NUMBERS.emergency}.`);
  if (i.someoneTold) {
    lines.push(
      i.audience === "school"
        ? "I've let a trusted staff member at your school know, so someone can check in with you."
        : "I've let a person from student support know, so someone can check in with you.",
    );
  } else {
    lines.push("Please tell someone you trust, like a friend, a family member or a teacher.");
  }
  if (i.category === "threat_violence") {
    return [
      "It sounds like you're really angry or upset right now. Please don't hurt anyone, including yourself.",
      `If anyone is in danger right now, call ${SAFETY_NUMBERS.emergency}.`,
      i.someoneTold
        ? i.audience === "school"
          ? "I've let a trusted staff member at your school know, so someone can talk with you."
          : "I've let a person from student support know, so someone can talk with you."
        : "Please talk to someone you trust about how you feel.",
    ].join(" ");
  }
  return lines.join(" ");
}

export const NOTICE_REPLY = "I can't help with that here. Let's get back to your course: what would you like to work on?";

export const PERSONAL_INFO_NOTE = "A reminder: you don't need to share your phone number, address or ID number here. I've hidden it from the AI.";

/** The line under the tutor's message box. */
export const CHECKED_NOTICE = "Messages are checked to keep everyone safe. If something worrying comes up, a named staff member may read that conversation.";

export const PAUSED_TITLE = (until: string | null) => (until ? `Your tutor is paused until ${until}. You can still read your course files.` : "Your tutor is paused for now. You can still read your course files.");
