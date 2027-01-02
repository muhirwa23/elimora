// Runs a student's code in a locked-off box: a sandboxed iframe with no access to the site (its origin is opaque, so
// it carries none of the student's cookies), no network, and a worker that is stopped when it runs too long.
import { labOutputMatches, labValuesMatch } from "./labCompare";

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

// Shared by both workers: compares results the same lenient way as the unit-tested functions in labCompare.ts.
const COMPARE = `const same = (${labValuesMatch.toString()});\nconst printedMatches = (${labOutputMatches.toString()});\n`;

const WORKER = `${COMPARE}
const fmt = (v) => { if (typeof v === "string") return v; if (v === undefined) return "undefined"; try { return JSON.stringify(v); } catch { return String(v); } };
// For checking, a string keeps its quotes, so the string "5" and the number 5 are told apart.
const shownOf = (v) => (typeof v === "string" ? JSON.stringify(v) : fmt(v));
self.prompt = () => { throw new Error("prompt() can't be used in the lab. Put the value in your code instead, like let n = 5;"); };
self.onmessage = (e) => {
  const { code, tests } = e.data;
  const out = [];
  let size = 0;
  const log = (...a) => { const line = a.map(fmt).join(" "); size += line.length; if (out.length < 200 && size < 20000) out.push(line); };
  console.log = log; console.info = log; console.warn = log; console.error = log;
  let error = null;
  const results = [];
  const calls = tests.filter((t) => t.call.trim());
  try {
    const list = calls.map((t) => "() => (" + t.call + ")").join(",\\n");
    const fns = new Function(code + "\\n;return [" + list + "];")();
    const printed = out.join("\\n");
    tests.forEach((t) => {
      if (!t.call.trim()) { results.push({ call: "", expect: t.expect, got: printed, pass: printedMatches(printed, t.expect) }); return; }
      const fn = fns[calls.indexOf(t)];
      const from = out.length;
      try {
        const v = fn();
        const got = fmt(v);
        let pass = same(shownOf(v), v === undefined ? "undefined" : String(v), t.expect);
        // A function that prints its answer instead of returning it still shows the right answer.
        const said = out.slice(from).join("\\n");
        if (!pass && v === undefined && said) pass = printedMatches(said, t.expect);
        results.push({ call: t.call, expect: t.expect, got: v === undefined && said ? said : got, pass });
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

// Pyodide's files and their sizes (unpacked), for the progress shown while they download. The cache name carries
// the version: when public/pyodide is updated, change it so phones fetch the new files.
const PY_VERSION = "314.0.8";
const PY_FILES = {
  "pyodide.mjs": 17758,
  "pyodide.asm.mjs": 1250259,
  "pyodide.asm.wasm": 9597892,
  "python_stdlib.zip": 2545550,
  "pyodide-lock.json": 119077,
} as const;
type PyFile = keyof typeof PY_FILES;
const PY_TOTAL = Object.values(PY_FILES).reduce((a, b) => a + b, 0);
const PY_CACHE = `algojua-pyodide-${PY_VERSION}`;

/**
 * Deletes the files kept for older versions of Python (13 MB each), so an update doesn't leave them on the phone.
 * Only Pyodide's own stores are touched; the one for this version stays.
 */
export async function dropOldPythonCaches(store: Pick<CacheStorage, "keys" | "delete"> | null | undefined = typeof caches !== "undefined" ? caches : null, keep = PY_CACHE): Promise<string[]> {
  if (!store) return [];
  try {
    const old = (await store.keys()).filter((name) => name !== keep && /(^|-)pyodide-/.test(name));
    await Promise.all(old.map((name) => store.delete(name).catch(() => false)));
    return old;
  } catch {
    return []; // storage blocked: nothing to tidy
  }
}
let droppedOld = false;
/** No new bytes for this long means the connection has stopped. A slow connection that keeps going is fine. */
const STALL_MS = 30_000;
/** Starting Python once its files are here: a few seconds, longer on a slow phone. */
const START_MS = 90_000;

export interface PythonProgress {
  phase: "download" | "start";
  loaded: number;
  total: number;
}

const PY_WORKER = (origin: string) => `
const base = "${origin}/pyodide/";
const HELP = [
  "import json, builtins",
  "def __algojua_show(v):",
  "    try:",
  "        return json.dumps(v)",
  "    except Exception:",
  "        return repr(v)",
  "def __algojua_input(prompt=''):",
  "    raise RuntimeError(\\"input() can't be used in the lab. Put the value in your code instead, like n = 5\\")",
  "builtins.input = __algojua_input",
].join("\\n") + "\\n";
${COMPARE}
let ready = null;
// Pyodide's files come from the page (which keeps them for next time), so the box itself needs no network.
async function start(files) {
  const url = (name, type) => URL.createObjectURL(new Blob([files[name]], { type }));
  const bytes = { [base + "pyodide.asm.wasm"]: ["application/wasm", files["pyodide.asm.wasm"]], [base + "python_stdlib.zip"]: ["application/zip", files["python_stdlib.zip"]] };
  const netFetch = self.fetch.bind(self);
  self.fetch = (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const hit = bytes[new URL(href, base).href];
    return hit ? Promise.resolve(new Response(hit[1], { status: 200, headers: { "content-type": hit[0] } })) : netFetch(input, init);
  };
  const { loadPyodide } = await import(url("pyodide.mjs", "text/javascript"));
  const createPyodideModule = (await import(url("pyodide.asm.mjs", "text/javascript"))).default;
  const lockFileContents = JSON.parse(new TextDecoder().decode(files["pyodide-lock.json"]));
  return loadPyodide({ indexURL: base, createPyodideModule, lockFileContents });
}
self.onmessage = async (e) => {
  if (e.data.type === "files") {
    ready = start(e.data.files);
    ready.then(() => self.postMessage({ type: "loaded" }), (err) => self.postMessage({ type: "failed", error: String(err && err.message || err) }));
    return;
  }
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
  const printed = out.join("\\n");
  for (const t of tests) {
    if (error) { results.push({ call: t.call, expect: t.expect, got: "", pass: false, error: "The code didn't run" }); continue; }
    if (!t.call.trim()) { results.push({ call: "", expect: t.expect, got: printed, pass: printedMatches(printed, t.expect) }); continue; }
    const from = out.length;
    try {
      ns.set("__algojua_call", t.call);
      py.runPython("__algojua_v = eval(__algojua_call)", { globals: ns });
      const shown = py.runPython("__algojua_show(__algojua_v)", { globals: ns });
      const text = py.runPython("str(__algojua_v)", { globals: ns });
      const none = py.runPython("__algojua_v is None", { globals: ns });
      let pass = same(shown, text, t.expect);
      // A function that prints its answer instead of returning it still shows the right answer.
      const said = out.slice(from).join("\\n");
      if (!pass && none && said) pass = printedMatches(said, t.expect);
      // Shown the Python way (None, True) rather than as JSON (null, true), though compared as before.
      const pyShown = py.runPython("repr(__algojua_v) if __algojua_v is None or isinstance(__algojua_v, bool) else __algojua_show(__algojua_v)", { globals: ns });
      results.push({ call: t.call, expect: t.expect, got: none && said ? said : pyShown, pass });
    } catch (err) {
      results.push({ call: t.call, expect: t.expect, got: "", pass: false, error: short(err) });
    }
  }
  ns.destroy();
  self.postMessage({ type: "result", id, output: out, error, tests: results });
};`;

// A module worker from a data: address: Pyodide needs a module worker, and in a frame with no origin of its own this
// is the kind that starts. The policy lets it fetch nothing at all: Pyodide's files are handed in by the page.
const PY_PAGE = (worker: string) => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src data: blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'">
<script>
const w = new Worker("data:text/javascript;base64,${btoa(unescape(encodeURIComponent(worker)))}", { type: "module" });
w.onmessage = (m) => parent.postMessage(m.data, "*");
w.onerror = (err) => { err.preventDefault(); parent.postMessage({ type: "failed", error: String(err.message || "Python didn't start.") }, "*"); };
window.addEventListener("message", (e) => {
  if (!e.data) return;
  if (e.data.type === "files") w.postMessage(e.data, Object.values(e.data.files));
  else if (e.data.type === "run") w.postMessage(e.data);
});
parent.postMessage({ type: "ready" }, "*");
</script>`;

