import { describe, expect, it } from "vitest";
import { checkFile, formatBytes, materialKind, normaliseUrl } from "../src/components/AddMaterial";

describe("materialKind", () => {
  it("maps supported extensions", () => {
    expect(materialKind("Notes.PDF")).toBe("pdf");
    expect(materialKind("week1.docx")).toBe("docx");
    expect(materialKind("slides.pptx")).toBe("pptx");
    expect(materialKind("readme.txt")).toBe("text");
    expect(materialKind("summary.md")).toBe("text");
  });
  it("rejects others", () => {
    expect(materialKind("old.doc")).toBeNull();
    expect(materialKind("photo.jpg")).toBe("image");
    expect(materialKind("pdf")).toBeNull();
  });
});

describe("checkFile", () => {
  it("accepts a normal file", () => {
    expect(checkFile({ name: "a.pdf", size: 1000 })).toBeNull();
  });
  it("explains old Office formats", () => {
    expect(checkFile({ name: "a.doc", size: 1000 })).toMatch(/\.docx/);
    expect(checkFile({ name: "a.ppt", size: 1000 })).toMatch(/\.pptx/);
  });
  it("rejects unsupported, empty and too-large files", () => {
    expect(checkFile({ name: "a.gif", size: 1000 })).toMatch(/PDF/);
    expect(checkFile({ name: "a.pdf", size: 0 })).toMatch(/empty/);
    expect(checkFile({ name: "a.pdf", size: 51 * 1024 * 1024 })).toMatch(/50 MB/);
    expect(checkFile({ name: "a.pdf", size: 50 * 1024 * 1024 })).toBeNull();
  });
});

describe("formatBytes", () => {
  it("formats sizes", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatBytes(23 * 1024 * 1024)).toBe("23 MB");
  });
});

describe("normaliseUrl", () => {
  it("adds https when missing", () => {
    expect(normaliseUrl("example.org/notes")).toBe("https://example.org/notes");
  });
  it("keeps full addresses", () => {
    expect(normaliseUrl("http://example.org/a?b=1")).toBe("http://example.org/a?b=1");
  });
  it("rejects non-web input", () => {
    expect(normaliseUrl("")).toBeNull();
    expect(normaliseUrl("javascript:alert(1)")).toBeNull();
    expect(normaliseUrl("not a url")).toBeNull();
    expect(normaliseUrl("localhost")).toBeNull();
  });
});
