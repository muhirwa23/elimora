/**
 * Generators that work without an AI model, from the document's own sentences.
 * They keep the app usable before a provider is connected; output is marked offline.
 */
import type { StudyKind, Question } from "./schemas";
import type { StudyOptions } from "./prompts";

export interface Para {
  pageNo: number;
  heading: string | null;
  text: string;
}

const sentences = (t: string) =>
  (t.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+/g) || [t]).map((s) => s.trim()).filter((s) => s.split(" ").length >= 5);

interface Fact {
  term: string;
  rest: string;
  verb: string;
  sentence: string;
  pageNo: number;
  concept: string;
}

const DEF = /^(?:An?\s+|The\s+)?([A-Z][A-Za-z-]+(?:\s+[a-z][A-Za-z-]+){0,3})\s+(is|are|contains?|controls?|means|refers to|has|have|was|were)\s+(.{8,})$/;

function facts(paras: Para[]): Fact[] {
  const out: Fact[] = [];
  for (const p of paras) {
    for (const s of sentences(p.text)) {
      const m = s.match(DEF);
      if (m && m[1].split(" ").length <= 4) {
        out.push({ term: m[1], verb: m[2], rest: m[3].replace(/[.!?]$/, ""), sentence: s, pageNo: p.pageNo, concept: p.heading || m[1] });
      }
    }
  }
  return out;
}

function sections(paras: Para[]) {
  const map = new Map<string, Para[]>();
  for (const p of paras) {
    const h = p.heading || "Overview";
    if (!map.has(h)) map.set(h, []);
    if (p.text !== p.heading) map.get(h)!.push(p);
  }
  return [...map.entries()].filter(([, ps]) => ps.length);
}

export function offlineStudySet(kind: StudyKind, paras: Para[], opts: StudyOptions): unknown {
  const body = paras.filter((p) => p.text !== p.heading);
  const secs = sections(paras);
  const fs = facts(body);
  switch (kind) {
    case "summary": {
      const take = body.slice(0, 40).filter((_, i) => i % Math.max(1, Math.floor(body.length / 8)) === 0).slice(0, 8);
      return {
        overview: sentences(body.map((b) => b.text).join(" ")).slice(0, 3).join(" "),
        takeaways: take.map((p) => ({ text: sentences(p.text)[0] ?? p.text, pages: [p.pageNo] })),
      };
    }
    case "notes":
      return {
        sections: secs.map(([heading, ps]) => ({
          heading,
          points: ps.flatMap((p) => sentences(p.text).map((s) => ({ text: s, pages: [p.pageNo] }))).slice(0, 6),
        })),
      };
    case "chapters":
      return {
        chapters: secs.map(([title, ps]) => ({
          title,
          startPage: Math.min(...ps.map((p) => p.pageNo)),
          endPage: Math.max(...ps.map((p) => p.pageNo)),
          summary: sentences(ps[0].text)[0] ?? ps[0].text.slice(0, 160),
          concepts: [title],
        })),
      };
    case "flashcards": {
      const cards = fs.slice(0, opts.count ?? 20).map((f) => ({
        front: f.verb.startsWith("is") || f.verb.startsWith("are") ? `What ${f.verb} ${f.term.toLowerCase()}?` : `${f.term}: what does the material say?`,
        back: f.sentence,
        concept: f.concept,
        pages: [f.pageNo],
      }));
      if (!cards.length) {
        return { cards: body.slice(0, 12).map((p) => ({ front: `Explain: ${p.heading ?? "this idea"}`, back: sentences(p.text)[0] ?? p.text, concept: p.heading ?? "General", pages: [p.pageNo] })) };
      }
      return { cards };
    }
    case "quiz": {
      const terms = fs.map((f) => f.term);
      const qs: Question[] = [];
      fs.slice(0, opts.count ?? 10).forEach((f, i) => {
        const others = terms.filter((t) => t !== f.term).slice(i % 3, (i % 3) + 3);
        if (i % 3 === 2 || others.length < 3) {
          qs.push({ type: "fill", prompt: f.sentence.replace(f.term, "____"), answer: f.term, accept: [], explanation: f.sentence, concept: f.concept, pages: [f.pageNo], difficulty: "easy" });
        } else {
          const options = [...others, f.term].sort();
          qs.push({
            type: "mcq",
            prompt: `Which term fits: "____ ${f.verb} ${f.rest}"?`,
            options,
            answer: options.indexOf(f.term),
            explanation: f.sentence,
            concept: f.concept,
            pages: [f.pageNo],
            difficulty: "easy",
          });
        }
      });
      return { questions: qs.length ? qs : [{ type: "tf", prompt: sentences(body[0]?.text ?? "This material has content.")[0], answer: true, explanation: "Stated in the material.", concept: "General", pages: [body[0]?.pageNo ?? 1], difficulty: "easy" }] };
    }
    case "lesson_plan": {
      const days = Math.min(opts.days ?? 7, Math.max(1, secs.length + 1));
      return {
        goal: "Work through the material, then practise and review it.",
        days: Array.from({ length: days }, (_, d) => {
          const sec = secs[d];
          return sec
            ? { day: d + 1, title: sec[0], minutes: 30, tasks: [{ kind: "read", text: `Read "${sec[0]}"`, pages: [sec[1][0].pageNo] }, { kind: "flashcards", text: "Review your flashcards", pages: [] }] }
            : { day: d + 1, title: "Practice and review", minutes: 40, tasks: [{ kind: "quiz", text: "Take a quiz on everything so far", pages: [] }] };
        }),
      };
    }
    case "podcast": {
      const lines: { speaker: "host" | "guest"; text: string }[] = [{ speaker: "host", text: `Today we're going through ${secs[0]?.[0] ?? "this material"}. Where do we start?` }];
      for (const [h, ps] of secs.slice(0, 6)) {
        lines.push({ speaker: "host", text: `Tell me about ${h.toLowerCase()}.` });
        lines.push({ speaker: "guest", text: sentences(ps.map((p) => p.text).join(" ")).slice(0, 2).join(" ") });
      }
      return { title: secs[0]?.[0] ?? "Audio recap", lines };
    }
    case "whiteboard": {
      let n = 0;
      const id = () => `e${++n}`;
      return {
        title: secs[0]?.[0] ?? "Lesson",
        sections: secs.slice(0, 6).map(([title, ps]) => {
          const hid = id();
          const steps = [{ say: `Let's look at ${title.toLowerCase()}.`, board: [{ id: hid, type: "heading", text: title }], mark: null, pages: [ps[0].pageNo] }];
          for (const p of ps.slice(0, 3)) {
            const s = sentences(p.text);
            steps.push({ say: s.slice(0, 2).join(" "), board: [{ id: id(), type: "text", text: s[0] ?? p.text.slice(0, 160) }], mark: null, pages: [p.pageNo] } as never);
          }
          return { title, steps };
        }),
      };
    }
  }
}
