#!/usr/bin/env node
// Generate JSON Schema (Draft 2020-12) from the canonical TS types (spec 04
// §"JSON Schema файлы"): the TS interfaces in @marbles-race/core are the single
// source of truth, these schemas are derived artifacts the admin validator and
// the open-source verifier consume. Re-run after changing any content/recording
// type; the generated files are committed so the contract is reviewable in diffs.
//
//   node tools/gen-schemas/gen.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGenerator } from "ts-json-schema-generator";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(root, "packages", "core", "schema");
mkdirSync(outDir, { recursive: true });

// type → output file. These are the wire artifacts (spec 04 §"JSON Schema файлы").
const TARGETS = [
  ["TrackSegment", "segment.schema.json"],
  ["ObstacleDef", "obstacle.schema.json"],
  ["BallDef", "ball.schema.json"],
  ["ContentPool", "content-pool.schema.json"],
  ["Recording", "recording.schema.json"],
];

const baseConfig = {
  path: join(root, "packages", "core", "src", "index.ts"),
  tsconfig: join(root, "packages", "core", "tsconfig.json"),
  // closed schemas (no stray props) for the published artifacts; skip type checking
  // for speed; encode unions as discriminated where possible.
  additionalProperties: false,
  expose: "export",
  jsDoc: "extended",
  skipTypeCheck: true,
  sortProps: true,
};

let failures = 0;
for (const [type, file] of TARGETS) {
  try {
    const schema = createGenerator({ ...baseConfig, type }).createSchema(type);
    schema.$id = `https://schemas.marbles-race.example/${file.replace(".schema.json", "")}/v1.json`;
    writeFileSync(join(outDir, file), JSON.stringify(schema, null, 2) + "\n");
    const defs = schema.definitions ? Object.keys(schema.definitions).length : 0;
    console.log(`✓ ${type} → schema/${file}  (${defs} defs)`);
  } catch (e) {
    failures++;
    console.error(`✗ ${type}: ${e?.message ?? e}`);
  }
}
if (failures) { console.error(`${failures} schema(s) failed to generate.`); process.exit(1); }
console.log(`generated ${TARGETS.length} schemas → packages/core/schema/`);
