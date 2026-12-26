// Runs a student's JavaScript in a locked-off box: a sandboxed iframe with no access to the site (its origin is
// opaque, so it carries none of the student's cookies), no network, and a worker that is stopped when it runs too long.

export interface TestResult {
  call: string;
  expect: string;
  got: string;
  pass: boolean;
  error?: string;
}
export interface RunResult {
  output: string[];
  error: string | null;
  tests: TestResult[];
  timedOut: boolean;
}

const WORKER = `
const fmt = (v) => { if (typeof v === "string") return v; if (v === undefined) return "undefined"; try { return JSON.stringify(v); } catch { return String(v); } };
self.onmessage = (e) => {
  const { code, tests } = e.data;
  const out = [];
  let size = 0;
  const log = (...a) => { const line = a.map(fmt).join(" "); size += line.length; if (out.length < 200 && size < 20000) out.push(line); };
  console.log = log; console.info = log; console.warn = log; console.error = log;
  let error = null;
  const results = [];
  try {
    const calls = tests.map((t) => "() => (" + t.call + ")").join(",\\n");
    const fns = new Function(code + "\\n;return [" + calls + "];")();
    tests.forEach((t, i) => {
      try {
        const v = fns[i]();
        let want = t.expect;
        try { want = JSON.stringify(JSON.parse(t.expect)); } catch {}
        const got = fmt(v);
        results.push({ call: t.call, expect: t.expect, got, pass: got === want || String(v) === t.expect });
      } catch (err) {
        results.push({ call: t.call, expect: t.expect, got: "", pass: false, error: String(err && err.message || err) });
      }
    });
  } catch (err) {
    error = String(err && err.message || err);
    tests.forEach((t) => results.push({ call: t.call, expect: t.expect, got: "", pass: false, error: "The code didn't run" }));
  }
  self.postMessage({ output: out, error, tests: results });
};`;

const PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:">
<script>
window.addEventListener("message", (e) => {
  if (!e.data || e.data.type !== "run") return;
  const w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(WORKER)}], { type: "text/javascript" })));
  w.onmessage = (m) => parent.postMessage({ type: "result", id: e.data.id, ...m.data }, "*");
  w.onerror = (err) => { err.preventDefault(); parent.postMessage({ type: "result", id: e.data.id, output: [], error: String(err.message || "error"), tests: [] }, "*"); };
  w.postMessage({ code: e.data.code, tests: e.data.tests });
});
parent.postMessage({ type: "ready" }, "*");
</script>`;

/** Runs code (and the lesson's tests) once, in a fresh box that is thrown away afterwards. */
export function runJavaScript(code: string, tests: { call: string; expect: string }[], timeoutMs = 4000): Promise<RunResult> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
    const id = Math.random().toString(36).slice(2);
    let done = false;
    const finish = (r: RunResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove(); // also stops the worker
      resolve(r);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || !e.data) return;
      if (e.data.type === "ready") frame.contentWindow?.postMessage({ type: "run", id, code, tests }, "*");
      else if (e.data.type === "result" && e.data.id === id) {
        finish({ output: (e.data.output ?? []).map(String), error: e.data.error ? String(e.data.error) : null, tests: (e.data.tests ?? []) as TestResult[], timedOut: false });
      }
    };
    const timer = setTimeout(
      () => finish({ output: [], error: `Your code ran for more than ${Math.round(timeoutMs / 1000)} seconds, so it was stopped. Check for a loop that never ends.`, tests: tests.map((t) => ({ ...t, got: "", pass: false, error: "Stopped" })), timedOut: true }),
      timeoutMs,
    );
    window.addEventListener("message", onMessage);
    frame.srcdoc = PAGE;
    document.body.appendChild(frame);
  });
}
