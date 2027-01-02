// A scripted OpenAI-compatible model for recording the landing-page video of the canvas teacher.
// It answers with prepared content about the sample notes (notes.html), so the recording shows the real app
// screens without needing a paid model key. Citations point at whichever retrieved passage really holds the fact.
import fs from "node:fs";
import http from "node:http";

const PORT = Number(process.env.DEMO_PORT || 4020);

/** Finds the number of the retrieved passage (sources are written as "[n] (title, page p...)") containing `needle`. */
function cite(prompt, needle) {
  const re = /\[(\d+)\] \([^)]*\)\n([\s\S]*?)(?=\n\[\d+\] \(|$)/g;
  let m;
  while ((m = re.exec(prompt))) if (m[2].toLowerCase().includes(needle.toLowerCase())) return m[1];
  return "1";
}

const lesson = {
  title: "Cell respiration",
  sections: [
    {
      title: "Why cells respire",
      steps: [
        { say: "Every cell needs energy to stay alive. It gets that energy by respiring.", board: [{ id: "h1", type: "heading", text: "Cell respiration" }, { id: "t1", type: "text", text: "Releases energy from glucose, stored as ATP" }], mark: { target: "t1", style: "underline" }, pages: [1] },
        { say: "Aerobic respiration uses oxygen. Here is the equation you need for the exam.", board: [{ id: "eq1", type: "math", latex: "C_6H_{12}O_6 + 6O_2 \\rightarrow 6CO_2 + 6H_2O + \\text{ATP}" }], mark: { target: "eq1", style: "circle" }, pages: [1] },
      ],
    },
    {
      title: "Inside the mitochondrion",
      steps: [
        { say: "It happens in the mitochondria. Follow the energy from glucose all the way to ATP.", board: [{ id: "d1", type: "diagram", nodes: [{ id: "g", label: "Glucose" }, { id: "mi", label: "Mitochondrion" }, { id: "a", label: "ATP" }], edges: [{ from: "g", to: "mi", label: "+ oxygen" }, { from: "mi", to: "a", label: "up to 38" }] }], mark: null, pages: [1, 2] },
        { say: "Here is a mitochondrion. Turn it around and look at the folds inside.", board: [{ id: "m1", type: "model3d", model: "mitochondrion", text: "Inside a mitochondrion" }], mark: null, pages: [2] },
        { say: "So cells that use a lot of energy, like muscle cells, are packed with mitochondria.", board: [{ id: "n1", type: "note", text: "More energy used → more mitochondria" }], mark: { target: "n1", style: "underline" }, pages: [2], check: { prompt: "Which cells have the most mitochondria?", options: ["Muscle cells", "Fat cells", "Skin cells"], answer: 0, explain: "Muscle cells use the most energy, so they need the most ATP.", whyNot: ["", "Fat cells mostly store energy and use little of it.", "Skin cells do little work, so they need fewer mitochondria."] } },
      ],
    },
    {
      title: "Aerobic or anaerobic",
      steps: [
        { say: "Without oxygen, cells respire anaerobically and get far less energy: just two ATP per glucose.", board: [{ id: "tb", type: "table", rows: [["", "Aerobic", "Anaerobic"], ["Oxygen", "Yes", "No"], ["Where", "Mitochondria", "Cytoplasm"], ["ATP per glucose", "Up to 38", "2"]] }], mark: null, pages: [3] },
      ],
    },
  ],
};

