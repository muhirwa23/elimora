export interface Rect {
  x: number; // 0..1 from left
  y: number; // 0..1 from top
  w: number;
  h: number;
}

export interface Paragraph {
  text: string;
  heading: boolean;
  rects: Rect[];
}

export interface ParsedPage {
  pageNo: number; // 1-based
  width: number;
  height: number;
  paragraphs: Paragraph[];
}

export interface ParsedDocument {
  title?: string;
  pages: ParsedPage[];
}
