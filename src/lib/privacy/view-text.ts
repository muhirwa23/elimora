/**
 * Plain words for a "student.view" line in the activity log. Safe to use in the browser (no server imports).
 * The words follow the actor's name: "Jean viewed Alice's profile".
 */
export function studentViewText(detail: Record<string, unknown>, names: { studentName?: string | null; spaceName?: string | null } = {}): string {
  const what = typeof detail.what === "string" ? detail.what : "";
  const student = names.studentName?.trim() || "a student";
  const course = names.spaceName?.trim() ? ` in ${names.spaceName.trim()}` : "";
  switch (what) {
    case "student profile":
      return `opened the record of ${student}`;
    case "course questions":
      return `viewed the class list and students' questions${course}`;
    case "student next steps":
      return `viewed each student's next steps${course}`;
    case "class mistakes":
      return `viewed the class's common mistakes${course}`;
    case "exam answers":
      return `opened the written test answers of ${student}${course}`;
    case "test results":
      return `viewed the class's test results${course}`;
    case "course results":
      return `viewed each student's results${course}`;
    case "class this week":
      return `viewed this week's summary and the students who need help${course}`;
    case "writing submission":
      return `opened the writing and its record of ${student}${course}`;
    default:
      return "viewed students' work";
  }
}

/**
 * Who did it, for the start of an activity line. A staff member who has since deleted their account has no name
 * any more: their lines about other people keep their role (detail.actorRole) and read "A former staff member".
 */
export function actorText(actor: string | null | undefined, detail: Record<string, unknown> | null | undefined): string {
  const name = typeof actor === "string" ? actor.trim() : "";
  if (name) return name;
  if (detail && typeof detail.actorRole === "string" && detail.actorRole) return "A former staff member";
  return "Someone";
}
