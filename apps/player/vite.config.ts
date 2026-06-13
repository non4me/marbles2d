import { defineConfig } from "vite";

// Standalone player. `base: "./"` makes the built bundle path-independent (works
// from a file server, a sub-path, or an <iframe> embed). Target es2022 to match
// the rest of the workspace.
export default defineConfig({
  base: "./",
  build: { outDir: "dist", target: "es2022", sourcemap: true },
  server: { port: 4317 },
});
