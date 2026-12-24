// Keeps public/pdf.worker.min.mjs in step with the installed pdf.js version.
const fs = require("node:fs");
const path = require("node:path");
try {
  const src = require.resolve("pdfjs-dist/build/pdf.worker.min.mjs");
  fs.mkdirSync(path.join(__dirname, "..", "public"), { recursive: true });
  fs.copyFileSync(src, path.join(__dirname, "..", "public", "pdf.worker.min.mjs"));
} catch (err) {
  console.warn("copy-pdf-worker: skipped:", err.message);
}
