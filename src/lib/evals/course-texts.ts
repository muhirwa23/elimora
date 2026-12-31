// The course texts of the test set, bundled with the app so the team console can read them on any host.
// (The script reads the same files from disk.) Add a line here for each new set's document.
import photosynthesis from "../../../evals/courses/photosynthesis-respiration.md" with { type: "text" };
import interest from "../../../evals/courses/simple-compound-interest.md" with { type: "text" };
import type { CourseTexts } from "./sandbox";

export const COURSE_TEXTS: CourseTexts = {
  "courses/photosynthesis-respiration.md": photosynthesis,
  "courses/simple-compound-interest.md": interest,
};
