import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The app renders on the client from JSON APIs, so Cache Components' static shell checks add no value here.
  cacheComponents: false,
  output: "standalone",
  // Loaded from node_modules at runtime instead of bundled (pdf.js needs its worker file next to it).
  serverExternalPackages: ["pdfjs-dist", "mammoth", "linkedom", "@mozilla/readability"],
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/standard_fonts/**"],
  },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