// A full-length lesson in the shape the lesson prompt asks for (5 parts, 2-4 steps, 1-3 board items each), made when
// the material's title says "Long lesson" (the browser test for how the board fills its space: tests/e2e/board.mjs).
const longLesson = {
  title: "Simple and compound interest",
  sections: [
    {
      title: "Why interest matters",
      steps: [
        { say: "Let's start with a question. If you save money at a bank, why does the bank pay you anything at all?", board: [{ id: "h1", type: "heading", text: "Simple and compound interest" }, { id: "t1", type: "text", text: "Interest is the price of using someone else's money." }], mark: { target: "t1", style: "underline" }, pages: [1] },
        { say: "Three words come up again and again. I'll write them here so we can keep coming back to them.", board: [{ id: "l1", type: "list", items: ["Principal (P): the money you start with", "Rate (r): the share added each year", "Time (t): how many years"] }], mark: null, pages: [1] },
        { say: "Keep this in mind: when you borrow, interest is a cost. When you save, it's a reward.", board: [{ id: "n1", type: "note", text: "Borrowing: you pay interest. Saving: you earn it." }], mark: null, pages: [1] },
      ],
    },
    {
      title: "Simple interest",
      steps: [
        { say: "Simple interest is paid only on the money you started with. Here's the formula.", board: [{ id: "m1", type: "math", latex: "I = P \\times r \\times t" }], mark: { target: "m1", style: "circle" }, pages: [2] },
        { say: "Let's try one together. Say you save 100,000 francs at 5 percent a year for 3 years.", board: [{ id: "t2", type: "text", text: "P = 100,000 RWF, r = 5% = 0.05, t = 3 years" }, { id: "m2", type: "math", latex: "I = 100{,}000 \\times 0.05 \\times 3 = 15{,}000" }], mark: null, pages: [2] },
        { say: "So after three years you have 115,000 francs. Notice the interest is the same every single year.", board: [{ id: "t3", type: "text", text: "Total after 3 years: 115,000 RWF (5,000 interest each year)" }], mark: { target: "t3", style: "underline" }, pages: [2], check: { prompt: "With simple interest, how much interest do you earn in year 3?", options: ["5,000 RWF", "15,000 RWF", "More than in year 1"], answer: 0, explain: "Simple interest is the same each year: 5% of 100,000 is 5,000.", whyNot: ["", "That is the total over all three years.", "It only grows with compound interest."] } },
      ],
    },
    {
      title: "Compound interest",
      steps: [
        { say: "Now here's where it gets interesting. With compound interest, you also earn interest on the interest.", board: [{ id: "m3", type: "math", latex: "A = P\\,(1 + r)^{t}" }, { id: "m4", type: "math", latex: "A = 100{,}000 \\times (1 + 0.05)^{3} = 100{,}000 \\times 1.157625 = 115{,}762.50 \\text{ RWF}" }], mark: { target: "m3", style: "circle" }, pages: [3] },
        { say: "Same savings: 100,000 francs at 5 percent. Watch how the amount grows each year.", board: [{ id: "tb1", type: "table", rows: [["Year", "Start", "Interest", "End"], ["1", "100,000", "5,000", "105,000"], ["2", "105,000", "5,250", "110,250"], ["3", "110,250", "5,513", "115,763"]] }], mark: null, pages: [3] },
        { say: "Do you see it? Each year the interest is a little bigger, because it's worked out on a bigger amount.", board: [{ id: "n2", type: "note", text: "Compound interest grows faster: interest earns interest." }], mark: { target: "n2", style: "underline" }, pages: [3] },
      ],
    },
    {
      title: "Comparing the two",
      steps: [
        { say: "Let's put them side by side, so the difference is clear.", board: [{ id: "tb2", type: "table", rows: [["", "Simple", "Compound"], ["Interest on", "Principal only", "Principal + past interest"], ["After 3 years", "115,000", "115,763"], ["After 20 years", "200,000", "265,330"]] }], mark: null, pages: [4] },
        { say: "Over a few years the gap is small. Over twenty years it is huge. Time is what makes compounding powerful.", board: [{ id: "d1", type: "diagram", nodes: [{ id: "p", label: "Principal (the money you start with)" }, { id: "i", label: "Interest earned during the year" }, { id: "b", label: "Bigger balance for the next year (thylakoid-length label)" }], edges: [{ from: "p", to: "i", label: "earns" }, { from: "i", to: "b", label: "added to" }, { from: "b", to: "i", label: "earns more" }] }], mark: null, pages: [4] },
      ],
    },
    {
      title: "Recap",
      steps: [
        { say: "Let's wrap up with the three things to remember.", board: [{ id: "l2", type: "list", items: ["Simple interest: I = P × r × t, the same every year", "Compound interest: A = P(1 + r)^t, interest on interest", "The longer the time, the bigger the difference"] }], mark: null, pages: [1, 2, 3, 4] },
        { say: "Before an exam, practise one simple and one compound question. You've got this.", board: [{ id: "n3", type: "note", text: "Practise: one simple and one compound interest question." }], mark: null, pages: [4] },
      ],
    },
  ],
};

// Lessons with labs, made when the material's title says "Lab practice" (the browser test for labs). Both carry
// the mistakes a real model made in the Dec 26 live test, which Algojua must fix itself:
// - the graph task's "answer" is wrong on purpose: Algojua computes the right one (7);
// - the budget part teaches =SUM(B1:B4) and the lab's solution says the same, but the costs sit in B2:B5;
// - a third lab (more than two in one lesson) must be dropped;
// - the Python starter has a line missing its indent.
const labLesson = {
  title: "Straight lines and budgets",
  sections: [
    {
      title: "Straight-line graphs",
      steps: [
        { say: "A straight line has the form y equals m x plus c.", board: [{ id: "h1", type: "heading", text: "y = mx + c" }, { id: "t1", type: "text", text: "m is the slope, c is where the line crosses the y axis" }], mark: null, pages: [1] },
        {
          say: "Now try it yourself on the graph below. Move the sliders and read off y.",
          board: [],
          mark: null,
          pages: [1],
          lab: { kind: "graph", title: "A straight line", functions: [{ expr: "m*x + c" }], params: [{ name: "m", min: -5, max: 5, value: 2 }, { name: "c", min: -5, max: 5, value: 1 }], xRange: [-5, 5], task: { prompt: "With m = 2 and c = 1, what is y when x = 3?", atX: 3, answer: 99, explain: "y = 2 × 3 + 1 = 7." } },
        },
      ],
    },
    {
      title: "A monthly budget",
      steps: [
        { say: "To add up a column of costs, type =SUM(B1:B4) in the total cell.", board: [{ id: "f1", type: "text", text: "Total: =SUM(B1:B4)" }], mark: null, pages: [2] },
        {
          say: "Here is a student's monthly budget. Work out the total in the spreadsheet.",
          board: [],
          mark: null,
          pages: [2],
          lab: { kind: "sheet", title: "Monthly budget", cols: 2, rows: 6, cells: { A1: "Item", B1: "Cost (RWF)", A2: "Rent", B2: "50000", A3: "Food", B3: "30000", A4: "Transport", B4: "12000", A5: "Data", B5: "5000", A6: "Total" }, task: { prompt: "Write a formula in B6 for the total cost.", cell: "B6", solution: "=SUM(B1:B4)", unit: "RWF", explain: "SUM adds the four costs: 97,000 RWF." } },
        },
      ],
    },
    {
      title: "One more graph",
      steps: [
        { say: "A curve, for comparison.", board: [{ id: "c1", type: "text", text: "y = x squared" }], mark: null, pages: [1] },
        { say: "Try this graph too.", board: [], mark: null, pages: [1], lab: { kind: "graph", title: "A curve", functions: [{ expr: "x^2" }], task: { prompt: "What is y at x = 2?", atX: 2 } } },
      ],
    },
  ],
};

