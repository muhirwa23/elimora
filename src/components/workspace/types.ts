import type { Citation, Rect } from "./lib";
import type { StudyKind } from "@/lib/study/schemas";

export type DocKind = "pdf" | "docx" | "pptx" | "text" | "web" | "video" | "image";

export interface DocumentInfo {
  id: string;
  spaceId: string;
  title: string;
  kind: DocKind;
  purpose: string;
  status: "queued" | "processing" | "ready" | "failed";
  error: string | null;
  pageCount: number | null;
  sourceUrl: string | null;
  createdAt: string;
}

export interface DocResponse {
  document: DocumentInfo;
  space: { id: string; name: string; kind: "class" | "personal" };
  access: "manage" | "learn";
  studySets: { id: string; kind: StudyKind; title: string; status: string; approvedAt: string | null }[];
}

export interface PageInfo {
  pageNo: number;
  width: number;
  height: number;
}

export interface Chunk {
  id: string | number;
  pageNo: number;
  paraNo: number;
  heading: string | null;
  text: string;
  rects: Rect[];
}

export interface PagesResponse {
  pages: PageInfo[];
  chunks: Chunk[];
}

export interface Highlight {
  id: string;
  pageNo: number;
  rects: Rect[];
  text: string;
  note: string | null;
  color: "lime" | "mint" | "sky" | "coral";
  createdAt: string;
}

/** A request for the viewer to scroll somewhere and flash it. */
export interface JumpTarget {
  pageNo: number;
  chunkId?: string | number | null;
  /** changes on every request so the same target can be flashed twice */
  nonce: number;
}

/** Something the viewer asks the Learn panel to do with selected text. */
export interface AskRequest {
  selection: string;
  /** send this question right away */
  question?: string;
  nonce: number;
}

export type { Citation, Rect };
