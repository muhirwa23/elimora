// Serves Python for the code lab from our own site: copies Pyodide (MPL-2.0) from node_modules to public/pyodide.
const fs = require("node:fs");
const path = require("node:path");
const FILES = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json", "package.json"];
try {
  const src = path.dirname(require.resolve("pyodide/package.json"));
  const dest = path.join(__dirname, "..", "public", "pyodide");
  fs.mkdirSync(dest, { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(src, f), path.join(dest, f));
  fs.writeFileSync(path.join(dest, "LICENSE.txt"), "Pyodide is distributed under the Mozilla Public License 2.0 (MPL-2.0): https://github.com/pyodide/pyodide/blob/main/LICENSE\nThese files are unmodified copies from the pyodide npm package.\n");
} catch (err) {
  console.warn("copy-pyodide: skipped:", err.message);
}