class PythonLoadError extends Error {}

/**
 * One of Pyodide's files, from the phone's own store when it has it (so 13 MB is downloaded once, not every lesson),
 * else downloaded with progress. A download that stops sending bytes for 30 seconds fails; a slow one keeps going.
 */
async function pyFile(name: PyFile, onBytes: (n: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  const href = `/pyodide/${name}`;
  let store: Cache | null = null;
  try {
    store = typeof caches !== "undefined" ? await caches.open(PY_CACHE) : null;
    const hit = await store?.match(href);
    if (hit) {
      const buf = await hit.arrayBuffer();
      onBytes(buf.byteLength);
      return buf;
    }
  } catch {
    store = null; // private mode or storage blocked: download each time
  }
  const ctrl = new AbortController();
  let stall = setTimeout(() => ctrl.abort(), STALL_MS);
  // Another file failed: this one stops too (its message isn't shown, the first failure's is).
  if (signal?.aborted) ctrl.abort();
  signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
  try {
    const res = await fetch(href, { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new PythonLoadError(`Python couldn't download (error ${res.status}). Press Run to try again.`);
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(stall);
      stall = setTimeout(() => ctrl.abort(), STALL_MS);
      parts.push(value);
      size += value.byteLength;
      onBytes(value.byteLength);
    }
    const buf = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      buf.set(p, at);
      at += p.byteLength;
    }
    // Keep it for next time. A full store only means it is downloaded again next time.
    store?.put(href, new Response(buf.slice(0), { headers: { "content-type": res.headers.get("content-type") ?? "application/octet-stream" } })).catch(() => {});
    return buf.buffer;
  } catch (err) {
    if (err instanceof PythonLoadError) throw err;
    throw new PythonLoadError(
      ctrl.signal.aborted
        ? "Python stopped downloading because the connection went quiet. Check your internet and press Run again. What already downloaded is kept."
        : "Python couldn't download. Check your internet and press Run again.",
    );
  } finally {
    clearTimeout(stall);
  }
}

let pyFrame: HTMLIFrameElement | null = null;
let pyState: Promise<void> | null = null;
const pyListeners = new Set<(p: PythonProgress | null) => void>();
let pyProgress: PythonProgress | null = null;
// Download progress arrives in many small pieces; on a slow phone redrawing the lab for each one (hundreds a second)
// slowed the download itself to minutes. The page hears about it at most every 300 ms, plus every change of phase.
const PROGRESS_EVERY_MS = 300;
let toldAt = 0;
let toldPhase: PythonProgress["phase"] | null = null;
let pendingTell: ReturnType<typeof setTimeout> | null = null;
const tellNow = (p: PythonProgress | null) => {
  if (pendingTell) clearTimeout(pendingTell);
  pendingTell = null;
  toldAt = Date.now();
  toldPhase = p?.phase ?? null;
  pyListeners.forEach((f) => f(pyProgress));
};
const tell = (p: PythonProgress | null) => {
  pyProgress = p;
  if (!p || p.phase !== toldPhase || p.loaded >= p.total || Date.now() - toldAt >= PROGRESS_EVERY_MS) tellNow(p);
  else if (!pendingTell) pendingTell = setTimeout(() => tellNow(pyProgress), PROGRESS_EVERY_MS - (Date.now() - toldAt));
};

/**
 * Downloads all of Python's files at once. The first failure stops the others, and from then on (or once `live()`
 * is false, Python having been started again) their progress is no longer counted, so a "Getting Python ready"
 * line can't come back after the failure was shown.
 */
export function downloadAll<N extends string>(
  names: N[],
  get: (name: N, onBytes: (n: number) => void, signal: AbortSignal) => Promise<ArrayBuffer>,
  onBytes: (n: number) => void,
  live: () => boolean,
): Promise<(readonly [N, ArrayBuffer])[]> {
  const stop = new AbortController();
  return Promise.all(
    names.map(async (name) => {
      try {
        const buf = await get(name, (n) => !stop.signal.aborted && live() && onBytes(n), stop.signal);
        return [name, buf] as const;
      } catch (err) {
        stop.abort();
        throw err;
      }
    }),
  );
}

/** Follows Python's download and start (for a progress line). Returns a function that stops following. */
export function watchPython(f: (p: PythonProgress | null) => void): () => void {
  f(pyState ? pyProgress : null);
  pyListeners.add(f);
  return () => {
    pyListeners.delete(f);
  };
}

/** Python is about 13 MB the first time (then kept on the phone), so one box is kept for the page and reused. */
function pythonBox(onLoading?: () => void): Promise<HTMLIFrameElement> {
  if (pyFrame && pyState) return pyState.then(() => pyFrame!);
  onLoading?.();
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
  pyFrame = frame;
  if (!droppedOld) {
    droppedOld = true;
    void dropOldPythonCaches();
  }
  let loaded = 0;
  tell({ phase: "download", loaded: 0, total: PY_TOTAL });
  const files = downloadAll(
    Object.keys(PY_FILES) as PyFile[],
    pyFile,
    (n) => {
      loaded += n;
      tell({ phase: "download", loaded, total: Math.max(PY_TOTAL, loaded) });
    },
    () => pyFrame === frame,
  );
  const boxReady = new Promise<void>((resolve) => {
    const onReady = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.data?.type !== "ready") return;
      window.removeEventListener("message", onReady);
      resolve();
    };
    window.addEventListener("message", onReady);
  });
  const state: Promise<void> = Promise.all([files, boxReady])
    .then(([got]) => {
      if (pyFrame !== frame) throw new PythonLoadError("Python was restarted. Press Run again.");
      tell({ phase: "start", loaded, total: Math.max(PY_TOTAL, loaded) });
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          window.removeEventListener("message", onMessage);
          reject(new PythonLoadError("Python took too long to start on this device. Close other apps and press Run again."));
        }, START_MS);
        const onMessage = (e: MessageEvent) => {
          if (e.source !== frame.contentWindow || !e.data) return;
          if (e.data.type === "loaded" || e.data.type === "failed") {
            clearTimeout(timer);
            window.removeEventListener("message", onMessage);
            if (e.data.type === "loaded") resolve();
            else reject(new PythonLoadError(`Python didn't start on this device (${String(e.data.error || "unknown error").slice(0, 160)}). Press Run to try again.`));
          }
        };
        window.addEventListener("message", onMessage);
        const payload = Object.fromEntries(got);
        frame.contentWindow?.postMessage({ type: "files", files: payload }, "*", Object.values(payload));
      });
    })
    .then(() => tell(null))
    .catch((err) => {
      if (pyFrame === frame) resetPython();
      throw err;
    });
  pyState = state;
  frame.srcdoc = PY_PAGE(PY_WORKER(location.origin));
  document.body.appendChild(frame);
  return state.then(() => frame);
}

function resetPython() {
  pyFrame?.remove();
  pyFrame = null;
  pyState = null;
  tell(null);
}

/** Gets Python ready ahead of the first Run (download and start), so pressing Run is quick. Errors wait for Run. */
export function preparePython(): void {
  pythonBox().catch(() => {});
}

/** Runs Python and the lesson's tests. A run that takes too long stops the box; the next run starts a new one. */
export async function runPython(code: string, tests: { call: string; expect: string }[], opts: { timeoutMs?: number; onLoading?: () => void } = {}): Promise<RunResult> {
  let frame: HTMLIFrameElement;
  try {
    frame = await pythonBox(opts.onLoading);
  } catch (err) {
    return { output: [], error: err instanceof Error ? err.message : "Python didn't start.", tests: [], timedOut: false };
  }
  const timeoutMs = opts.timeoutMs ?? 8000;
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
