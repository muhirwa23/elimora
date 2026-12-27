import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The app renders on the client from JSON APIs, so Cache Components' static shell checks add no value here.
  cacheComponents: false,
  // Loaded from node_modules at runtime instead of bundled (pdf.js needs its worker file next to it).
  serverExternalPackages: ["pdfjs-dist", "mammoth", "linkedom", "@mozilla/readability"],
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/standard_fonts/**"],
  },
  poweredByHeader: false,
  async headers() {
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), display-capture=(self), microphone=(self), geolocation=(), payment=()" },
      // Scripts are left to Next.js; these directives stop framing, plugins, base-tag hijacking and off-site form posts.
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
      ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
    ];
    return [
      { source: "/:path*", headers: security },
      // Python for the code lab runs in a sandboxed frame with no origin of its own, so its files must be readable
      // across origins. They are public, unmodified Pyodide files.
      { source: "/pyodide/:file*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }, { key: "Cross-Origin-Resource-Policy", value: "cross-origin" }, { key: "Cache-Control", value: "public, max-age=604800" }] },
    ];
  },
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
