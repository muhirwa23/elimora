// A tiny OpenAI-compatible server for testing the AI code paths without a real key.
// It answers chat completions (streaming and JSON) and embeddings with fixed, valid content.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 4010);
const sample = {
  summary: { overview: "Cells are the basic unit of life.", takeaways: [{ text: "All living things are made of cells.", pages: [1] }, { text: "Mitochondria release energy from glucose.", pages: [2] }] },
  notes: { sections: [{ heading: "Cells", points: [{ text: "Cell theory has three ideas.", pages: [1] }] }, { heading: "Organelles", points: [{ text: "The nucleus holds DNA.", pages: [2] }] }] },
  chapters: { chapters: [{ title: "Cells", startPage: 1, endPage: 1, summary: "What cells are.", concepts: ["Cell Theory"] }, { title: "Organelles", startPage: 2, endPage: 3, summary: "Parts of cells.", concepts: ["Mitochondria", "Chloroplasts"] }] },
  flashcards: { cards: [{ front: "What do mitochondria do?", back: "Release energy from glucose in respiration.", concept: "Mitochondria", pages: [2] }, { front: "What is a cell wall made of?", back: "Cellulose.", concept: "Plant Cells", pages: [3] }] },
  quiz: {
    questions: [
      { type: "mcq", prompt: "Where does aerobic respiration happen?", options: ["Nucleus", "Mitochondria", "Ribosome", "Vacuole"], answer: 1, explanation: "Page 2 says mitochondria.", concept: "Mitochondria", pages: [2], difficulty: "easy" },
      { type: "tf", prompt: "Animal cells have chloroplasts.", answer: false, explanation: "Only plant cells.", concept: "Plant Cells", pages: [3], difficulty: "easy" },
      { type: "fill", prompt: "Magnification = image size ÷ ____ size", answer: "actual", accept: ["real"], explanation: "Page 3.", concept: "Magnification", pages: [3], difficulty: "medium" },
      { type: "multi", prompt: "Which are only in plant cells?", options: ["Cell wall", "Nucleus", "Chloroplast", "Membrane"], answers: [0, 2], explanation: "Page 3.", concept: "Plant Cells", pages: [3], difficulty: "medium" },
      { type: "free", prompt: "Explain why muscle cells have many mitochondria.", modelAnswer: "They need lots of energy, released by respiration in mitochondria.", keyPoints: ["need energy", "respiration in mitochondria"], marks: 2, explanation: "Page 2.", concept: "Mitochondria", pages: [2], difficulty: "hard" },
    ],
  },
  lesson_plan: { goal: "Learn cells in a week.", days: [{ day: 1, title: "Cells", minutes: 30, tasks: [{ kind: "read", text: "Read page 1", pages: [1] }] }, { day: 2, title: "Practice", minutes: 20, tasks: [{ kind: "quiz", text: "Take the quiz", pages: [] }] }] },
  podcast: { title: "Cells in 3 minutes", lines: [{ speaker: "host", text: "What is a cell?" }, { speaker: "guest", text: "The smallest unit of life." }, { speaker: "host", text: "And mitochondria?" }, { speaker: "guest", text: "They release energy from glucose." }] },
  whiteboard: {
    title: "Cells",
    sections: [
      { title: "What is a cell", steps: [{ say: "Every living thing is made of cells.", board: [{ id: "e1", type: "heading", text: "Cells" }, { id: "e2", type: "text", text: "Smallest unit of life" }], mark: { target: "e2", style: "underline" }, pages: [1] }, { say: "Turn this cell around to see its parts.", board: [{ id: "m1", type: "model3d", model: "cell", text: "An animal cell" }], mark: null, pages: [1], check: { prompt: "Which part holds the DNA?", options: ["Nucleus", "Cell membrane", "Ribosome"], answer: 0, explain: "The nucleus holds the DNA." } }] },
      { title: "Respiration", steps: [{ say: "Mitochondria turn glucose into energy.", board: [{ id: "e3", type: "math", latex: "C_6H_{12}O_6 + 6O_2 \\rightarrow 6CO_2 + 6H_2O" }, { id: "e4", type: "diagram", nodes: [{ id: "a", label: "Glucose" }, { id: "b", label: "Mitochondria" }, { id: "c", label: "Energy" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] }], mark: null, pages: [2] }] },
    ],
  },
};

function kindFor(text) {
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

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.headers.authorization !== "Bearer mock-key") {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
    }
    const data = body ? JSON.parse(body) : {};
    if (req.url.endsWith("/embeddings")) {
      const input = Array.isArray(data.input) ? data.input : [data.input];
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: input.map((t, i) => ({ index: i, embedding: Array.from({ length: 8 }, (_, k) => ((t.length * (k + 1)) % 13) / 13) })), usage: { prompt_tokens: 5 } }));
    }
    const text = (data.messages || []).map((m) => m.content).join("\n");
    const kind = kindFor(text);
    let content;
    if (kind === "chat") content = "Mitochondria are where **aerobic respiration** happens [1]. They release energy from glucose [1][9].\n<<<next>>>\n[\"Why do muscle cells need many?\", \"What do ribosomes do?\"]";
    else if (kind === "ask") content = JSON.stringify({ steps: [{ say: "Good question. Ribosomes make proteins.", board: [{ id: "q1", type: "note", text: "Ribosomes = protein factories" }], mark: null, pages: [2] }] });
    else if (kind === "grade") content = JSON.stringify({ score: 1, pointsMet: [1], feedback: "You said they need energy; add that respiration happens in mitochondria." });
    else if (kind === "quiz" && text.includes("PAST PAPER")) content = JSON.stringify(sample.quiz);
    else content = JSON.stringify(sample[kind]);
    if (data.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const parts = content.match(/.{1,12}/gs) || [];
      for (const p of parts) res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: data.model, choices: [{ index: 0, delta: { content: p }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: data.model, choices: [], usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 } })}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: data.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }));
  });
});
server.listen(PORT, () => console.log(`mock llm on ${PORT}`));
