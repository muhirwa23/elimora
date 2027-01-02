// The fixed words of the graph lab's placement checks (guide 06), in one place so they can be translated later.
// Every message is built in code from exact numbers; no AI writes them.

export const PLACE_MSG = {
  undefinedAt: (f: string, x: string) => `${f} isn't defined at x = ${x}. Try another spot; this one doesn't count as a try.`,
  rootWrong: (f: string, x: string, y: string) => `At x = ${x}, ${f}(x) is ${y}, not 0 yet.`,
  rootRight: (f: string, x: string) => `Right: ${f}(${x}) is 0, so the curve crosses zero there.`,
  valueWrong: (f: string, x: string, y: string, target: string) => `At x = ${x}, ${f}(x) is ${y}, not ${target} yet.`,
  valueRight: (f: string, x: string, target: string) => `Right: ${f}(${x}) is ${target}.`,
  offCurve: (p: string, f: string, x: string, y: string) => `${p} isn't on the curve: at x = ${x}, ${f}(x) is ${y}. Put ${p} on the curve.`,
  vertical: (p: string, q: string) => `${p} and ${q} are straight above each other, so the line ${p}${q} is vertical and has no slope. Move one of them sideways.`,
  samePoint: (p: string, q: string) => `${p} and ${q} are on the same spot. Move them apart to make a line.`,
  slopeWrong: (p: string, q: string, s: string, target: string) => `The slope of ${p}${q} is ${s}, not ${target} yet.`,
  slopeRight: (p: string, q: string, target: string) => `Right: the slope of ${p}${q} is ${target}.`,
  throughWrong: (param: string, v: string, x: string, y: string, want: string) => `With ${param} = ${v}, the graph gives ${y} at x = ${x}, not ${want}.`,
  throughRight: (param: string, v: string, x: string, want: string) => `Right: with ${param} = ${v}, the graph passes through (${x}, ${want}).`,
  apart: (x: string, f: string, g: string, fy: string, gy: string, gap: string) => `At x = ${x} the curves are ${gap} apart: ${f}(x) is ${fy} and ${g}(x) is ${gy}.`,
  meetRight: (x: string, y: string) => `Right: the curves meet at (${x}, ${y}).`,
  outside: (p: string) => `${p} is outside the graph. Drag it back inside.`,
} as const;
