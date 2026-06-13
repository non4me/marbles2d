// Flat ESLint config. The marbles2d determinism story is enforced here as much
// as in code review: the `@marbles-race/core` package is the cert-critical
// deterministic kernel, so its source is held to bans that the rest of the repo
// (player, tooling) is not. See IMPLEMENTATION-PLAN.md §3 "CI gates" and §5.5.

import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Nondeterministic / wall-clock APIs that must NEVER appear in the core kernel:
// they break bitwise reproducibility (the whole game) and a cert lab would
// reject the build on sight. The player and tools legitimately use
// performance.now() for animation timing, so these bans are core-scoped only.
const BANNED_NONDETERMINISM = [
  { object: "Math", property: "random", message: "core must be deterministic — use the seeded PRNG (rng/), never Math.random." },
  { object: "Date", property: "now", message: "core must not read wall-clock time — pass time in as a parameter." },
  { object: "performance", property: "now", message: "core must not read wall-clock time — pass time in as a parameter." },
];

// Transcendental libm functions are NOT cross-engine bitwise-identical (unlike
// +,-,*,/,sqrt). They are allowed in core, but ONLY behind the single math/
// module (math/ops.ts), so a future fixed-point/own-trig swap is localized and
// the cert surface is one file. Everywhere else in core they are banned.
const TRANSCENDENTALS = ["sin", "cos", "tan", "asin", "acos", "atan", "atan2", "exp", "log", "log2", "log10", "pow", "cbrt", "hypot", "expm1", "log1p"];
const BANNED_TRANSCENDENTALS = TRANSCENDENTALS.map((property) => ({
  object: "Math",
  property,
  message: `Math.${property} is not cross-engine bitwise-stable — route it through core/math/ops.ts so the determinism surface stays one file (IMPLEMENTATION-PLAN.md §5.5).`,
}));

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/coverage/**", "**/*.tsbuildinfo", "**/*.cjs", "tools/**/*.mjs"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // ---- core kernel: hard determinism bans (all of core/src) ----
  {
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "no-restricted-properties": ["error", ...BANNED_NONDETERMINISM],
    },
  },

  // ---- core kernel: transcendentals confined to math/ (everywhere but math/) ----
  {
    files: ["packages/core/src/**/*.ts"],
    ignores: ["packages/core/src/math/**/*.ts"],
    rules: {
      "no-restricted-properties": ["error", ...BANNED_NONDETERMINISM, ...BANNED_TRANSCENDENTALS],
    },
  },

  // ---- core hot path (rng/physics/recording): no unordered collections / for-in ----
  // Unordered iteration order is an invisible determinism break; the hot path
  // uses plain arrays with an explicit, documented update order only.
  {
    files: ["packages/core/src/{rng,physics,recording}/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "ForInStatement", message: "for-in iteration order is engine-dependent — iterate arrays with a fixed order (IMPLEMENTATION-PLAN.md §5.1)." },
        { selector: "NewExpression[callee.name='Map']", message: "no Map in the deterministic hot path — use an ordered array/record with a documented order." },
        { selector: "NewExpression[callee.name='Set']", message: "no Set in the deterministic hot path — use an ordered array with a documented order." },
      ],
    },
  },

  // ---- tests & vectors: relax (they may use Math.random to fuzz, Date for labels) ----
  {
    files: ["**/*.test.ts", "packages/test-vectors/**/*.ts"],
    rules: {
      "no-restricted-properties": "off",
      "no-restricted-syntax": "off",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