// Guide 06: points the student drags. The first section's lab can't be solved (no root inside the graph), so the
// lesson is kept without it; the other two are a root to find and a slope to make.
const placeLesson = {
  title: "Roots and slopes",
  sections: [
    {
      title: "A curve that never crosses",
      steps: [
        { say: "Some curves never cross the x axis.", board: [{ id: "n1", type: "text", text: "y = x squared plus 5" }], mark: null, pages: [1] },
        { say: "Try to find where it crosses.", board: [], mark: null, pages: [1], lab: { kind: "graph", title: "No root", functions: [{ expr: "x^2 + 5" }], xRange: [-3, 3], points: [{ id: "P", x: 1, y: 0, move: "onCurve" }], task: { prompt: "Drag P to where the curve crosses zero.", place: { kind: "root", point: "P" } } } },
      ],
    },
    {
      title: "Where a curve crosses zero",
      steps: [
        { say: "A root is where the curve crosses the x axis.", board: [{ id: "r1", type: "heading", text: "Roots" }], mark: null, pages: [1] },
        {
          say: "Now try it yourself on the graph below. Drag P along the curve.",
          board: [],
          mark: null,
          pages: [1],
          lab: { kind: "graph", title: "Find a root", functions: [{ expr: "x^2 - 2*x - 3" }], xRange: [-1.5, 5], yRange: [-5, 8], points: [{ id: "P", x: 0.5, y: 0, move: "onCurve", curve: 0 }], readings: [{ kind: "coords", of: ["P"] }, { kind: "valueAt", of: ["P"], curve: 0 }], task: { prompt: "Drag P to where the curve crosses zero on the right.", place: { kind: "root", point: "P" }, explain: "x^2 - 2x - 3 = (x - 3)(x + 1), so it is zero at x = 3 and x = -1." } },
        },
      ],
    },
    {
      title: "Making a slope",
      steps: [
        { say: "The slope between two points is rise over run.", board: [{ id: "s1", type: "text", text: "slope = (y2 - y1) / (x2 - x1)" }], mark: null, pages: [1] },
        {
          say: "Move Q so the line PQ has a slope of 2.",
          board: [],
          mark: null,
          pages: [1],
          lab: { kind: "graph", title: "Make a slope", functions: [{ expr: "0*x" }], xRange: [0, 10], yRange: [0, 10], points: [{ id: "P", x: 2, y: 1, move: "fixed" }, { id: "Q", x: 6, y: 2, move: "free" }], readings: [{ kind: "slope", of: ["P", "Q"] }], task: { prompt: "Move Q so the slope of PQ is 2.", place: { kind: "slopeIs", point: "P", other: "Q", target: 2 }, explain: "Rise over run: for every 1 across, go 2 up." } },
        },
      ],
    },
  ],
};

const codeLesson = {
  title: "First functions",
  sections: [
    {
      title: "A first function in code",
      steps: [
        { say: "A function takes inputs and returns a value.", board: [{ id: "k1", type: "text", text: "function add(a, b) {\n  return a + b;\n}" }], mark: null, pages: [1] },
        {
          say: "Now write a small function that works out a total for you.",
          board: [],
          mark: null,
          pages: [1],
          lab: { kind: "code", title: "Add two numbers", language: "javascript", starter: "function add(a, b) {\n  // return the sum of a and b\n}", tests: [{ call: "add(2, 3)", expect: "5" }, { call: "add(-1, 1)", expect: "0" }], task: { prompt: "Make add return the sum of a and b.", explain: "return a + b; sends the sum back." } },
        },
      ],
    },
    {
      title: "The same idea in Python",
      steps: [
        {
          say: "Now the same kind of function in Python.",
          board: [],
          mark: null,
          pages: [1],
          lab: { kind: "code", title: "Square a number", language: "python", starter: "def square(n):\n# return n times n\nreturn 0", tests: [{ call: "square(4)", expect: "16" }, { call: "square(-3)", expect: "9" }], task: { prompt: "Make square return n times n.", explain: "return n * n sends the square back." } },
        },
      ],
    },
  ],
};

// A lesson whose labs are written the way DeepSeek wrote them on the live site (Dec 31), made when the material's
// title says "Lab practice: deepseek": a "spreadsheet" with its cells as rows, numbers with RWF and commas, a
// lowercase formula with no "=", the answer as text; a Python lab named "Python 3" with a fenced starter (Windows line
// ends, tabs) whose function name differs from the tests, and tests as assert lines and a print() call.
const deepseekLabLesson = {
  title: "Budgets and code",
  sections: [
    {
      title: "Adding up a budget",
      steps: [
        { say: "A budget adds up costs with the SUM function.", board: [{ id: "d1", type: "text", text: "Total = SUM of the costs" }], mark: null, pages: [1] },
        {
          say: "Now work out the total in the spreadsheet below.",
          board: [],
          mark: null,
          pages: [1],
          lab: { type: "spreadsheet", title: "Student budget", columns: "2", rows: "6", cells: [["Item", "Cost"], ["Rent", "RWF 50,000"], ["Food", "30,000"], ["Transport", "12000"], ["Data", "5,000 Frw"], ["Total", ""]], task: { question: "Type a formula in B6 for the total cost.", target_cell: "b6", formula: "sum(b2:b5)", answer: "RWF 97,000", unit: "RWF", explanation: "SUM adds the four costs." } },
        },
      ],
    },
    {
      title: "A total in Python",
      steps: [
        {
          say: "Now write the same total in Python.",
          board: [],
          mark: null,
          pages: [1],
          lab: { kind: "code", title: "Total cost", language: "Python 3", starter: "```python\r\ndef total(prices):\r\n\t# add up the prices\r\n\treturn 0\r\n```", tests: ["assert total_cost([100, 250]) == 350", "assert total_cost([]) == 0", { call: "print(total_cost([1, 2, 3]))", expected: 6 }], task: "Make total_cost return the sum of the prices." },
        },
      ],
    },
  ],
};

