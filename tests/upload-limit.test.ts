import { describe, expect, it } from "vitest";
import { uploadLimitMb } from "@/lib/upload-limit";

describe("uploadLimitMb", () => {
  it("is 4 MB on Vercel and 50 MB elsewhere", () => {
    expect(uploadLimitMb({ VERCEL: "1" })).toBe(4);
    expect(uploadLimitMb({})).toBe(50);
  });
  it("follows MAX_UPLOAD_MB when it is a real number", () => {
    expect(uploadLimitMb({ VERCEL: "1", MAX_UPLOAD_MB: "20" })).toBe(20);
    expect(uploadLimitMb({ MAX_UPLOAD_MB: "abc" })).toBe(50);
    expect(uploadLimitMb({ VERCEL: "1", MAX_UPLOAD_MB: "0" })).toBe(4);
  });
});
