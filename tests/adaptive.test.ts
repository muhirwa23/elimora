import { describe, expect, it } from "vitest";
import {
  abilityNow,
  calibrateDifficulty,
  calibration,
  guessFor,
  isMastered,
  observe,
  pickByTarget,
  predict,
  sigmoid,
  stepSize,
  updateDifficulty,
  type ModelState,
} from "@/lib/adaptive/model";
import { decide, DEFAULT_SETTINGS, mistakeClause, mistakeSentence, readSettings, type CatalogConcept, type ConceptState, type Today } from "@/lib/adaptive/policy";

/* A small seeded random generator so the simulations give the same result every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("adaptive model", () => {
  it("allows for guessing", () => {
    expect(guessFor("mcq", 4)).toBe(0.25);
    expect(guessFor("tf")).toBe(0.5);
    expect(guessFor("multi", 4, 2)).toBeCloseTo(1 / 6);
    expect(guessFor("free")).toBe(0);
    expect(predict(-10, 0, 0.25)).toBeCloseTo(0.25, 3);
    expect(predict(0, 0, 0)).toBe(0.5);
  });

  it("moves fast at first and slower with evidence, a bit faster after a long gap", () => {
    expect(stepSize(0)).toBeGreaterThan(stepSize(10));
    expect(stepSize(100)).toBeCloseTo(0.12);
    expect(stepSize(5, 30)).toBeGreaterThan(stepSize(5, 0));
  });

  it("a right answer raises the estimate, a wrong one lowers it, and a likely guess counts for less", () => {
    const s: ModelState = { theta: 0, thetaN: 0, delta: 0, deltaN: 0 };
    const right = observe(s, { b: 0, g: 0, outcome: 1, weight: 1 });
    const wrong = observe(s, { b: 0, g: 0, outcome: 0, weight: 1 });
    const guessy = observe(s, { b: 0, g: 0.5, outcome: 1, weight: 1 });
    expect(right.predicted).toBe(0.5);
    expect(right.next.delta).toBeGreaterThan(0);
    expect(wrong.next.delta).toBeLessThan(0);
    // The idea moves more than the overall ability (one answer says more about the idea than the student).
    expect(right.next.delta).toBeGreaterThan(right.next.theta);
    expect(guessy.next.delta).toBeLessThan(right.next.delta);
    // Low-weight evidence (a flashcard rating) moves less and doesn't count as a graded answer.
    const card = observe(s, { b: 0, g: 0, outcome: 1, weight: 0.3 });
    expect(card.next.delta).toBeLessThan(right.next.delta);
    expect(card.next.deltaN).toBe(0);
  });

  it("question difficulty learns: a question everyone misses gets harder", () => {
    let b = 0;
    for (let i = 0; i < 30; i++) b = updateDifficulty(b, i, 0, predict(0.5, b, 0.25), 0.25);
    expect(b).toBeGreaterThan(1);
  });

  it("forgets towards a guess with time, slower for ideas reviewed at long intervals", () => {
    const now = new Date("2027-01-10T00:00:00Z");
    const weekAgo = new Date("2027-01-03T00:00:00Z");
    const a = 2; // about 88%
    expect(abilityNow(a, null, 1, now)).toBe(a);
    const short = sigmoid(abilityNow(a, weekAgo, 1, now));
    const long = sigmoid(abilityNow(a, weekAgo, 14, now));
    expect(short).toBeLessThan(sigmoid(a));
    expect(short).toBeGreaterThan(0.25);
    expect(long).toBeGreaterThan(short);
  });

  it("'mastered' needs more than a lucky streak", () => {
    const day = 86_400_000;
    const base = { pNow: 0.9, graded: 4, hardOrMedium: 1, last3: [1, 1, 0], firstAt: new Date(0), lastAt: new Date(2 * day) };
    expect(isMastered(base)).toBe(true);
    expect(isMastered({ ...base, lastAt: new Date(day / 2) })).toBe(false); // all in one sitting
    expect(isMastered({ ...base, hardOrMedium: 0 })).toBe(false); // only easy questions
    expect(isMastered({ ...base, last3: [1, 0, 0] })).toBe(false);
    expect(isMastered({ ...base, graded: 2 })).toBe(false);
    expect(isMastered({ ...base, pNow: 0.7 })).toBe(false);
  });

  /**
   * 150 simulated students with hidden true abilities answer 25 random questions each from 40 with hidden true
   * difficulties (4-option, so a 25% guess). We score the predictions the model made before each answer against
   * two references: everyone gets the class's overall rate (knowing nothing) and the true chances (knowing everything).
   */
  function simulate(mode: "known" | "learn" | "frozen") {
    const rand = rng(7);
    const items = Array.from({ length: 40 }, () => ({ b: (rand() - 0.5) * 3 }));
    const bLearned = items.map((it) => (mode === "known" ? it.b : 0));
    const counts = items.map(() => 0);
    const rows: { p: number; outcome: number }[] = [];
    const truth: { p: number; outcome: number }[] = [];
    for (let s = 0; s < 150; s++) {
      const trueAbility = (rand() - 0.5) * 4;
      let st: ModelState = { theta: 0, thetaN: 0, delta: 0, deltaN: 0 };
      for (let k = 0; k < 25; k++) {
        const i = Math.floor(rand() * items.length);
        const g = 0.25;
        const pTrue = predict(trueAbility, items[i].b, g);
        const outcome = rand() < pTrue ? 1 : 0;
        const r = observe(st, { b: bLearned[i], g, outcome, weight: 1 });
        if (k >= 5) {
          rows.push({ p: r.predicted, outcome });
          truth.push({ p: pTrue, outcome });
        }
        if (mode === "learn" && st.deltaN >= 3) bLearned[i] = updateDifficulty(bLearned[i], counts[i]++, outcome, r.predicted, g);
        st = r.next;
      }
    }
    const rate = rows.reduce((a, r) => a + r.outcome, 0) / rows.length;
    const flat = calibration(rows.map((r) => ({ p: rate, outcome: r.outcome }))).brier!;
    const best = calibration(truth).brier!;
    const c = calibration(rows);
    return { c, closed: (flat - c.brier!) / (flat - best) };
  }

  it("on simulated students, predictions made before each answer are accurate and well calibrated", () => {
    const known = simulate("known");
    expect(known.c.n).toBeGreaterThan(2000);
    // Closes most of the gap between knowing nothing and knowing everything (measured: 0.74).
    expect(known.closed).toBeGreaterThan(0.7);
    for (const bin of known.c.bins.filter((x) => x.n >= 150)) expect(Math.abs(bin.predicted - bin.actual)).toBeLessThan(0.08);
  });

  it("learning question difficulty from answers matters when the starting guess is poor", () => {
    const learn = simulate("learn");
    const frozen = simulate("frozen");
    // Measured: 0.62 when it learns difficulty, 0.29 when it doesn't.
    expect(learn.closed).toBeGreaterThan(0.55);
    expect(learn.closed).toBeGreaterThan(frozen.closed + 0.2);
  });

  it("picks questions near the target chance, mixes ideas, and aims easier after two misses in a row", () => {
    const cands = [
      ...[0.3, 0.55, 0.74, 0.9].map((p, i) => ({ ref: `a${i}`, concept: "a", p })),
      ...[0.2, 0.76, 0.86, 0.95].map((p, i) => ({ ref: `b${i}`, concept: "b", p })),
    ];
    const four = pickByTarget(cands, 0.75, 4);
    expect(four.map((c) => c.concept).sort()).toEqual(["a", "a", "b", "b"]);
    expect(four.slice(0, 2).map((c) => c.ref).sort()).toEqual(["a2", "b1"]);
    // Interleaved, not blocked.
    expect(four[0].concept).not.toBe(four[1].concept);
    const easier = pickByTarget(cands, 0.75, 1, { frustrated: new Set(["b"]), perConcept: 1 });
    expect(pickByTarget(cands.filter((c) => c.concept === "b"), 0.75, 1, { frustrated: new Set(["b"]) })[0].ref).toBe("b2");
    expect(easier).toHaveLength(1);
    // With only one idea left, it fills from that idea.
    expect(pickByTarget(cands.filter((c) => c.concept === "a"), 0.75, 3)).toHaveLength(3);
  });

  it("calibration scores are right on a known case", () => {
    const c = calibration([
      { p: 0.9, outcome: 1 },
      { p: 0.9, outcome: 0 },
      { p: 0.1, outcome: 0 },
    ]);
    expect(c.brier).toBeCloseTo((0.01 + 0.81 + 0.01) / 3);
    expect(calibration([]).brier).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Policy                                                              */
/* ------------------------------------------------------------------ */

const NOW = new Date("2027-01-10T09:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

function catalog(): CatalogConcept[] {
  return [
    { key: "fractions", label: "Fractions", order: 0, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 0, parts: 3, hasLab: false }, questions: 6 },
    { key: "decimals", label: "Decimals", order: 1, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 1, parts: 3, hasLab: true }, questions: 5 },
    { key: "percentages", label: "Percentages", order: 2, docId: "d1", docTitle: "Numbers", lesson: { setId: "w1", section: 2, parts: 3, hasLab: false }, questions: 4 },
    { key: "ratios", label: "Ratios", order: 3, docId: "d2", docTitle: "Ratios", questions: 3 },
  ];
}

function state(key: string, label: string, o: Partial<ConceptState> = {}): ConceptState {
  return {
    key, label, theta: 0, delta: 1.5, attempts: 4, asked: 0, lastOutcome: 1, lastSeenAt: daysAgo(1), intervalDays: 3,
    nextReviewAt: daysAgo(-2), misconception: null, repeatWrong: 0, wrongStreak: 0, correct: 3, wrong: 1,
    graded: 4, hardOrMedium: 1, last3: [1, 1, 0], firstAt: daysAgo(3), ...o,
  };
}

const run = (states: ConceptState[], o: { settings?: Partial<typeof DEFAULT_SETTINGS>; reteaches?: Record<string, number>; taken?: Record<string, number>; today?: Partial<Today>; cat?: CatalogConcept[]; labs?: boolean; personal?: boolean } = {}) =>
  decide({ catalog: o.cat ?? catalog(), states, settings: { ...DEFAULT_SETTINGS, ...o.settings }, today: { reteaches: o.today?.reteaches ?? o.reteaches ?? {}, taken: o.today?.taken ?? o.taken ?? {}, recentTaken: o.today?.recentTaken }, now: NOW, labs: o.labs, personal: o.personal });

describe("adaptive next step", () => {
  it("a new student starts at the beginning of the course, with the lesson part that teaches it", () => {
    const d = run([]);
    expect(d.chosen.kind).toBe("start");
    expect(d.chosen.action).toEqual({ type: "lesson", docId: "d1", setId: "w1", section: 0 });
    expect(d.chosen.title).toBe("Start with Fractions");
    expect(d.chosen.why).toBe("It's where this course begins.");
    expect(d.chosen.evidence[0]).toBe("Part 1 of the lesson on Numbers");
    expect(d.chosen.reason).toBe("Next: Start with Fractions. It's where this course begins.");
  });

  it("a real gap gets the point taught again, quoting the exact mistake", () => {
    const d = run([state("fractions", "Fractions", { delta: -0.5, lastOutcome: 0, misconception: 'Chose "1/3" instead of "2/3".', correct: 1, wrong: 2 })]);
    expect(d.chosen.kind).toBe("reteach");
    expect(d.chosen.title).toBe("Go over Fractions with the tutor");
    expect(d.chosen.why).toBe('Last time you chose "1/3" instead of "2/3".');
    expect(d.chosen.forTeacher).toBe('Going over Fractions with the tutor: chose "1/3" instead of "2/3"');
    expect(d.chosen.evidence).toEqual(["1 right, 2 wrong so far", "You got this wrong yesterday"]);
    expect(d.chosen.action).toMatchObject({ type: "chat", docId: "d1" });
  });

  it("one slip on an idea the student mostly gets right is just asked again", () => {
    const d = run([state("fractions", "Fractions", { delta: 2, lastOutcome: 0, misconception: 'Chose "1/3" instead of "2/3".', correct: 6, wrong: 1 })]);
    expect(d.chosen.kind).toBe("retry");
    expect(d.chosen.action).toEqual({ type: "practice", concepts: ["fractions"], target: 0.8, n: 2 });
  });

  it("a partly wrong idea from the last quiz comes back too, but an old mistake doesn't drive the next step", () => {
    const partly = state("fractions", "Fractions", { delta: 1.5, lastOutcome: 2 / 3, misconception: 'Chose "1/3" instead of "2/3".', correct: 0, wrong: 0, misconceptionAt: daysAgo(0.1) });
    const d = run([partly]);
    expect(d.chosen.kind).toBe("retry");
    expect(d.chosen.why).toBe('Last time you chose "1/3" instead of "2/3". You usually get this right, so let\'s check it was a slip.');
    expect(d.chosen.evidence).toEqual(["Your answers so far were partly right"]);
    const old = run([{ ...partly, misconceptionAt: daysAgo(10) }]);
    expect(["retry", "reteach"]).not.toContain(old.chosen.kind);
  });

  it("after two reteaches today without success, it moves on and flags the idea for the lecturer", () => {
    const st = state("fractions", "Fractions", { delta: -1, lastOutcome: 0, misconception: "Said 0.5.", repeatWrong: 1 });
    const d = run([st], { reteaches: { fractions: 2 } });
    expect(d.chosen.kind).not.toBe("reteach");
    expect(d.flagged).toEqual(["fractions"]);
  });

  it("ideas that are due get a short mixed review, easier target", () => {
    const d = run([
      state("fractions", "Fractions", { nextReviewAt: daysAgo(1), lastSeenAt: daysAgo(5) }),
      state("decimals", "Decimals", { nextReviewAt: daysAgo(0.5), lastSeenAt: daysAgo(4) }),
    ]);
    expect(d.chosen.kind).toBe("review");
    expect(d.chosen.action).toMatchObject({ type: "practice", target: 0.85, n: 5 });
    expect(d.chosen.concepts.sort()).toEqual(["decimals", "fractions"]);
    expect(d.chosen.title).toMatch(/^Quick review: (Fractions and Decimals|Decimals and Fractions)$/);
    expect(d.chosen.why).toBe("They're due today, so a short review now helps you keep them.");
  });

  it("review stops crowding out new material once it's a third of today's steps", () => {
    const due = [state("fractions", "Fractions", { nextReviewAt: daysAgo(1) })];
    expect(run(due).chosen.kind).toBe("review");
    expect(run(due, { taken: { review: 2, lesson: 1 } }).chosen.kind).toBe("lesson");
  });

  it("moves ahead in course order, with a warm-up first when the idea before is still shaky", () => {
    const ok = run([state("fractions", "Fractions")]);
    expect(ok.chosen.kind).toBe("lesson");
    expect(ok.chosen.action).toEqual({ type: "lesson", docId: "d1", setId: "w1", section: 1 });
    expect(ok.chosen.why).toBe("You're doing well with Fractions, so you're ready for the next part.");
    expect(ok.chosen.evidence[0]).toBe("Part 2 of the lesson on Numbers");
    const shaky = run([state("fractions", "Fractions", { delta: -0.4, last3: [0, 1, 0] })]);
    expect(shaky.chosen.kind).toBe("warmup");
    expect(shaky.chosen.action).toEqual({ type: "practice", concepts: ["fractions"], target: 0.8, n: 2 });
    expect(shaky.chosen.then).toEqual({ type: "lesson", docId: "d1", setId: "w1", section: 1 });
  });

  it("stretch only when nothing is due and the idea comes easily but isn't mastered", () => {
    const all = ["fractions", "decimals", "percentages", "ratios"].map((k) => state(k, k[0].toUpperCase() + k.slice(1), { delta: 0.5 }));
    all[0] = state("fractions", "Fractions", { delta: 3, firstAt: daysAgo(0.2), last3: [1, 1, 1] });
    const d = run(all);
    expect(d.chosen.kind).toBe("stretch");
    expect(d.chosen.why).toBe("You got the last 3 right, so let's make sure you can do the hard ones too.");
    expect(d.chosen.action).toMatchObject({ target: 0.6 });
    // With something due, no stretch at all.
    all[1] = state("decimals", "Decimals", { nextReviewAt: daysAgo(1) });
    expect(run(all).candidates.some((c) => c.kind === "stretch")).toBe(false);
  });

  it("follows the lecturer: hidden ideas drop out, the week's focus comes first but not all day", () => {
    const hidden = run([], { settings: { hidden: ["fractions"] } });
    expect(hidden.chosen.concepts).toEqual(["decimals"]);
    // Not "where the course begins": the lecturer skipped the first part.
    expect(hidden.chosen.why).toBe("Your lecturer starts the course here.");
    const focus = run([state("fractions", "Fractions")], { settings: { focus: ["percentages"] } });
    expect(focus.chosen.kind).toBe("focus");
    expect(focus.chosen.why).toBe("Your lecturer picked this for the week.");
    const later = run([state("fractions", "Fractions")], { settings: { focus: ["percentages"] }, taken: { focus: 2, lesson: 1 } });
    expect(later.chosen.kind).toBe("lesson");
    const expired = run([state("fractions", "Fractions")], { settings: { focus: ["percentages"], focusUntil: "2027-01-01" } });
    expect(expired.chosen.kind).not.toBe("focus");
  });

  it("in 'follow my order' mode, there is no warm-up or stretch: the next part comes before review", () => {
    const st = [state("fractions", "Fractions", { delta: -0.4, nextReviewAt: daysAgo(1) })];
    const d = run(st, { settings: { mode: "follow" } });
    expect(d.chosen.kind).toBe("lesson");
    expect(d.candidates.some((c) => c.kind === "warmup" || c.kind === "stretch")).toBe(false);
  });

  it("offers two different alternatives and only plain words (no ratings or numbers from the model)", () => {
    const d = run([
      state("fractions", "Fractions", { delta: -0.5, lastOutcome: 0, misconception: 'Chose "B" instead of "C".' }),
      state("decimals", "Decimals", { nextReviewAt: daysAgo(1) }),
    ]);
    expect(d.alternatives).toHaveLength(2);
    expect(new Set([d.chosen.kind, ...d.alternatives.map((a) => a.kind)]).size).toBe(3);
    for (const s of [d.chosen, ...d.alternatives]) {
      expect(s.reason).toMatch(/^Next: .+\.$/);
      expect(s.reason).not.toMatch(/theta|delta|score|chance|probab|\d%/i);
    }
  });

  it("with everything covered and nothing due, it says so", () => {
    const cat = catalog().slice(0, 1);
    const d = run([state("fractions", "Fractions", { delta: 0.3, last3: [1, 0, 1] })], { cat });
    expect(d.chosen.kind).toBe("explore");
    expect(d.chosen.reason).toContain("You're up to date");
    expect(run([], { cat: [] }).chosen.reason).toContain("Nothing to suggest yet");
  });

  it("turns a stored mistake into a sentence for the student and a clause for the lecturer", () => {
    expect(mistakeSentence('Chose "Red" instead of "Green".')).toBe('Last time you chose "Red" instead of "Green".');
    expect(mistakeSentence('Chose "0.5" instead of "1/2". Halves are the same.')).toBe('Last time you chose "0.5" instead of "1/2".');
    expect(mistakeSentence("Code passed 1 of 3 tests in the lab.")).toBe("Last time your code passed 1 of 3 tests in the lab.");
    expect(mistakeSentence('Left it blank; the answer is "4".')).toBe("Last time you left it blank.");
    expect(mistakeSentence('Also picked "B" and missed "C".')).toBe('Last time you also picked "B" and missed "C".');
    expect(mistakeSentence("The answer leaves out the units.")).toBe('Last time\'s feedback said: "The answer leaves out the units".');
    expect(mistakeClause('Chose "Red" instead of "Green".')).toBe('chose "Red" instead of "Green"');
    // AI feedback can quote the student's own words, so the lecturer's line doesn't repeat it.
    expect(mistakeClause("The answer leaves out the units.")).toBe("after a recent mistake");
    expect(mistakeClause('Wrote "my secret answer" instead of "photosynthesis".')).toBe('wrote a different answer instead of "photosynthesis"');
  });

  it("says the follow-my-order step plainly when the part before is still shaky", () => {
    const d = run([state("fractions", "Fractions", { delta: -0.4, last3: [0, 1, 0] })], { settings: { mode: "follow" } });
    expect(d.chosen.why).toBe("It's next in your lecturer's order. Fractions will come back for review.");
  });

  it("never mentions a lecturer in a student's own space", () => {
    const shaky = [state("fractions", "Fractions", { delta: -0.4, last3: [0, 1, 0] })];
    const d = run(shaky, { settings: { mode: "follow" }, personal: true });
    expect(d.chosen.why).toBe("It's next in the order of your material. Fractions will come back for review.");
    const all = [d.chosen, ...d.alternatives, ...run([], { personal: true }).alternatives, run([], { personal: true }).chosen];
    for (const step of all) expect(step.why).not.toMatch(/lecturer/i);
  });

  it("never calls a student's own space a class when it is empty", () => {
    const empty = run([], { personal: true, cat: [] });
    for (const step of [empty.chosen, ...empty.alternatives]) expect(step.why).not.toMatch(/\bclass\b/i);
    expect(empty.chosen.why).toBe("Add some material and your next step will show here.");
    expect(run([], { cat: [] }).chosen.why).toBe("Once this class has lessons or quizzes, your next step shows here.");
  });

  it("guards the model against bad input", () => {
    const s0: ModelState = { theta: 0.5, thetaN: 3, delta: 0.2, deltaN: 3 };
    expect(observe(s0, { b: Number.NaN, g: 0, outcome: 1, weight: 1 }).next).toEqual(s0);
    expect(observe(s0, { b: 0, g: 0, outcome: Number.POSITIVE_INFINITY, weight: 1 }).next).toEqual(s0);
  });

  it("reads lecturer settings safely", () => {
    expect(readSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(readSettings({ mode: "nope", target: 2, focus: ["a", 3], hidden: "x" })).toEqual({ ...DEFAULT_SETTINGS, target: 0.85, focus: ["a"] });
  });
});

describe("dynamic difficulty calibration (hysteresis)", () => {
  it("starts steady on cold start and holds steady after a single slip (no erratic drop)", () => {
    const cold = calibrateDifficulty(null, 0.75);
    expect(cold.level).toBe("medium");
    expect(cold.target).toBe(0.75);

    const singleSlip = calibrateDifficulty({
      pNow: 0.68,
      attempts: 3,
      graded: 3,
      wrongStreak: 1,
      repeatWrong: 0,
      lastOutcome: 0,
      last3: [0, 1, 1],
    });
    expect(singleSlip.level).toBe("medium");
    expect(singleSlip.target).toBe(0.75);
  });

  it("drops to gentler pacing after two misses in a row or a recurring mistake", () => {
    const twoWrong = calibrateDifficulty({
      pNow: 0.55,
      attempts: 3,
      graded: 3,
      wrongStreak: 2,
      repeatWrong: 0,
      lastOutcome: 0,
      last3: [0, 0, 1],
    });
    expect(twoWrong.level).toBe("easy");
    expect(twoWrong.target).toBeGreaterThanOrEqual(0.85);
    expect(twoWrong.label).toBe("Building confidence");

    const recurring = calibrateDifficulty({
      pNow: 0.6,
      attempts: 4,
      graded: 4,
      wrongStreak: 1,
      repeatWrong: 1,
      lastOutcome: 0,
      last3: [0, 1, 0],
    });
    expect(recurring.level).toBe("easy");
  });

  it("steps up to stretch only after sustained strength (never on a single lucky right answer)", () => {
    const oneRight = calibrateDifficulty({
      pNow: 0.84,
      attempts: 1,
      graded: 1,
      wrongStreak: 0,
      repeatWrong: 0,
      lastOutcome: 1,
      last3: [1],
    });
    expect(oneRight.level).toBe("medium");

    const strong = calibrateDifficulty({
      pNow: 0.86,
      attempts: 4,
      graded: 4,
      wrongStreak: 0,
      repeatWrong: 0,
      lastOutcome: 1,
      last3: [1, 1, 0],
    });
    expect(strong.level).toBe("hard");
    expect(strong.target).toBeLessThanOrEqual(0.65);
    expect(strong.label).toBe("Stretch");
  });
});

describe("autonomous lab selection, anti-looping and sequencing", () => {
  const labCatalog = (): CatalogConcept[] => [
    {
      key: "quadratics",
      label: "Quadratics",
      order: 0,
      docId: "d1",
      docTitle: "Algebra",
      lesson: { setId: "wb1", section: 0, parts: 3, hasLab: true, lab: { step: "s0-2", kind: "graph", title: "Parabola lab" } },
      questions: 4,
    },
    {
      key: "budgets",
      label: "Budgets",
      order: 1,
      docId: "d1",
      docTitle: "Algebra",
      lesson: { setId: "wb1", section: 1, parts: 3, hasLab: true, lab: { step: "s1-1", kind: "sheet", title: "Monthly budget" } },
      questions: 4,
    },
    {
      key: "loops",
      label: "Loops",
      order: 2,
      docId: "d1",
      docTitle: "Algebra",
      lesson: { setId: "wb1", section: 2, parts: 3, hasLab: true, lab: { step: "s2-2", kind: "code", title: "For loop" } },
      questions: 4,
    },
  ];

  it("switches to the hands-on lab when a student still misses an idea after a tutor explanation or failed the lab", () => {
    const failedLab = state("loops", "Loops", {
      delta: -0.6,
      lastOutcome: 0,
      misconception: "Code passed 1 of 3 tests in the lab.",
      labAttempts: 1,
      labPassed: 0,
      lastLabOutcome: 0,
    });
    const d1 = run([failedLab], { cat: labCatalog() });
    expect(d1.chosen.kind).toBe("lab");
    expect(d1.chosen.action).toEqual({
      type: "lab",
      docId: "d1",
      setId: "wb1",
      section: 2,
      step: "s2-2",
      labKind: "code",
      labTitle: "For loop",
    });
    expect(d1.chosen.why).toContain("coding lab");

    const afterReteach = state("quadratics", "Quadratics", {
      delta: -0.5,
      lastOutcome: 0,
      misconception: 'Chose "x = 2" instead of "x = -2".',
      labAttempts: 0,
      labPassed: 0,
    });
    const d2 = run([afterReteach], { cat: labCatalog(), today: { reteaches: { quadratics: 1 }, taken: {} } });
    expect(d2.chosen.kind).toBe("lab");
    expect(d2.chosen.action).toMatchObject({ type: "lab", labKind: "graph", step: "s0-2" });
  });

  it("on a phone (labs: false) never leads to a lab, and the same students get a lesson or tutor step instead", () => {
    const failedLab = state("loops", "Loops", { delta: -0.6, lastOutcome: 0, misconception: "Code passed 1 of 3 tests in the lab.", labAttempts: 1, labPassed: 0, lastLabOutcome: 0 });
    const afterReteach = state("quadratics", "Quadratics", { delta: -0.5, lastOutcome: 0, misconception: 'Chose "x = 2" instead of "x = -2".', labAttempts: 0, labPassed: 0 });
    const productive = state("budgets", "Budgets", { delta: 0.4, attempts: 2, graded: 2, last3: [1, 0], labAttempts: 0, labPassed: 0 });
    const cases = [
      run([failedLab], { cat: labCatalog(), labs: false }),
      run([afterReteach], { cat: labCatalog(), today: { reteaches: { quadratics: 1 }, taken: {} }, labs: false }),
      run([], { cat: labCatalog(), today: { reteaches: {}, taken: { start: 1 }, recentTaken: [{ kind: "start", concepts: ["quadratics"], minutesAgo: 10 }] }, labs: false }),
      run([productive], { cat: labCatalog(), labs: false }),
    ];
    for (const d of cases) {
      for (const step of [d.chosen, ...d.alternatives, ...d.candidates]) {
        expect(step.kind).not.toBe("lab");
        expect(step.action?.type).not.toBe("lab");
      }
    }
    // The mistake is still worked on, with the tutor rather than the lab.
    expect(cases[0].chosen.concepts).toEqual(["loops"]);
    // labs: true (a laptop, desktop or tablet) is unchanged.
    expect(run([failedLab], { cat: labCatalog(), labs: true }).chosen.kind).toBe("lab");
  });

  it("follows a newly opened lesson with its interactive lab, and stops suggesting the lab once passed", () => {
    const afterLesson = run([], {
      cat: labCatalog(),
      today: { reteaches: {}, taken: { start: 1 }, recentTaken: [{ kind: "start", concepts: ["quadratics"], minutesAgo: 10 }] },
    });
    expect(afterLesson.chosen.kind).toBe("lab");
    expect(afterLesson.chosen.action).toMatchObject({ type: "lab", labKind: "graph", step: "s0-2" });

    const productive = run(
      [state("budgets", "Budgets", { delta: 0.4, attempts: 2, graded: 2, last3: [1, 0], labAttempts: 0, labPassed: 0 })],
      { cat: labCatalog() },
    );
    expect(productive.chosen.kind).toBe("lab");
    expect(productive.chosen.action).toMatchObject({ type: "lab", labKind: "sheet", step: "s1-1" });

    const passed = run(
      [state("budgets", "Budgets", { delta: 0.4, attempts: 2, graded: 2, last3: [1, 0], labAttempts: 1, labPassed: 1, lastLabOutcome: 1 })],
      { cat: labCatalog() },
    );
    expect(passed.chosen.kind).not.toBe("lab");
  });

  it("after opening a lesson with no lab, follows up with a quick check instead of looping the same lesson", () => {
    const d = run([], {
      today: { reteaches: {}, taken: { start: 1 }, recentTaken: [{ kind: "start", concepts: ["fractions"], minutesAgo: 8 }] },
    });
    expect(d.chosen.kind).toBe("retry");
    expect(d.chosen.title).toBe("Quick check on Fractions");
    expect(d.chosen.action).toMatchObject({ type: "practice", concepts: ["fractions"], n: 3 });
    expect(d.chosen.difficulty?.level).toBe("medium");
  });

  it("avoids looping the exact same review or lab step when it was just taken", () => {
    const st = [
      state("fractions", "Fractions", { delta: 0.8, nextReviewAt: daysAgo(1) }),
    ];
    const first = run(st);
    expect(first.chosen.kind).toBe("review");

    const afterTakingReview = run(st, {
      today: { reteaches: {}, taken: { review: 1 }, recentTaken: [{ kind: "review", concepts: ["fractions"], minutesAgo: 5 }] },
    });
    expect(afterTakingReview.chosen.kind).toBe("lesson");
    expect(afterTakingReview.chosen.concepts).toEqual(["decimals"]);
  });

  it("catches a shaky prerequisite two steps earlier in the same document when the middle topic was skipped", () => {
    const d = run(
      [
        state("fractions", "Fractions", { delta: -0.5, attempts: 2, graded: 2, last3: [0, 1] }),
        state("decimals", "Decimals", { attempts: 0, asked: 1, graded: 0, last3: [] }),
      ],
    );
    expect(d.chosen.kind).toBe("warmup");
    expect(d.chosen.concepts).toEqual(["fractions", "percentages"]);
  });

  it("breaks ties deterministically and keeps every explanation in plain human words", () => {
    const cat = labCatalog();
    const st = [
      state("quadratics", "Quadratics", { delta: -0.5, lastOutcome: 0, misconception: 'Chose "1" instead of "2".', repeatWrong: 1 }),
      state("budgets", "Budgets", { delta: -0.5, lastOutcome: 0, misconception: 'Chose "10" instead of "20".', repeatWrong: 1 }),
    ];
    const a = run(st, { cat });
    const b = run([...st].reverse(), { cat });
    expect(a.chosen.title).toBe(b.chosen.title);
    expect(a.chosen.kind).toBe(b.chosen.kind);
    for (const c of a.candidates) {
      expect(c.why).not.toMatch(/theta|delta|score|0\.\d/i);
      for (const e of c.evidence) expect(e).not.toMatch(/theta|delta|score|0\.\d/i);
    }
  });

  it("ignores whitespace-only misconceptions instead of emitting empty feedback quotes", () => {
    const d = run([state("fractions", "Fractions", { delta: -0.5, lastOutcome: 0, misconception: "   " })]);
    expect(d.chosen.kind).not.toBe("reteach");
    expect(d.chosen.why).not.toContain('""');
  });
});