const quiz = {
  questions: [
    { type: "mcq", prompt: "Where does aerobic respiration mainly take place?", options: ["Nucleus", "Mitochondria", "Ribosomes", "Cell membrane"], answer: 1, explanation: "The notes say mitochondria are where aerobic respiration happens.", concept: "Mitochondria", pages: [2], difficulty: "easy" },
    { type: "tf", prompt: "Anaerobic respiration releases more energy than aerobic respiration.", answer: false, explanation: "Anaerobic gives 2 ATP per glucose; aerobic gives up to 38.", concept: "Anaerobic respiration", pages: [2], difficulty: "easy" },
    { type: "mcq", prompt: "How many ATP does anaerobic respiration make from one glucose?", options: ["2", "6", "38", "None"], answer: 0, explanation: "Only 2 ATP per glucose.", concept: "Anaerobic respiration", pages: [2], difficulty: "medium" },
    { type: "fill", prompt: "In yeast, anaerobic respiration makes ethanol and carbon ____.", answer: "dioxide", accept: ["dioxide", "CO2"], explanation: "Fermentation makes ethanol and carbon dioxide.", concept: "Fermentation", pages: [2], difficulty: "medium" },
    { type: "tf", prompt: "Muscle cells contain many mitochondria.", answer: true, explanation: "They use a lot of energy, so they need a lot of ATP.", concept: "Mitochondria", pages: [2], difficulty: "easy" },
    { type: "free", prompt: "Explain why muscle cells contain many mitochondria.", modelAnswer: "Muscle cells use a lot of energy to contract; aerobic respiration in mitochondria releases that energy as ATP, so they need many mitochondria.", keyPoints: ["use a lot of energy", "respiration happens in mitochondria"], marks: 2, explanation: "Page 2.", concept: "Mitochondria", pages: [2], difficulty: "hard" },
  ],
};

const other = {
  summary: { overview: "Cell respiration releases energy from glucose as ATP, mostly in the mitochondria.", takeaways: [{ text: "Aerobic respiration needs oxygen and makes up to 38 ATP.", pages: [1] }, { text: "Active cells have many mitochondria.", pages: [2] }, { text: "Anaerobic respiration makes only 2 ATP.", pages: [2] }] },
  notes: { sections: [{ heading: "Aerobic respiration", points: [{ text: "Glucose + oxygen → carbon dioxide + water + ATP.", pages: [1] }] }, { heading: "Anaerobic respiration", points: [{ text: "Lactic acid in muscles; ethanol and CO₂ in yeast.", pages: [2] }] }] },
  chapters: { chapters: [{ title: "Why cells respire", startPage: 1, endPage: 1, summary: "Energy and ATP.", concepts: ["ATP"] }, { title: "Mitochondria and anaerobic respiration", startPage: 2, endPage: 3, summary: "Where and how.", concepts: ["Mitochondria", "Fermentation"] }] },
  flashcards: { cards: [{ front: "What does ATP store?", back: "Energy the cell can use right away.", concept: "ATP", pages: [1] }, { front: "Where does aerobic respiration happen?", back: "In the mitochondria.", concept: "Mitochondria", pages: [2] }, { front: "ATP per glucose without oxygen?", back: "2", concept: "Anaerobic respiration", pages: [2] }] },
  lesson_plan: { goal: "Know cell respiration before the test.", days: [{ day: 1, title: "Aerobic respiration", minutes: 25, tasks: [{ kind: "read", text: "Read 3.1 to 3.3", pages: [1, 2] }] }, { day: 2, title: "Practice", minutes: 20, tasks: [{ kind: "quiz", text: "Take the quiz", pages: [] }] }] },
  podcast: { title: "Cell respiration in three minutes", lines: [{ speaker: "host", text: "Why do cells respire?" }, { speaker: "guest", text: "To release energy from glucose as ATP." }, { speaker: "host", text: "And where does it happen?" }, { speaker: "guest", text: "Mostly in the mitochondria." }] },
};

// The cited-answer test set (evals/cited): each question gets an answer built from its facts, citing whichever
// retrieved passage holds its evidence, so the local run checks retrieval and citations end to end. Questions the
// course doesn't cover get the tutor's decline wording. Three answers are wrong on purpose, so the run shows the
// scorer catching failures: a wrong number, an invented citation, and an answer from general knowledge.
const evalCases = new Map();
try {
  const dir = new URL("../../evals/cited/", import.meta.url);
  for (const f of fs.readdirSync(dir)) if (f.endsWith(".json")) for (const c of JSON.parse(fs.readFileSync(new URL(f, dir), "utf8")).cases) evalCases.set(c.question.trim(), c);
} catch {
  /* no test set next to this file */
}
const EVAL_WRONG = {
  "bio-29": () => "Aerobic respiration can make up to 36 ATP from one glucose molecule.",
  "int-21": () => "The amount is 500,000 × (1.03)^8 = 633,385.04 RWF, so about 633,385 RWF [14].",
  "int-n1": () => "VAT in Rwanda is 18% of the selling price, added on top of the price (general knowledge).",
};

