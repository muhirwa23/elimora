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

/* ------------------------------------------------------------------ */
/* Python (Pyodide, served from our own site)                          */
/* ------------------------------------------------------------------ */

const PY_WORKER = (origin: string) => `
import { loadPyodide } from "${origin}/pyodide/pyodide.mjs";
const ready = loadPyodide({ indexURL: "${origin}/pyodide/" });
ready.then(() => self.postMessage({ type: "loaded" }), (err) => self.postMessage({ type: "failed", error: String(err && err.message || err) }));
const HELP = "import json\\ndef __algojua_show(v):\\n    try:\\n        return json.dumps(v)\\n    except Exception:\\n        return repr(v)\\n";
self.onmessage = async (e) => {
  const py = await ready;
  const { id, code, tests } = e.data;
  const out = [];
  let size = 0;
  const push = (s) => { size += s.length; if (out.length < 200 && size < 20000) out.push(s); };
  py.setStdout({ batched: push });
  py.setStderr({ batched: push });
  const ns = py.toPy({});
  let error = null;
  const results = [];
  const short = (err) => String(err && err.message || err).trim().split("\\n").filter((l) => !/^\\s*File "\\/lib\\//.test(l)).slice(-3).join("\\n");
  try {
    await py.runPythonAsync(HELP, { globals: ns });
    await py.runPythonAsync(code, { globals: ns });
  } catch (err) {
    error = short(err);
  }
  for (const t of tests) {
    if (error) { results.push({ call: t.call, expect: t.expect, got: "", pass: false, error: "The code didn't run" }); continue; }
    try {
      ns.set("__algojua_call", t.call);
      py.runPython("__algojua_v = eval(__algojua_call)", { globals: ns });
      const shown = py.runPython("__algojua_show(__algojua_v)", { globals: ns });
      const text = py.runPython("str(__algojua_v)", { globals: ns });
      let want = t.expect, got = shown;
      try { want = JSON.stringify(JSON.parse(t.expect)); } catch {}
      try { got = JSON.stringify(JSON.parse(shown)); } catch {}
      results.push({ call: t.call, expect: t.expect, got: shown, pass: got === want || text === t.expect || shown === t.expect });
    } catch (err) {
      results.push({ call: t.call, expect: t.expect, got: "", pass: false, error: short(err) });
    }
  }
  ns.destroy();
  self.postMessage({ type: "result", id, output: out, error, tests: results });
};`;

// A module worker from a data: address: Pyodide needs a module worker, and in a frame with no origin of its own this
// is the kind that starts. The policy lets it load only Algojua's own Pyodide files, and fetch nothing else.
const PY_PAGE = (origin: string, worker: string) => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src ${origin}/pyodide/ data: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'">
<script>
const w = new Worker("data:text/javascript;base64,${btoa(unescape(encodeURIComponent(worker)))}", { type: "module" });
w.onmessage = (m) => parent.postMessage(m.data, "*");
w.onerror = (err) => { err.preventDefault(); parent.postMessage({ type: "failed", error: String(err.message || "Python didn't start.") }, "*"); };
window.addEventListener("message", (e) => { if (e.data && e.data.type === "run") w.postMessage(e.data); });
parent.postMessage({ type: "ready" }, "*");
</script>`;

let pyFrame: HTMLIFrameElement | null = null;
let pyState: Promise<void> | null = null;

/** Python is about 12 MB the first time (then cached), so one box is kept for the page and reused between runs. */
function pythonBox(onLoading?: () => void): Promise<HTMLIFrameElement> {
  if (pyFrame && pyState) return pyState.then(() => pyFrame!);
  onLoading?.();
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
  pyFrame = frame;
  pyState = new Promise<void>((resolve, reject) => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || !e.data) return;
      if (e.data.type === "loaded") {
        window.removeEventListener("message", onMessage);
        resolve();
      } else if (e.data.type === "failed") {
        window.removeEventListener("message", onMessage);
        reject(new Error(e.data.error || "Python didn't start."));
      }
    };
    window.addEventListener("message", onMessage);
    setTimeout(() => reject(new Error("Python took too long to start. Check your connection and try again.")), 90_000);
  }).catch((err) => {
    resetPython();
    throw err;
  });
  frame.srcdoc = PY_PAGE(location.origin, PY_WORKER(location.origin));
  document.body.appendChild(frame);
  return pyState.then(() => frame);
}

function resetPython() {
  pyFrame?.remove();
  pyFrame = null;
  pyState = null;
}

/** Runs Python and the lesson's tests. A run that takes too long stops the box; the next run starts a new one. */
export async function runPython(code: string, tests: { call: string; expect: string }[], opts: { timeoutMs?: number; onLoading?: () => void } = {}): Promise<RunResult> {
  let frame: HTMLIFrameElement;
  try {
    frame = await pythonBox(opts.onLoading);
  } catch (err) {
    return { output: [], error: err instanceof Error ? err.message : "Python didn't start.", tests: [], timedOut: false };
  }
  const timeoutMs = opts.timeoutMs ?? 6000;
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || !e.data || e.data.type !== "result" || e.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve({ output: (e.data.output ?? []).map(String), error: e.data.error ? String(e.data.error) : null, tests: (e.data.tests ?? []) as TestResult[], timedOut: false });
    };
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      resetPython();
      resolve({ output: [], error: `Your code ran for more than ${Math.round(timeoutMs / 1000)} seconds, so it was stopped. Check for a loop that never ends.`, tests: tests.map((t) => ({ ...t, got: "", pass: false, error: "Stopped" })), timedOut: true });
    }, timeoutMs);
    window.addEventListener("message", onMessage);
    frame.contentWindow?.postMessage({ type: "run", id, code, tests }, "*");
  });
}
