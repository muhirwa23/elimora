import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/api/**", "node_modules/**"],
    environment: "node",
    setupFiles: ["tests/vitest.setup.ts"],
    teardownTimeout: 10_000,
  },
});