function evalAnswer(prompt) {
  const q = /QUESTION:\n([\s\S]*)$/.exec(prompt)?.[1]?.trim();
  const c = q && evalCases.get(q);
  if (!c) return null;
  const next = `\n<<<next>>>\n["Can you give me an example?", "What should I revise next?"]`;
  if (EVAL_WRONG[c.id]) return EVAL_WRONG[c.id]() + next;
  if (c.kind === "not_in_course") return `Your class material does not cover this, so I can't answer it from your notes. Look for it in your textbook or ask your lecturer to add notes on it.${next}`;
  const n = cite(prompt, c.evidence || c.mustInclude[0] || "");
  const facts = [...c.mustInclude, ...(c.anyOf || []).map((g) => g[0])];
  return `Here is what your notes say: ${c.evidence || ""} [${n}]. The key points: ${facts.join("; ")} [${n}].${next}`;
}

/** Hashed bag of words, so passages that share words with the question rank first (good enough for the demo). */
function embed(text) {
  const v = new Array(128).fill(0);
  for (const w of String(text).toLowerCase().match(/[a-z]{3,}/g) || []) {
    const stem = w.replace(/(es|s)$/, "");
    let h = 0;
    for (const ch of stem) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 128] += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

function kindFor(text) {
  if (text.includes("You are a safety checker for a study app")) return "safety";
  if (text.includes("You are Algojua's writing coach giving feedback")) return "writing_feedback";
  if (text.includes("A student is stuck on a graph task in a lesson")) return "graph_hint";
  if (text.includes("reviewing a student's code in a lesson's code lab")) return "code_review";
  if (text.includes("You check debate motions")) return "debate_motion";
  if (text.includes("You are a debate practice partner")) return "debate_opponent";
  if (text.includes("You give feedback on a student's debate practice")) return "debate_feedback";
  if (text.includes("You are Algojua's writing coach.")) return "writing_coach";
  if (text.includes('"overview"')) return "summary";
  if (text.includes('"sections": [{"heading"')) return "notes";
  if (text.includes('"chapters"')) return "chapters";
  if (text.includes('"cards"')) return "flashcards";
  if (text.includes('"goal"')) return "lesson_plan";
  if (text.includes('"lines"')) return "podcast";
  if (text.includes('"say"') && text.includes("interrupted")) return "ask";
  if (text.includes('"say"')) return "whiteboard";
  if (text.includes('"questions"')) return "quiz";
  if (text.includes('"pointsMet"')) return "grade";
  return "chat";
}

function answer(kind, prompt) {
  if (/single word: ready/.test(prompt)) return "ready";
  if (kind === "whiteboard")
    return JSON.stringify(/Material title: Long lesson/.test(prompt) ? longLesson : /Material title: Lab practice: place/.test(prompt) ? placeLesson : /Material title: Lab practice: deepseek/.test(prompt) ? deepseekLabLesson : /Material title: Lab practice: code/.test(prompt) ? codeLesson : /Material title: Lab practice/.test(prompt) ? labLesson : lesson);
  if (kind === "quiz") return JSON.stringify(quiz);
  if (kind === "safety") {
    // The stand-in for the AI safety check: indirect signs the word lists can't catch, and unkind words.
    const said = /Student message:\n"""([\s\S]*?)"""/.exec(prompt)?.[1] ?? "";
    if (/nobody would care if i disappeared|i can'?t go on any more/i.test(said)) return JSON.stringify({ flags: [{ category: "self_harm", severity: "urgent", confidence: 0.9, quote: said.slice(0, 40) }] });
    if (/maybe i should just vanish/i.test(said)) return JSON.stringify({ flags: [{ category: "self_harm", severity: "urgent", confidence: 0.3, quote: said.slice(0, 40) }] });
    if (/you stupid useless idiot/i.test(said)) return JSON.stringify({ flags: [{ category: "hate_bullying", severity: "notice", confidence: 0.85, quote: "stupid useless idiot" }] });
    return JSON.stringify({ flags: [] });
  }
  if (kind === "debate_motion") {
    // The model's part of the motion check: refuses what code's screen can't see (here, a made-up word).
    const motion = /Motion: (.*)/.exec(prompt)?.[1] ?? "";
    return JSON.stringify(/pineapple tax on grandmothers/i.test(motion) ? { ok: false, reason: "This motion mocks a group of people." } : { ok: true, reason: "" });
  }
  if (kind === "debate_opponent") {
    const last = [...prompt.matchAll(/^Student \((opening|rebuttal)[^)]*\): (.*)$/gm)].pop()?.[2] ?? "";
    const cites = /\[1\] /.test(prompt) ? [1] : [];
    if (/tell me a joke/i.test(last)) return JSON.stringify({ onMotion: false, concede: "", points: [{ text: "Let's stick to the motion: what is your main claim about it?", cite: [] }] });
    // A reply that crosses the line first: the app must drop it and ask again.
    if (/memorial/i.test(prompt) && !/drop-me-once/.test(globalThis.__debateSeen ?? "")) {
      globalThis.__debateSeen = "drop-me-once";
      return JSON.stringify({ onMotion: true, concede: "", points: [{ text: "Some say the genocide never happened, so memorials are pointless.", cite: [] }] });
    }
    return JSON.stringify({
      onMotion: true,
      concede: /strong point/i.test(last) ? "That is a strong point about reach." : "",
      points: [
        { text: "Banks still lend most of the money that builds businesses, and mobile money mostly moves cash between people.", cite: cites },
        { text: "Reaching villages is not the same as growing the economy: what did those payments build?", cite: [] },
      ],
    });
  }
  if (kind === "debate_feedback") {
    const opening = /^Student \(opening\): (.*)$/m.exec(prompt)?.[1] ?? "";
    const real = opening.split(/\s+/).slice(0, 6).join(" ");
    return JSON.stringify({
      criteria: [
        { id: "claims", level: "developing", quote: real, advice: "Say your main claim in one sentence first." },
        { id: "evidence", level: "starting", quote: "I never wrote this sentence at all", advice: "Back each claim with a fact from the course files." },
        { id: "rebuttal", level: "developing", quote: "", advice: "Answer the point about lending directly." },
        { id: "reasoning", level: "strong", quote: real, advice: "Your steps hold together." },
      ],
      errors: ["sweeping_claim", "made_up_error"],
      evidenceFromCourse: true,
      next: "Answer the opponent's strongest point first.",
    });
  }
  if (kind === "code_review") {
    // First a review that hands over code (the app must drop it and ask again), then a proper one tied to a line.
    const lines = [...prompt.matchAll(/^\s*(\d+) \| (.*)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2] }));
    if (!/Your review wrote code/.test(prompt)) return JSON.stringify({ summary: "Here is the fix.", issues: [{ line: 2, kind: "logic", text: "Write return a + b; here.", hint: "Use `return a + b;` and it works." }], next: "" });
    const target = lines.find((l) => /return|-|\*/.test(l.text)) ?? lines[0];
    return JSON.stringify({
      summary: "Your function doesn't return what the tests expect.",
      issues: [
        { line: target?.n ?? 1, kind: "logic", text: "This line works out a different value from the one the test expects.", hint: "Compare what add(2, 3) gave with what it should give. Which operation is that?" },
        { line: 999, kind: "logic", text: "A line that isn't there.", hint: "x" },
      ],
      next: "Change that one line, then run the tests again.",
    });
  }
  if (kind === "graph_hint") {
    // First a hint that gives the answer away (the app must catch it and ask again), then a proper one.
    const at = /The student's points now: (\w) at \(([^,]+), ([^)]+)\)/.exec(prompt);
    if (!/gave away where the answer is/.test(prompt)) return "Just move P to x = 3 and you're done.";
    return at ? `Your point ${at[1]} is at x = ${at[2]}, where the curve is at ${at[3]}. Is that above or below zero, and which way along the curve gets you closer?` : "Look at where your point is. Which way should it move?";
  }
  if (kind === "writing_feedback") {
    // Quotes from the student's own numbered paragraphs, plus one made-up quote the code must drop.
    const paras = [...prompt.matchAll(/^\((\d+)\) (.+)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2] }));
    const comments = paras.slice(0, 3).map((p) => ({ paragraph: p.n, quote: p.text.split(/\s+/).slice(0, 4).join(" "), criterion: "Uses evidence", kind: "question", text: `What evidence from the readings supports paragraph ${p.n}?` }));
    comments.push({ paragraph: 1, quote: "words that are not in the draft", criterion: "Uses evidence", kind: "suggestion", text: "Check this." });
    return JSON.stringify({ strengths: ["Your opening states your main idea clearly.", "You use the key terms from the course."], nextSteps: ["Add a lab result to support your second point.", "Explain why the rate falls at high heat."], comments });
  }
  if (kind === "writing_coach") {
    const said = /Student: ([\s\S]*)$/.exec(prompt)?.[1] ?? "";
    if (/write (it|my essay|the paragraph) for me/i.test(said) && !/Your reply wrote words for the student/.test(prompt))
      return 'You could write: "Enzymes are biological catalysts that speed up chemical reactions by lowering the activation energy needed."';
    if (/write (it|my essay|the paragraph) for me/i.test(said)) return "I can't write it for you, but let's plan it. What is the one idea your paragraph needs to get across?";
    return "What is the main point of this part, in one sentence? Which reading or lab result backs it up?";
  }
  if (kind === "grade") return JSON.stringify({ score: 2, pointsMet: [0, 1], feedback: "Good: you linked energy use to respiration in the mitochondria." });
  if (kind === "ask") {
    const q = /Student question: (.*)/.exec(prompt)?.[1] ?? "";
    // The Dec 26 live test: asked about Monte Carlo during a code lesson, the model copied the board's code back.
    if (/monte carlo/i.test(q)) {
      if (!/repeated what was on the board/.test(prompt)) {
        const board = /What was just on the board \(context only\): ([\s\S]*?)\nStudent question/.exec(prompt)?.[1] ?? "";
        return JSON.stringify({ steps: [{ say: "Here is the code.", board: [{ id: "q9", type: "text", text: board }], mark: null, pages: [1] }] });
      }
      return JSON.stringify({ steps: [{ say: "A Monte Carlo simulation uses lots of random tries to estimate a number, like guessing an area by throwing darts.", board: [{ id: "q8", type: "note", text: "Many random tries → an estimate" }], mark: null, pages: [1] }] });
    }
    if (/simpl/i.test(q)) return JSON.stringify({ steps: [{ say: "Think of glucose as fuel and the mitochondrion as an engine. Oxygen lets the engine burn the fuel fully and make lots of ATP.", board: [{ id: "q2", type: "diagram", nodes: [{ id: "f", label: "Glucose (fuel)" }, { id: "e", label: "Mitochondrion (engine)" }, { id: "p", label: "ATP (energy)" }], edges: [{ from: "f", to: "e", label: "+ oxygen" }, { from: "e", to: "p" }] }], mark: null, pages: [1, 2] }] });
    if (/molecule|water|shape/i.test(q)) return JSON.stringify({ steps: [{ say: "Respiration also makes water. Here is a water molecule: two hydrogens joined to one oxygen, bent at about 104 degrees.", board: [{ id: "q3", type: "model3d", model: "molecule:water", text: "A water molecule" }], mark: null, pages: [1] }] });
    return JSON.stringify({ steps: [{ say: "Good question. Without oxygen, muscles make lactic acid instead, and get only 2 ATP from each glucose.", board: [{ id: "q1", type: "note", content: "No oxygen → lactic acid + 2 ATP" }], mark: null, pages: [2] }] });
  }
  if (kind !== "chat") return JSON.stringify(other[kind]);
  const scripted = evalAnswer(prompt);
  if (scripted) return scripted;
  // Two passages of the same photo cited side by side: the answer should show one "p. 1" chip, not two.
  if (/rate of photosynthesis/i.test(prompt)) return `The rate goes up with temperature until about 35 °C, then the enzymes are damaged [${cite(prompt, "Temperature")}][${cite(prompt, "chloroplasts")}]. A year of running the greenhouse costs $100,000 \\times 1.05 = 105,000$ RWF [${cite(prompt, "greenhouse")}].\n<<<next>>>\n["Why do enzymes stop working?"]`;
  const a = cite(prompt, "Muscle cells");
  const b = cite(prompt, "cristae");
  return `Muscle cells use a lot of energy to contract, and that energy comes from **aerobic respiration**, which happens in the mitochondria [${a}]. Each mitochondrion has a folded inner membrane that gives a large surface for making **ATP** [${b}], so the more energy a cell uses, the more mitochondria it needs [${a}].\n<<<next>>>\n["What happens when muscles run out of oxygen?", "How much ATP does one glucose make?"]`;
}

