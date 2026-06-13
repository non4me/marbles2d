import { defineConfig } from "vitest/config";

// Root test runner for the whole workspace. Node environment by default;
// the browser-facing player wires its own jsdom/happy-dom config when it needs
// one. Determinism tests are plain Node — they run the core kernel directly.
export default defineConfig({
  test: {
    include: ["packages/**/src/**/*.test.ts", "tools/**/src/**/*.test.ts", "apps/**/src/**/*.test.ts"],
    environment: "node",
    reporters: ["default"],
  },
});
