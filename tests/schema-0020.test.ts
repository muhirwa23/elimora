import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { IMAGE_DOCUMENTS_SQL } from "@/lib/schema-0020";

describe("migration 0020 at runtime", () => {
  it("matches db/migrations/0020_image_documents.sql", () => {
    expect(IMAGE_DOCUMENTS_SQL).toBe(fs.readFileSync("db/migrations/0020_image_documents.sql", "utf8"));
  });
  it("keeps every kind documents already allow", () => {
    for (const k of ["pdf", "docx", "pptx", "text", "web", "video", "image"]) expect(IMAGE_DOCUMENTS_SQL).toContain(`'${k}'`);
  });
});