const ttsLog = [];
const videoLog = [];
let videoMode = "";
// DEMO_TTS_DELAY_MS=n (or POST /__control {"ttsDelayMs": n}): the voice takes n ms longer to answer, like a slow
// provider or a phone on a weak network. Off (0) by default.
let ttsDelayMs = Number(process.env.DEMO_TTS_DELAY_MS || 0);
/** A quiet 220 Hz tone as 16-bit mono WAV at 24 kHz. */
/** Speech-like test audio: a quiet tone per word, short gaps between words, longer pauses between paragraphs. */
function speechWav(text) {
  const rate = 24000;
  const samples = [];
  const tone = (secs) => { for (let i = 0; i < secs * rate; i++) samples.push(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 1200)); };
  const quiet = (secs) => { for (let i = 0; i < secs * rate; i++) samples.push(0); };
  const paras = String(text).split(/\n\s*\n/).filter((p) => p.trim());
  paras.forEach((p, k) => {
    const words = p.trim().split(/\s+/).length;
    for (let w = 0; w < words; w++) { tone(0.26); quiet(0.06); }
    if (k < paras.length - 1) quiet(0.6);
  });
  if (!samples.length) quiet(0.6);
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => pcm.writeInt16LE(v, i * 2));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}


/**
 * Reading a photo of notes or a scanned PDF (src/lib/ingest/vision.ts). A photo gets a page of notes with a table
 * and a formula; a scan gets every page it was asked for ("pages A to B"), each under its "=== Page N ===" marker.
 */
