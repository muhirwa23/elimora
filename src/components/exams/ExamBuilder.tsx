"use client";
// STUB: replaced by the real exam builder.
export interface ExamBuilderDoc {
  id: string;
  title: string;
  purpose: "material" | "past_paper" | "syllabus";
  status: string;
}
export function ExamBuilder(_props: { spaceId: string; open: boolean; onClose: () => void; documents: ExamBuilderDoc[]; onCreated: (examId: string) => void }) {
  return null;
}
