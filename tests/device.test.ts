import { describe, expect, it } from "vitest";
import { isPhone } from "@/lib/client/device";

const at = (coarsePointer: boolean, screenWidth: number, screenHeight: number) => isPhone({ coarsePointer, screenWidth, screenHeight });

describe("where labs open (isPhone)", () => {
  it("treats touch screens under 600 px on the short side as phones, held either way", () => {
    expect(at(true, 360, 800)).toBe(true); // small Android
    expect(at(true, 390, 844)).toBe(true); // iPhone
    expect(at(true, 844, 390)).toBe(true); // the same iPhone turned sideways
    expect(at(true, 430, 932)).toBe(true); // large phone
    expect(at(true, 599, 960)).toBe(true);
  });
  it("gives labs to tablets, in either direction", () => {
    expect(at(true, 600, 960)).toBe(false); // 7-inch Android tablet
    expect(at(true, 768, 1024)).toBe(false); // iPad
    expect(at(true, 1024, 768)).toBe(false); // iPad sideways
    expect(at(true, 744, 1133)).toBe(false); // iPad mini
  });
  it("gives labs to computers, also in a narrow window or on a touch laptop with a mouse as the main pointer", () => {
    expect(at(false, 1440, 900)).toBe(false);
    expect(at(false, 390, 844)).toBe(false); // a small screen with a mouse is not a phone
  });
  it("gives labs when the screen size is unknown", () => {
    expect(at(true, 0, 0)).toBe(false);
    expect(at(true, NaN, 800)).toBe(false);
  });
});