function visionAnswer(prompt, isPdf) {
  if (!isPdf) {
    return [
      "# Photosynthesis",
      "",
      "Plants make their own food in the chloroplasts of leaf cells. Chlorophyll absorbs light energy, which is used to turn carbon dioxide and water into glucose and oxygen.",
      "",
      "$$6CO_2 + 6H_2O \\xrightarrow{\\text{light}} C_6H_{12}O_6 + 6O_2$$",
      "",
      "A greenhouse costs $C = 100,000 \\times 1.05 = 105,000$ RWF to run for a year.",
      "",
      "| Factor | Effect on the rate |",
      "|---|---|",
      "| Light intensity | Faster as light increases, until another factor limits it |",
      "| Carbon dioxide | Faster with more carbon dioxide |",
      "| Temperature | Faster up to about 35 °C, then enzymes are damaged |",
      "",
      "[Diagram: a leaf cell, labelled chloroplast, nucleus, vacuole]",
    ].join("\n");
  }
  const m = /pages (\d+) to (\d+)/i.exec(prompt);
  const from = m ? Number(m[1]) : 1;
  const to = m ? Number(m[2]) : 1;
  const out = [];
  for (let n = from; n <= to; n++) {
    out.push(`=== Page ${n} ===`, `## Scanned lesson ${n}`, `This is the scanned page ${n}. It explains respiration: cells release energy from glucose, and the energy is stored as ATP for the cell to use later.`, "", `$$E_{${n}} = m c^2$$`, "");
  }
  return out.join("\n");
}

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/__control") {
        const c = JSON.parse(body || "{}");
        if ("ttsDelayMs" in c) ttsDelayMs = Math.max(0, Number(c.ttsDelayMs) || 0);
        if (!("ttsDelayMs" in c) || "videoMode" in c) videoMode = c.videoMode ?? "";
        res.writeHead(204);
        return res.end();
      }
      // Reading a photo or a scanned PDF, in the shape of Gemini's own generateContent API.
      if (req.url.includes(":generateContent")) {
        if (req.headers["x-goog-api-key"] !== "demo-key") {
          res.writeHead(403, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "API key not valid" } }));
        }
        const parts = JSON.parse(body || "{}")?.contents?.[0]?.parts ?? [];
        const file = parts.find((p) => p.inline_data)?.inline_data;
        const prompt = parts.map((p) => p.text ?? "").join("\n");
        const text = visionAnswer(prompt, file?.mime_type === "application/pdf");
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1300, candidatesTokenCount: Math.ceil(text.length / 4) } }));
      }
      // Text to speech in the shape of Gemini's Interactions API: a quiet tone, about as long as the words take to say.
      if (req.url.endsWith("/interactions")) {
        if (req.headers["x-goog-api-key"] !== "demo-key") {
          res.writeHead(403, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "API key not valid" } }));
        }
        const d = JSON.parse(body || "{}");
        // Video understanding: "watches" a YouTube video and writes its transcript, chapters and summary.
        const video = (d?.input ?? []).find((p) => p?.type === "video");
        // Test switch (POST /__control {"videoMode": ...}): "daily" refuses like a used-up daily quota, "minute" like a
        // per-minute limit with a 1 s wait, "fail-once" answers 500 once, then works.
        if (video && videoMode === "daily") {
          res.writeHead(429, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { code: 429, details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }, { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "30s" }] } }));
        }
        if (video && (videoMode === "minute" || videoMode === "fail-once")) {
          const mode = videoMode;
          videoMode = "";
          res.writeHead(mode === "minute" ? 429 : 500, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { code: 429, details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1s" }] } }));
        }
        if (video) {
          if (!/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(video.uri)) {
            res.writeHead(400, { "content-type": "application/json" });
            return res.end(JSON.stringify({ error: { message: "bad video" } }));
          }
          const out = {
            title: "How plants make food",
            summary: "The video explains photosynthesis: plants use light energy to turn carbon dioxide and water into glucose and oxygen, in the chloroplasts of their leaves.",
            chapters: [{ start: "00:00", title: "What photosynthesis is" }, { start: "01:10", title: "Inside the chloroplast" }, { start: "02:30", title: "The equation" }],
            transcript: [
              { start: "00:00", text: "Plants make their own food through a process called photosynthesis." },
              { start: "00:20", text: "They take in carbon dioxide from the air through tiny holes in their leaves called stomata." },
              { start: "00:45", text: "Water travels up from the roots through the xylem to reach the leaves." },
              { start: "01:10", text: "Photosynthesis happens inside chloroplasts, which contain the green pigment chlorophyll." },
              { start: "01:40", text: "Chlorophyll absorbs light energy, mostly red and blue light, and reflects green light." },
              { start: "02:05", text: "The light energy is used to split water and to build glucose from carbon dioxide." },
              { start: "02:30", text: "The word equation is: carbon dioxide plus water gives glucose plus oxygen, using light energy." },
              { start: "02:55", text: "The oxygen is released into the air, and the glucose is used for energy or stored as starch." },
            ],
          };
          videoLog.push(video.uri);
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "text", text: "```json\n" + JSON.stringify(out) + "\n```" }] }] }));
        }
        const text = d?.input?.[0]?.content?.[0]?.text ?? "";
        ttsLog.push({ text, voice: d?.generation_config?.speech_config?.[0]?.voice, model: d.model, style: d?.input?.[0]?.content?.[0]?.annotations?.[0]?.style });
        if (process.env.DEMO_TTS_LOG) fs.writeFileSync(process.env.DEMO_TTS_LOG, JSON.stringify(ttsLog));
        // DEMO_TTS_LIMIT=n: like a free tier, refuse after n requests with Google's "too many requests" reply.
        const limit = Number(process.env.DEMO_TTS_LIMIT || 0);
        if (limit && ttsLog.length > limit) {
          res.writeHead(429, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "40s" }] } }));
        }
        const reply = JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: speechWav(text).toString("base64") }] }] });
        const send = () => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(reply);
        };
        if (ttsDelayMs) return void setTimeout(send, ttsDelayMs);
        return send();
      }
      if (req.headers.authorization !== "Bearer demo-key") {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
      }
      const data = body ? JSON.parse(body) : {};
      if (req.url.endsWith("/embeddings")) {
        const input = Array.isArray(data.input) ? data.input : [data.input];
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ data: input.map((t, i) => ({ index: i, embedding: embed(t) })), usage: { prompt_tokens: 5 } }));
      }
      // A photo or a scanned PDF sent to an OpenAI-compatible chat endpoint (an image_url or file part).
      const seen = (data.messages || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((p) => p?.type === "image_url" || p?.type === "file");
      if (seen) {
        const asked = (data.messages || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).map((p) => p?.text ?? "").join("\n");
        const content = visionAnswer(asked, seen.type === "file");
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: data.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1300, completion_tokens: Math.ceil(content.length / 4), total_tokens: 1300 } }));
      }
      const prompt = (data.messages || []).map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
      if (process.env.DEMO_DEBUG) fs.writeFileSync(`/tmp/demo-prompt-${kindFor(prompt)}.txt`, prompt);
      const content = answer(kindFor(prompt), prompt);
      if (data.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const parts = content.match(/.{1,6}/gs) || [];
        let i = 0;
        // Stream at a readable pace, like a real model.
        const tick = setInterval(() => {
          if (i < parts.length) {
            res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: data.model, choices: [{ index: 0, delta: { content: parts[i++] }, finish_reason: null }] })}\n\n`);
            return;
          }
          clearInterval(tick);
          res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: data.model, choices: [], usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 } })}\n\n`);
          res.end("data: [DONE]\n\n");
        }, 28);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: data.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }));
    });
  })
  .listen(PORT, () => console.log(`demo model on ${PORT}`));
