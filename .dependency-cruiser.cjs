// Dependency-direction guard. The structural guarantee behind the spec's
// "backend and admin diverge in two sprints without a shared core" warning:
// everything may depend on @marbles-race/core; core depends on NOTHING; the
// apps/tools never depend on each other. (IMPLEMENTATION-PLAN.md §3.)
module.exports = {
  forbidden: [
    {
      name: "core-is-leaf",
      comment: "@marbles-race/core must depend on nothing outside itself — it is the zero-dependency deterministic kernel.",
      severity: "error",
      from: { path: "^packages/core/src" },
      to: {
        pathNot: ["^packages/core/src", "node_modules/typescript/lib"],
        // core must not pull in ANY workspace package, npm runtime dep, or node builtin
        // (it has to run identically in Node, the browser, and the verifier).
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "core-no-node-builtins",
      comment: "core must be browser-safe — no node: builtins (crypto/fs/etc.). SHA-256/HMAC are implemented in pure TS.",
      severity: "error",
      from: { path: "^packages/core/src" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "no-cross-app",
      comment: "apps and tools must not import each other — they only share via @marbles-race/core. (Intra-app imports are fine; $1 = the importer's own app dir.)",
      severity: "error",
      from: { path: "^((?:apps|tools)/[^/]+)/" },
      to: {
        path: "^(?:apps|tools)/[^/]+/",
        pathNot: ["^$1/"],
      },
    },
    {
      name: "player-replay-only",
      comment: "the player must stay physics-free — import @marbles-race/core/replay only, never the full kernel (index/simulate/track-gen/fixtures/obstacles). This is the structural half of the no-physics-symbols bundle gate (IMPLEMENTATION-PLAN.md M3).",
      severity: "error",
      from: { path: "^apps/player/src" },
      to: { path: "^packages/core/src/(index\\.ts$|physics/|fixtures/|obstacles/|trackgen/)" },
    },
    {
      name: "no-circular",
      comment: "circular deps break the layering and the build.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    // Test files legitimately import vitest and the kernel they exercise; they
    // are not shipped, so the layering rules don't apply. Built output (dist/) is
    // bundled third-party code (e.g. PixiJS chunks) — never our source graph.
    exclude: { path: "(\\.test\\.ts$|(^|/)dist/)" },
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.base.json" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      extensions: [".ts", ".js", ".json"],
    },
  },
};
