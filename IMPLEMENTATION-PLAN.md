# marbles2d — Final Implementation Plan

**Author:** Lead architect · **Audience:** Owner (solo, experienced engineer) → eventual Betsys hand-off · **Status:** Ready to execute once the 3 owner decisions below are confirmed.

This plan merges three architect proposals (vertical-slice, risk-first, delivery/seams) and folds in every critical/high issue from their adversarial reviews. Where the spec contradicts itself, I resolve it explicitly in §5 and note it as an ADR to write — these are **not** owner decisions, they are spec-faithful rulings.

> Spec source of truth: `/Users/vt/marbles2d-spec/` (Atek + Claude, Draft v0.1, 2026-05-24). Plan produced 2026-06-07 via a 3-lens design panel + adversarial review + synthesis.

---

## 1. Executive summary

We are building **marbles2d**: a provably-fair virtual marble-race betting game delivered as three artifacts — a **Backend** (Node 22 + Fastify, the single source of truth that generates, simulates and serves rounds), an embeddable **Player** (PixiJS v8 iframe, pure replay, ≤1.5 MB gz), and a separate-domain **Admin** SPA for content authoring/operations — all sharing one zero-dependency **`@marbles-race/core`** (xoshiro256** RNG, deterministic physics, track generation, obstacles, schemas, recording). A fourth shipped artifact, the **open-source `@marbles-race/verifier`** (npm CLI + static web page), re-runs that exact pinned core to let anyone independently reproduce any round's result.

**Strategy in one paragraph:** The single load-bearing risk is *bitwise-deterministic, lab-certifiable simulation feeding a recording that a pure-replay player renders and an independent verifier reproduces*. So we make the deterministic + provably-fair spine the backbone and prove it on a **browser-openable artifact early** — but, learning from the reviews, we do not freeze the cert-critical contracts (seed pipeline, RNG vectors, recording schema, update order, pendulum units) until they are spec-reconciled and golden-vectored, and we run the determinism gate cross-architecture (arm64 dev vs amd64 cert/prod) from the first physics tick. We sequence so that the **irreversible core lands first** *and* a **reviewable running thing lands by milestone M3**, then broaden outward to real content, backend infra, the provably-fair surfaces, the host contract, RTP calibration, admin, and a cert-readiness package — deferring all heavy infra (k8s, PITR, cross-region) and the external-gated cert/legal verdict to the very end where they belong for a solo dev handing off to Betsys.

---

## 2. Architecture at a glance

**Three product artifacts + one verifier, all over one shared core. The determinism + provably-fair spine is the backbone everything hangs off.**

```
                    ┌────────────────────┐
                    │   ADMIN SPA         │  separate domain, REST-only,
                    │  (Angular-leaning)  │  runs core in a Web Worker
                    └──────────┬──────────┘  for in-browser validation
                               │ REST (+WS)
                               ▼
        ┌──────────────────────────────────────────────┐
        │                 BACKEND (source of truth)      │
        │  seed-commit → trackgen → simulate(core)       │
        │  → record → buffer(Redis) → REST/WS            │
        │  Postgres (content/rounds/audit) · S3 (cold)   │
        └──────────┬──────────────────────┬──────────────┘
            REST   │                       │  same pinned core build
                   ▼                       ▼
        ┌────────────────────┐   ┌────────────────────────┐
        │  HOST (Betsys/STS) │   │  @marbles-race/verifier  │
        │  ┌──────────────┐  │   │  npm CLI + static web    │
        │  │ PLAYER iframe │  │   │  re-derives seed,        │
        │  │ PixiJS, pure  │  │   │  re-runs core, diffs     │
        │  │ replay        │  │   │  result.order            │
        │  └──────────────┘  │   └────────────────────────┘
        │  postMessage v1.0  │
        └────────────────────┘
```

**The spine (backbone):**

```
composite_seed = HMAC_SHA256(server_seed, client_seed + ":" + nonce)
       │  (server_seed committed via sha256 hash BEFORE round; revealed after RACE_FINISHED)
       ▼
xoshiro256**  (4×u64 state, all-zero-guarded, fixed byte-unpack)
       │  single PRNG instance, every nondeterministic draw in fixed order
       ▼
generateTrack → initBalls → fixed 120 Hz × 4-substep loop, update-order by ball.id
       │  (only +,-,*,/,sqrt in cross-engine-portable paths; sin/exp/pow confined to
       │   server-only pinned build — same build the verifier runs)
       ▼
Recording (canonical byte-stable JSON: seed pipeline + versions + frames@30Hz
           + tick-grid events + result.order)
       │
       ├──► Backend stores & serves it
       ├──► Player pure-replays it (no physics in bundle)
       └──► Verifier reproduces it from public data + revealed seed
```

**Invariant that makes the whole thing certifiable:** backend, verifier, and admin's in-browser validator all import the **identical pinned `@marbles-race/core` build** (hash recorded in every Recording). The verifier proves *commit-reveal integrity + reproducibility from the revealed seed* — it does **not** prove core *correctness* (that comes from lab source review + PRNG/crypto known-answer vectors), because a single shared build cannot catch a bug it shares with the server (spec 06 Attack 6). We will describe it precisely that way to the lab.

---

## 3. Monorepo layout & tooling

**pnpm workspaces, TypeScript, strict dependency direction enforced in CI.** Everything may depend on `core`; `core` depends on nothing; `player`/`admin`/`backend`/`verifier` never depend on each other (a `dependency-cruiser` / `eslint-plugin-boundaries` gate fails the build on violation — this is the structural guarantee against the spec's "backend and admin diverge in two sprints" warning, 02:74).

| Package | What | Key constraints |
|---|---|---|
| `packages/core` (`@marbles-race/core`) | rng, physics, trackgen, obstacles, schemas (TS types), recording (canonical serializer + sha256) | **Zero runtime deps.** No `Math.random`/`Date.now`/`performance.now`/`Map`/`Set` in hot path. `SIMULATOR_VERSION` constant. Tree-shakeable: a `replay`-only entry (rng+recording, no physics) for the player; a full entry for backend/admin/verifier. |
| `packages/verifier` (`@marbles-race/verifier`) | open-source npm CLI + importable lib; bulk/auditor mode | Imports the **pinned** core build; **hard-fails** if a Recording's `coreVersion` ≠ the build it runs. Public on npm (spec forbids closed-source verifier). |
| `packages/verifier-web` | static, CDN-hostable verifier page; client-side `sha256(server_seed)==hash` + replay-verify | Same **pure-ESM** core (no WASM — one build hash only). |
| `apps/backend` | Fastify/Node 22; round worker, buffer, REST(+WS), seed lifecycle, audit log | Storage behind an interface (in-memory/local-file first → Postgres/Redis/S3/MinIO at M5). Refuses `physicsOverride != null` and stale/unvalidated content. |
| `apps/player` | PixiJS v8 iframe, pure replay, postMessage v1.0, standalone mode | ≤1.5 MB gz (CI-enforced). Bundle must contain **no** physics/trackgen symbols. |
| `apps/admin` | SPA (Angular-leaning, owner's choice), REST-only | Reuses core via Web Worker + shared PixiJS canvas; embeds the same player. |
| `packages/config` | shared tsconfig/eslint/prettier base | — |
| `packages/test-vectors` | golden vectors: PRNG reference seq, full seed-pipeline KATs, seed→result+recording-sha256 tuples | Consumed by the determinism + crypto CI gates. |
| `tools/` | `marbles-sim` headless CLI, RTP-calibration harness, cert-package builder, content fixtures | — |
| `infra/` | Dockerfiles, docker-compose (local PG/Redis/MinIO), k8s manifests (deferred to M9) | — |

**JSON-Schema-from-TS:** content-model schemas are **generated** from `core` TS types via `ts-json-schema-generator` (Draft 2020-12), committed, with a **schema-drift CI gate** (regenerate must match committed). Backend and admin both validate via Ajv against these generated schemas — one source of truth. (Closes the 04 `[OPEN QUESTION]`.)

**CI gates (the contract), with the milestone each turns on:**

| Gate | From | What it enforces |
|---|---|---|
| Dependency-direction + zero-dep-core | M0 | layering; `core` has no runtime deps |
| Banned-API lint (scoped to `core/**`) | M0 | no `Math.random`/`Date.now`/`performance.now`/`Map`/`Set` in hot path; player's legitimate `performance.now` exempt; also flags `Array.sort` without comparator and `for-in` over objects |
| **Determinism gate — 1000 sims (100 seeds × 10 repeats)** | M2 | byte-identical Recording + `result.order`; **runs on Linux amd64 (cert/prod) AND macOS arm64 (dev), comparing byte-identical ACROSS arch**, not just across repeats. Includes a forced-finish round and a pendulum round. Linux/NOFMA is the canonical source of truth; arm64 divergence fails loudly (the known FMA lesson). |
| PRNG reference vectors | M1 | xoshiro256** matches canonical Blackman/Vigna sequence bit-for-bit, **for every method** (`nextU64`/`nextFloat01`/`nextInt`/`nextRange`), plus the 32-byte→4×u64 unpack + all-zero guard |
| Crypto known-answers | M1 | `sha256(server_seed)==hash`; `composite_seed` HMAC matches hand-computed KAT; tampered-seed fails |
| Recording byte-stability | M2 | canonical serialization (fixed key order + number formatting) re-serializes byte-identically before hashing |
| `SIMULATOR_VERSION` coupling | M2 | bump required if update-order, stateFn registry, or physics constants change (a golden snapshot of `{update-order, stateFn-list, constants}` hashed into the version) |
| Schema-drift | M4 | generated JSON Schema == committed |
| Segment/track validator | M4 | content passes completion/distribution/duration; track outcome is start-position-dependent |
| Ball-id EV-bias probe | M4 | per-ball-id win-rate statistically flat across many seeds (catches ADR-004 violation early, not at RTP gate) |
| Verifier-parity | M6 | ≥1000 backend recordings re-verified by `@marbles-race/verifier`, zero mismatches; verifier hard-fails on core-hash mismatch |
| Audit-chain integrity | M5 | any retro-edited row breaks the hash chain |
| Provably-fair integrity | M6 | `sha256(server_seed)==committed hash` every round; tampered recording caught |
| Bundle size | M3 | player ≤1.5 MB gz; contains no physics symbols |
| Protocol conformance | M7 | mock host drives full v1.0 sequence incl. version-mismatch; **PROGRESS ≤4 Hz**; **negative test that `result.order` is the sole payout truth** (PROGRESS leader ≠ final winner in ≥1 fixture) |
| RTP report (not a merge gate) | M8 | reports empirical per-ball/per-market frequencies + implied multipliers; **static proof no financial/bet input reaches seed or outcome** (this part IS a hard gate); 96%±0.5% is a *calibration target with remediation pointer*, not merge-blocking |
| Reproducible build | M9 | byte-stable core artifact across two clean checkouts; deployed artifact reconstructable from a git tag |

---

## 4. Milestones

Ordered so the **certification-critical/irreversible core** and a **reviewable running artifact** both come early, without freezing contracts before they are reconciled. **M3 produces the first browser-openable thing.**

| M | Goal | Key deliverables | Exit criteria | Depends |
|---|---|---|---|---|
| **M0** Monorepo + guardrails | Stand up the workspace with cert-critical guardrails wired **before** logic. | pnpm workspaces (packages above); strict tsconfig/ESM/Node 22; CI scaffold; dependency-direction + zero-dep + banned-API lint; reproducible-build manifest (locked toolchain/lockfile/build hash); ADR snapshot + CONTRIBUTING note that update-order & seed-derivation are frozen contracts. | `pnpm -r build/test/lint` green; deliberate illegal import (core→fastify) fails CI; core builds with empty runtime deps; byte-stable core hash across two checkouts. | — |
| **M1** PRNG + provably-fair crypto, frozen & vectored | Lock the two pieces a lab reviews line-by-line — **only after the seed-formula contradiction is resolved** (see §5 / owner is NOT blocked, ruling is made). | xoshiro256** (4×u64, all-zero guard, **documented 32-byte→state byte/endianness unpack**); per-method reference vectors; seed pipeline `composite_seed=HMAC_SHA256(server_seed, client_seed+":"+nonce)` with pool-level `client_seed="pool:"+pool_id+":"+day_iso` and `nonce=round_index` (§5); commit→sha256→reveal module; server-seed rotation hook + pre-commit hash chain; crypto KATs in CI. | PRNG bit-matches canonical vectors for every method; HMAC/sha256 reproduce every checked-in KAT; tampered-seed fails hash; `client_seed` derivable from public pool data alone (Attack-4). | M0 |
| **M2** Deterministic engine + golden harness (the spine) | Build the fixed-120Hz/4-substep loop with the exact update order; prove bitwise + **cross-arch** reproducibility. | Vec2 + circle-vs-segment/arc/circle, impulse/friction per spec; `simulateRound` loop with spec update order (forces→integrate→dynamic obstacles→collisions[ball.id, then collider idx, then i<j]→triggers→events), substep dt/4; **frozen physics constants** (g, drag k=0.001, BALL_BALL_RESTITUTION) read from config and stamped into Recording; pendulum `pendulum_sine_v1` with **ms-at-boundary** stateFn + unit-conversion test + angle golden vector; **deterministic forceFinish tie-break** (progress then ball.id); canonical byte-stable Recording serializer + sha256; `SIMULATOR_VERSION` snapshot gate; **1000-sim determinism gate incl. forced-finish + pendulum rounds, run on amd64 AND arm64**. | 1000 sims byte-identical `result.order`+sha256 in CI; same seed → identical recording across two machines, two Node patches, **and across arch (or arm64 divergence fails loudly and triggers the fixed-point decision)**; mutating update order changes result (order is load-bearing & tested); forced-finish round reproduces byte-identically. | M1 |
| **M3** ⭐ Standalone PixiJS replay player — FIRST BROWSER ARTIFACT | Render a Recording in the browser via pure replay; close the loop with an in-browser core cross-check. **This is the first thing the owner opens in a browser.** | `apps/player` PixiJS v8 scene (track from a hand-authored fixture, balls as identical sprites w/ tint/label); `RecordingPlayer` linear interpolation between 30 Hz frames + tick-grid events; `?mode=standalone` loading a local Recording fixture; `pnpm demo` one-command launch; bundle-size gate + no-physics-symbols check; `tools/marbles-sim` headless CLI; in-browser-core-vs-headless-core cross-check (debug-only, tree-shaken from prod). | Owner runs one command, opens localhost, watches a deterministic ~10–20 s marble drop with finish order on screen, smooth 60 FPS on a laptop; `pnpm verify:determinism` exits 0 (headless core reproduces the demo seed); bundle ≤1.5 MB gz and physics-free; RECORDING_CORRUPT renders graceful fallback. | M2 |
| **M4** Content model, schemas-from-TS, validators | Make content first-class & deterministic; generate schemas; add the statistical validators that gate any segment. Author the real MVP content set. | TS types → generated JSON Schema (drift gate); versioned immutable lifecycle (draft/published/deprecated/archived); trackgen (port compatibility, scoring [incl. exp/pow on the pinned build — see §5], weighted pick, **no drama selector**); segment validator (5000 sims: completion ≥0.999, out-dist ±5%, duration ±20%) + integrative track validator (all finish, outcome depends on start position); **ball-id EV-bias probe**; obstacle types wall/bumper/booster/funnel/splitter as static colliders + pendulum; **7 authored segment fixtures, 8 ball defs (incl. PL/HR national, license enum), content-pool fixture**; license enum enforced (`original|licensed:<id>|public_domain|cc0`) with publish-blocked-without-contract for `licensed:*`. | Backend/loader refuses schema-invalid, stale, or `physicsOverride!=null` content; all 7 segments pass the validator at default thresholds; generated multi-segment tracks complete within MAX_RACE_DURATION with outcome variance; standalone player renders a full generated 7-segment, 8-ball track; determinism gate still byte-identical with arcs+obstacles+pendulum; ball-id win-rate flat. | M2 (parallel to M3) |
| **M5** Backend source-of-truth + immutable audit log | Wrap the proven core in the real service: persistence, buffer, REST/WS, **and the append-only audit log present the moment seeds are first committed**. | Fastify; storage interface → Postgres (content/rounds/audit) + Redis (buffer) + S3 (cold, 5-yr retention) + MinIO for local; round worker `seed_commit → pick pool → generate → simulate → store`; buffer ≥5 ready rounds/pool; **field-level encryption of unrevealed server_seed**; **append-only hash-chained audit log in a separate store with the full spec-09 event taxonomy** (content/pool lifecycle, config/multiplier changes, seed commit/reveal, security auth/role/token, system failed-validations/alerts) + **periodic Merkle-root anchoring to an external timestamp service** + read-only auditor replica; **nonce assigned at reservation/commit (not at buffer generation) so discarded buffered rounds leave no unexplained nonce gap**, with discards logged + public reason; REST `GET /v1/pools/{id}/current-round`, `/rounds/{id}/recording`, `/rounds/{id}/verify`; token validation + CORS whitelist + CSP; Docker/compose. | Standalone player fetches a real backend recording over REST and replays it; backend recording byte-identical to direct-core run for same seed/pool-version; buffer auto-refills; simulator outage survived by buffer + alert; tampered audit row breaks chain in a test; commit-before-round invariant holds. | M3, M4 |
| **M6** Provably-fair surfaces + open-source verifier | Ship the verifier (npm + web) running the **same pinned core**, plus reveal lifecycle & rotation chain wired to the round lifecycle. | seed reveal at `RACE_FINISHED+ε`; rotation finalize + next-hash published **atomically** with current reveal; `@marbles-race/verifier` CLI (`--round-id --server-seed --client-seed --nonce --expected-result --content-pool-version`) re-derives seed, re-runs pinned core, diffs `result.order`+hash; bulk/auditor mode; static web verifier; `GET /v1/rounds/{id}/verify` returns full payload; **Recording carries `coreVersion` + `contentPoolVersion` + per-segment/ball/obstacle `refVersion` manifest** (added in M2 schema, asserted here). | Verifier (CLI+web) reproduces `result.order` for >1000 recorded rounds with zero mismatches; verifier **hard-fails** on core-hash mismatch; reveal-timing + atomic-rotation invariants tested; tampered recording caught; >100 independent verifications demonstrated. | M5 |
| **M7** Player↔Host contract v1.0 + embedded mode | Turn the standalone player into the embeddable iframe product. | postMessage v1.0 (all Host→Player + Player→Host messages, `protocolVersion` on every msg, PROTOCOL_VERSION_MISMATCH/WEBGL_INIT_FAILED/UNAUTHORIZED handling); phase rendering (betting preview + countdown, replay, winner highlight/podium, overlapping results→betting); theming (light/dark+brand+logo), PL/HR/EN i18n (incl. PL "zakład" terminology), reduced-motion + mute; effects (collision particles, booster flash, finish highlight) **built within RG constraints — no near-miss, no fake countdowns, no manipulative urgency**; reference host harness + retained standalone mode; mid-round reconnect via REST current-round. | Mock host drives a full multi-round loop via the documented protocol; iframe runs sandboxed; reconnect-via-REST recovers phase; bundle still ≤1.5 MB gz; conformance gate (PROGRESS ≤4 Hz, result-only payout) passes; host receives only `result.order` as financial truth. | M6 |
| **M8** RTP calibration + betting surfaces (its own track) | Expose markets; calibrate RTP via multipliers + **content rebalancing**, never seeds. | betting options in BETTING_PHASE/current-round (winner/top3/exactOrder, single multiplier per market); RTP harness (millions of dry-run rounds → empirical per-ball/market frequencies → single per-market multipliers → deviation report); **content-rebalance loop** (flag biased segments/start positions; fix content, accept that 7 fixtures may need revision + a determinism re-run; convergence risk noted); fairness invariants in code+tests (identical multipliers per ball type; ADR-004 EV-symmetry); **static proof no seed-selection path depends on financial/bet data**; validator parallelization infra (the 5000-sim × N-segment compute cost). | Empirical RTP within ±0.5% of 96% on a balanced set (or imbalance quantified + remediation pointer — calibration target, not merge gate); per-ball win-rate uniform within tolerance; ADR-004 invariant test passes; static check confirms no financial→seed path; calibration run reproducible as a cert artifact. | M6 (starts producing stats as soon as M4 content + M6 sim exist) |
| **M9** Admin SPA + cert-readiness + Betsys hand-off | Build the operator/designer SPA; assemble the cert-readiness package; right-sized to what a solo dev can actually produce. | Admin SPA (Angular-leaning): segments/balls editors w/ in-browser validator (core in Web Worker, shared Ajv schemas, matching CI), obstacles read-only catalog, content-pool editor/activator (reuses M8 calibration + 1000-round validation), replay (search + embedded player + "Verify Now" = M6 verifier), audit-log viewer w/ hash-chain export, dashboard, role model (designer/operator/compliance/admin/auditor), **license-compliance workflow** (compliance-review gate, 30-day expiry alerts, auto-deprecate on expiry); GDPR right-to-be-forgotten token re-hash that **does not break recording/verifier reproducibility** (tested); **cert-READINESS package** (spec docs, source, reproducible-build instructions, determinism+RTP suites, 10 000 sample recordings, provably-fair writeup, verifier links, RG/no-near-miss self-audit, integrator docs + standalone smoke recipe); production infra (Dockerized; k8s manifests, Postgres PITR, S3 cross-region, monitoring/RTP-deviation alerts). | A designer authors→validates→publishes a segment, adds to pool, activates, sees it in generated rounds end-to-end; admin in-browser validation matches CI; "Verify Now" agrees with npm verifier; published artifacts immutable; audit log append-only + exportable; cert package builds reproducibly and an external party re-verifies the 10 000 samples to 100%; Betsys can embed via integrator docs + standalone mode without bespoke help. **External-gated items (iTech/GLI submission verdict, PL/HR legal opinions per ADR-006, lab negotiations, pen-test) are explicitly hand-off/third-party dependencies, NOT solo-dev deliverables.** | M7, M8 |

**Effort note (solo dev):** M2, M4, M9 are the large ones; M9 is split into solo-doable cert *readiness* vs external-gated *certification*. RTP calibration (M8) is its own iterative, content-coupled track, deliberately not bundled into the cert package.

---

## 5. The deterministic + provably-fair core in detail (the crown jewel)

This section is precise because it is what the lab reviews and what, if frozen wrong, is irreversibly wrong. **Three spec contradictions are resolved here as spec-faithful rulings** (each becomes an ADR); none are owner decisions.

### 5.1 xoshiro256** PRNG
- State: `BigUint64Array(4)`. Seed is the 32-byte `composite_seed`. **Byte-unpack convention is pinned and documented** (little-endian, 4 consecutive u64s) — this conversion is itself parity-critical and is a cert artifact.
- **All-zero state is rejected** (xoshiro is undefined at all-zero); if `composite_seed` unpacks to all-zero (cryptographically impossible but must be defined), re-derive via a documented fallback.
- **Published reference vectors for every method**, not just `nextU64`: `nextFloat01` (float scaling), `nextInt`/`nextRange` (rejection sampling — the usual cross-impl drift site). Vectors checked against the canonical Blackman/Vigna C output.
- **Single PRNG instance**, all nondeterministic draws in a fixed, documented order: trackgen draws first, then ball start positions/velocities, then any RNG-derived obstacle initial phase. **The draw-order is part of the core contract** (pin it in M2 so a forced-finish/pendulum fixture doesn't re-shuffle vectors later).

### 5.2 Seed pipeline — RULING on the spec's self-contradiction
Spec 06 chose **Variant A** (round-level) and then its "Адаптация" block re-expresses it as **pool-level**, while the 04 recording example (`clientSeed: "user_token_hash:42"`) and 03 `/verify` show a **per-player** flavor. The Attack-4 defense (06:221-228) only works if `client_seed` is publicly re-derivable, which the per-player flavor breaks. **Canonical (write ADR-007):**

```
server_seed   : 32 bytes, CSPRNG (Node crypto.randomBytes). Encrypted at rest until reveal.
client_seed   : "pool:" + pool_id + ":" + day_iso_date     (publicly re-derivable; daily rotation)
nonce         : round_index within the pool (assigned at reservation/commit, not buffer-gen)
composite_seed: HMAC_SHA256(key = server_seed, message = client_seed + ":" + nonce)
```

The misleading 04/03 examples are overridden; the Recording and `/verify` stamp this exact `client_seed` string and `nonce`. A test asserts `client_seed` is derivable from public pool data alone. (Drama/seed-selection: **zero seed-selection code paths in MVP**, so the verifier only needs sim reproduction, not selector replay — keeps the cert story "each nonce maps 1:1 to a published round," with discarded buffered rounds logged so there are no unexplained nonce holes.)

### 5.3 Commit-reveal + rotation + hash chain
- `server_seed_hash = sha256(server_seed)` published **before** the round (in BETTING_PHASE + current-round + the audit log).
- Reveal `server_seed` at `RACE_FINISHED + ε` (sub-second), on the same message as `result.order`.
- Rotation every **N rounds or 24 h** (configurable; the exact parameter is a spec open question, defaulted to 1000/24h). At rotation: finalize current seed, enable reveal for all its rounds, generate next, **publish `sha256(server_seed[i+1])` atomically with the reveal of `server_seed[i]`** (pre-commit chain) — atomicity is an exit-criterion test.
- Every commit/reveal is an append-only, hash-chained audit-log event with Merkle-root anchoring (§4 M5).

### 5.4 What the seed affects (and what it does not)
Seed (via the single PRNG) determines: track assembly (segment choice/orientation/obstacle pick), ball start positions & velocities, and RNG-derived dynamic-obstacle initial phase **if** params allow. **Decide phase provenance explicitly in M2:** if pendulum `phase` is fixed segment data, forbid RNG phase and document it as non-seed-affecting; if RNG-derived, draw it from the same PRNG in fixed order and stamp the resolved per-obstacle initial state into `Recording.track`. NOT seed-affecting: gravity (constant), collider restitution/friction (segment attrs), geometry, obstacle logic after start (deterministic by time). The verifier must reproduce obstacle initial state, not only `result.order`.

### 5.5 Determinism contract
- Fixed **120 Hz**, **4 substeps** (dt/4). Update order exactly per 05:229-243 (by `ball.id`, then collider index, then `i<j` pairs). Changing the order or the stateFn registry is a `SIMULATOR_VERSION`-breaking change (CI-coupled).
- **Portable-op discipline, stated honestly:** `+,-,*,/,sqrt` are cross-engine bitwise-safe; `sin`/`cos` (pendulum) **and `exp`/`pow` (trackgen scoring, 07:107/115)** are NOT — they are the same non-portable libm class. We do **not** claim any milestone is "portable-ops-only." Instead: **one version-pinned `@marbles-race/core` build is the single source for server + verifier** (spec-accepted, ADR-002/005), its hash stamped in every Recording and checked by the verifier; Linux amd64/NOFMA is the canonical determinism baseline; the **cross-arch determinism gate** (amd64 vs arm64) surfaces any FMA/libm divergence loudly. If cross-arch byte-identity ever fails, that — not a future guess — is the trigger to move physics to fixed-point/own-trig; until it is demonstrated, deferral stays safe (ADR-005 future-revisit). All transcendental calls are isolated behind one `core` math module so a future fixed-point swap is localized.
- **`MAX_RACE_DURATION` forceFinish** has a **defined deterministic tie-break** (sort by a progress-along-track metric, ties broken by `ball.id`, using only portable ops); a forced-finish round is in the 1000-sim gate.

### 5.6 Recording — extended beyond the spec's incomplete schema (write ADR)
The 04 schema lacks the version-pinning the verifier needs (06 Attack 5 / `--content-pool-version`). We **extend** it (canonical, byte-stable serialization — fixed key order + explicit number formatting before hashing):
- `coreVersion` (semver/build-hash of `@marbles-race/core`, injected at build),
- `contentPoolVersion` + a complete artifact-version manifest (per-segment/ball/obstacle `refVersion`),
- effective physics constants (g, drag k, BALL_BALL_RESTITUTION, substep count, tickHz),
- the canonical `client_seed` string + `nonce`,
- resolved obstacle initial state,
- frames@30Hz + tick-grid events + `result.order` + `finishTimesMs`.

The M3 cross-check asserts headless and in-browser core agree on these fields; the verifier loads constants/versions **from the Recording**, never from defaults.

### 5.7 Golden / determinism harness
`packages/test-vectors` holds: PRNG per-method reference sequences; seed-pipeline KATs; and a frozen set of `seed → result.order + recording-sha256` tuples. The CI determinism gate replays them on amd64 and arm64. Vectors are **not frozen until M2** (so generator draws are included) — anything frozen earlier is marked provisional and re-frozen once trackgen + pendulum exist. This avoids the "freeze the irreversible thing wrong" failure mode.

---

## 6. Content & track-gen + validators

**Model (single source of truth = generated JSON Schema):** Segment (ports in/out with width/velocityEnvelope/direction/weight, staticColliders [segment/arc/circle/polyline], visualLayers, obstacles by `ref`+`refVersion`, tags chaos/difficulty/durationEstimate/themes, embedded validation block) · Obstacle definition (type, physics, `parametersSchema`, `stateFn` enum, visual/audio) · Ball (layer composition, `physicsOverride: null` in prod, `license` enum) · Content-pool (segment/ball lists, trackGenerationConfig, ballCount, physics constants, regulatoryClassification). Versioned, immutable-after-publish; old versions retained forever for replay/verify.

**Track generation (no drama selector in MVP):** start segment → expand to `targetDurationMs±variance` via port-compatibility (width/velocity-envelope/direction-dot) → score candidates (recency damping via `pow`, chaos balance via `exp`, theme diversity, ±20% RNG multiplier) → `pickWeighted` from the single PRNG → finish segment with `out_finish` port. **Every outport must be connected or marked finish** (07:334). The `exp`/`pow` are fine on the pinned build (§5.5).

**Validators (reusable headless in CI, in admin via Web Worker, identical results):**
- *Segment validator* (default 5000 sims, deterministically seeded so reports are themselves reproducible): completion ≥99.9%, out-distribution within ±5% of `weight`, duration P50 within ±20% of estimate.
- *Integrative track validator* (at round-generation): all balls finish < MAX_RACE_DURATION; **outcome must depend on start position** (anti-fix: if one ball always wins over 1000 runs, fail).
- *Ball-id EV-bias probe* (M4, not M8): per-ball-id win-rate statistically flat — catches the start-assignment/collision-order ↔ ball.id coupling that would silently violate ADR-004, while it's cheap to fix.

**RTP-by-multipliers + content balancing (M8):** RTP=96% achieved **only** via single-per-market payout multipliers + content rebalancing — never seed manipulation. Empirical win probabilities from millions of dry-run sims; if a segment/start-position biases probabilities, **fix the content** (identical multipliers per ball type, ADR-004). Authoring 7 fixtures that are start-position-dependent, non-degenerate, and lead-changing (using wall/bumper/booster/funnel/splitter-as-static-collider + pendulum) is **real iterative physics work** — budgeted as such, with the explicit convergence risk that 7 segments may be too few to hit 96%±0.5% by content balancing alone (the M8 rebalance loop owns this).

---

## 7. Player & Admin

**Player (PixiJS v8, pure replay, ADR-005):** No client simulation in the shipped/embedded bundle — it imports only the `replay` core entry (rng + recording), **no physics/trackgen symbols** (CI-asserted, keeps the 1.5 MB gz budget honest). Linear interpolation between 30 Hz snapshots + tick-grid event playback (collision particles, booster flash, finish highlight). **postMessage protocol v1.0** is the stable integrator seam: every message carries `protocolVersion`; full Host→Player (INIT/BET_LOCK/RESIZE/MUTE/SET_LOCALE/DESTROY) and Player→Host (READY/INITIALIZED/BETTING_PHASE/RACE_STARTED/PROGRESS/RACE_FINISHED/ceremony/TELEMETRY/ERROR) sets; error codes incl. PROTOCOL_VERSION_MISMATCH/WEBGL_INIT_FAILED/UNAUTHORIZED/RECORDING_CORRUPT. **Standalone mode** (`?mode=standalone`) shares the same protocol implementation (self-driven mock host) so the integrator seam is exercised continuously, not bolted on. A debug-only in-browser core path (tree-shaken from prod) gives the M3 cross-check. **PROGRESS is explicitly non-authoritative** (≤4 Hz; host must use `result.order` only) — enforced by the conformance gate. **RG-by-construction:** no near-miss, no fake countdowns, no manipulative urgency, reduced-motion supported.

**Admin (9 modules; MVP vs later):** Separate domain, REST-only, runs the **same core in a Web Worker** for in-browser validation and embeds the **same player** for replay — so admin can never drift from backend behavior. **MVP (M9):** Dashboard (operational + business + content-health + alerts); Segments catalog + editor (PixiJS canvas + inline validator + publish-after-validation gate); Balls catalog + layer composer + **license workflow** (enum, contract-required for `licensed:*`, compliance-review, expiry alerts, auto-deprecate); Obstacles **read-only** catalog (adding a type needs code); Content-pools editor + activator (RTP calculator + 1000-round validation); Replay (search + detail + embedded player + events timeline + "Verify Now"); Audit-log viewer (hash-chain export); User/role management. **Later (Phase 2):** visual editor for static obstacles, real-time multi-user editing, advanced analytics, automated content-QA pipeline. Framework is the owner's choice (Angular reasonable per background); the load-bearing constraint is shared-core reuse, not the framework — keep canvas/validator/replay logic framework-agnostic so Betsys can rewrite the shell later.

---

## 8. Testing, CI, and what a cert lab will want

The CI gate table in §3 is the spine. For the lab specifically (iTech Labs / GLI), the M9 cert-**readiness** package contains:
- **PRNG quality** evidence: NIST SP 800-22 / TestU01 references + our per-method reference vectors.
- **Determinism**: the 1000-sim suite + cross-arch results + the documented update-order/draw-order/byte-unpack contracts.
- **Source review bundle**: zero-dep `core`, backend, player, verifier sources + the reproducible-build instructions (deployed artifact reconstructable from a git tag).
- **RTP correctness**: the reproducible calibration run + empirical-vs-theoretical report + the static proof that no financial input reaches seed/outcome (ADR-004).
- **Provably-fair scheme writeup** (this plan's §5 + ADR-007) + the public verifier links + 10 000 sample recordings the lab can independently re-verify to 100%.
- **Audit-trail integrity**: hash-chain + Merkle anchoring demonstration + tamper-evidence test.
- **RG self-audit**: no near-miss / no manipulative-urgency review.

Externally-gated and explicitly **not** solo-dev deliverables: the lab's pass/fail verdict (4–12 wk turnaround), PL `zakłady wzajemne` + HR casino legal opinions (ADR-006 is *Proposed* pending Betsys/STS legal), lab selection/negotiation, pen-test. These are named third-party dependencies handed to Betsys.

---

## 9. Risk register (merged & deduped)

| # | Risk | Sev | Mitigation |
|---|---|---|---|
| R1 | Cross-platform float divergence (arm64 FMA vs amd64 NOFMA; sin/exp/pow last-bit) silently breaks server↔verifier or dev↔CI parity → voids cert. | Critical | **Cross-arch** determinism gate from M2 (byte-identical across arch, not just repeats); one pinned core for server+verifier with hash in every Recording; Linux/NOFMA canonical; all transcendentals behind one math module; arm64 divergence fails loudly and is the explicit trigger for fixed-point. |
| R2 | Freezing the **wrong** irreversible contract first — seed formula, RNG byte-unpack, recording schema, update/draw order, pendulum units — propagating into all golden vectors, verifier, `/verify`, cert. | Critical | Resolve the 06 seed contradiction (§5.2, ADR-007) and pendulum ms-units bug **before** M1/M2 freeze; pin byte-unpack + per-method vectors + draw order in M2; extend Recording with `coreVersion`/`contentPoolVersion`/constants in M2; do not freeze golden vectors until generator+pendulum exist (M2). |
| R3 | Determinism retrofitted, not designed-in (a nondeterministic API or unordered collision pair sneaks into a hot path, found at cert time). | Critical | Banned-API lint + determinism gate ON before/at the introducing commit; exact update order over arrays only; determinism suite is a required merge gate. |
| R4 | Verifier↔server drift (core/content version or selector mismatch) → verifier "passes" without re-running the server's computation, or hard-fails honest rounds. | High | Zero-dep single core; pin core + content versions in every Recording; verifier **hard-fails** (never silently passes) on hash mismatch; parity gate (≥1000 recordings) from M6; **zero seed-selection in MVP**; describe verifier as proving *reproducibility*, not correctness (06 Attack 6). |
| R5 | RTP integrity / compliance: per-ball EV asymmetry (ADR-004) or a financial→seed path → uncertifiable. | High | All balls identical (`physicsOverride` must be null; refuse otherwise); single multiplier per market; RTP via multipliers + content balancing only; **ball-id EV-bias probe at M4**; static + test proof no bet/financial input reaches seed/outcome; calibration reproducible as a cert artifact. |
| R6 | Audit-log / seed-lifecycle weakness (mutable history, reveal-before-result, missing external anchoring) → looks like operator manipulation. | High | Append-only hash-chained log in a **separate store from M5** (the moment seeds are first committed), with Merkle-root anchoring + read-only auditor replica; encrypt unrevealed `server_seed` at rest; commit-before-round + reveal-at-`RACE_FINISHED+ε` + atomic-rotation invariants tested. |
| R7 | Scope creep / sequencing inversion — broad admin/backend/betting built before the risky core + reviewable artifact → large unreviewable codebase, late determinism discovery. | High | Hard-sequence: no Fastify/DB/Angular/betting until a deterministic round replays in a browser (M3) and the cross-check passes; checked-in fixtures for content through M8; XL admin at M9; the standalone demo is the steering wheel. |
| R8 | M9 over-bundled for a solo dev (cert submission + legal + k8s/PITR + pen-test + GDPR + license workflow at once); several items exogenous (lab/legal turnaround) and uncompletable solo. | High | Split M9 into solo-doable cert *readiness* vs external-gated *certification*; mark lab verdict, ADR-006 legal opinions, k8s/PITR/cross-region, pen-test as third-party hand-off dependencies, not critical-path deliverables. |
| R9 | Player↔Host protocol churns after integrators embed → breaking changes erode the stable-seam promise. | Med | Freeze v1.0 with `protocolVersion` on every message + PROTOCOL_VERSION_MISMATCH; conformance gate (incl. PROGRESS-not-authoritative, ≤4 Hz); additive-only minors + 6-month back-compat for majors. |
| R10 | Content authoring under-budgeted — 7 fixtures that pass completion + start-position-dependence + drama, and converge to 96%±0.5%, is real iterative physics work, not free once the engine works. | Med | Treat authoring/validation tuning as its own effort line with a tight CLI author→validate loop; M8 content-rebalance loop owns RTP convergence; state the 7-segments-may-be-too-few risk. |
| R11 | PL `zakłady wzajemne` classification rejected by regulator (ADR-006 *Proposed*). | Med (Critical if it lands) | Legal opinion before launch; provably-fair as the core "result pre-fixed" differentiator; `regulatoryClassification` pool metadata; HR-only fallback (product works as casino game there). |
| R12 | GDPR right-to-be-forgotten token re-hash breaks recording/verifier reproducibility. | Med | Anonymize linkage only (re-hash `player_token`), never mutate round data; test that verifier still reproduces post-anonymization; rounds retained as compliance data. |
| R13 | Recording size/perf regression (JSON full snapshots). | Low | JSON now (spec's choice, ~20–40 KB gz, debuggable for the lab) behind a `format`/`version` field; switch to delta/quantized/binary is a localized, versioned migration only if metrics demand. |
| R14 | **Mid-race-join replay desync** — an embeddable player anchored to a local clock replays from t=0 on a mid-stream join and snaps to finish (project 1's verified pattern: it anchors to server `racingStartedAt`/`raceElapsedS`; the spec's reference `RecordingPlayer` anchors to local `performance.now()`, 05:296/301). | High | Anchor playback to server race-elapsed (`RACE_STARTED.startedAt` / `PROGRESS.elapsedMs`), continuously resync; M7 exit-criterion: reconnect seeks to the correct offset, not t=0. (see §11) |
| R15 | **Long-running iframe GPU/heap leak** — per-round renderer/texture recreation freezes kiosks (project 1's WebGL hard-freeze; I wrote the "renderer built once" fix there). | High | Build the `PIXI.Application`/renderer/shared textures **once**; per round only swap + dispose contents; hoist per-frame allocations out of the ticker; 200+-round heap-soak exit-criterion (M3/M7). (see §11) |
| R16 | **Runaway leader & end-of-race crawl** — the spec's only drag is linear `F_drag=−k·v`, `k=0.001` (05:152), which does NOT cap terminal velocity → a lucky leader runs away and marbles crawl at the shallow finish (project 1's two top gameplay complaints). | High | Default-OFF per-track terminal-velocity drag cap + slope-proportional min-roll-speed floor (top up **along-tangent only**); a drama/competitiveness validator (bounded breakaway, min lead-changes, winner-spread) as a release gate; re-sweep the duration band together (M2/§6/R10). (see §11) |
| R17 | **Thin/combinatorial market mispricing** — `exactOrder` over 8 balls has base rate ~1/40320; in any finite calibration many permutations have empirical frequency 0, which a single per-market multiplier can't price; clamping the output hides the broken estimator (project 1's owner rejected the clamp-only fix). | High | Beta-Binomial **shrinkage** toward the combinatorial base rate (project 1's `odds.SmoothPriors` + per-market `BaseRate`) + a sane max-multiplier cap; fix the estimator, not just the cap (M8/§6). (see §11) |
| R18 | **Monte-Carlo CPU burst starves the shared host** — project 1's uncapped odds-worker fan-out pegged every core and tripped a production load alert on the shared box, starving co-tenants (capped via `MARBLE_ODDS_WORKERS`). | High | Bounded `worker_threads` pool with an env-tunable core reservation for co-tenants; draw all RNG inputs serially up front + fan out pure compute + merge via order-independent integer accumulation, so worker count never changes results (no re-cert); keep per-round pricing off the betting critical path (M4/M8). (see §11) |

---

## 10. What I will build FIRST (once decisions confirmed) — and what I will NOT build yet

A prior project was over-built then scrapped. To avoid repeating that, the first deliverable is deliberately the **thinnest reviewable spine**, and a clear NOT-yet list keeps me from building ahead of owner sign-off.

**I will build FIRST (M0 → M3, in order), producing a browser-openable artifact and the locked core contracts:**
1. **M0** monorepo + all guardrail CI gates (dependency-direction, zero-dep core, banned-API lint, reproducible-build manifest) — guardrails before logic.
2. **M1** xoshiro256** + the seed pipeline crypto, **with the §5.2 seed-formula ruling and per-method vectors** — the pieces a lab reads line-by-line.
3. **M2** the deterministic engine + canonical Recording (with `coreVersion`/constants) + the **cross-arch 1000-sim determinism gate**, pendulum ms-units fixed, forceFinish tie-break defined — the irreversible spine, vectored.
4. **M3** the standalone PixiJS replay player + `pnpm demo` + headless cross-check — **the first thing you open in a browser**, the steering wheel for everything after.

**I will explicitly NOT build yet (deferred until the spine is proven / owner signs off):**
- No Fastify, Postgres, Redis, S3, MinIO, Docker until M5 (storage stays an in-memory/local-file interface through M3–M4).
- No Admin SPA, no framework choice committed, until M9 — content is checked-in fixtures + CLI validators through M8.
- No betting markets / RTP calibration until M8; **no drama/seed selector at all in MVP** (zero seed-selection code paths — keeps the cert story 1:1 nonce→round).
- No k8s / PITR / cross-region / pen-test / cert submission until M9, and the cert/legal *verdict* is never on my critical path (hand-off to Betsys).
- No client-side simulation in the shipped player (ADR-005); the in-browser core is debug-only and tree-shaken from prod.
- No binary/delta recording, no winner dance, no WebGPU, no social features (all Phase 2 per roadmap).
- No premature fixed-point/own-trig — only if the cross-arch gate actually shows divergence.

I will not proceed past M0 scaffolding until the three decisions below are confirmed, because they change what M3–M5/M9 concretely produce.

---

## 11. Lessons carried from project 1

Project 1 (Go server-sim + three.js/wasm verifier) paid for a set of scars in production. The plan already internalizes the biggest one (cross-arch FMA divergence) and the version/seed/reveal/audit discipline. The amendments below fold in the transferable lessons it does **not** yet cover. **None are owner decisions** — they are engineering additions to existing milestones/risks, and every load-bearing claim below was verified against project-1 source before inclusion.

**Already banked from project 1 (credit where due):** the cross-arch determinism gate (R1/M2) is project 1's single most expensive lesson, correctly adapted to a no-`NOFMA`-flag JS world via one pinned core for server+verifier; the `+,-,*,/,sqrt`-only portable op-set with transcendentals confined to the pinned build (§5.5); RNG draw-order as a frozen contract with hot-path `Map`/`Set`/`for-in` banned (§5.1); per-method PRNG vectors incl. rejection sampling (M1); `SIMULATOR_VERSION`/`coreVersion` versioning firewall so any outcome change forks a version and old rounds verify forever (§3 gates, §5.6); commit-binds-only-server-seed anti-grinding (§5.2); lifecycle-gated reveal with engine early-access (§5.3); canonical-platform goldens via one blessed path (M2/§5.7); canonical-serialization audit hash-chain (M5); zero seed-selection in MVP; deterministic `forceFinish` tie-break in the gate (M2).

**Amendments:**

- **M7 (and §7 Player) — server-authoritative replay clock (critical).** The embeddable player is the norm for mid-stream joiners. Project 1 anchors playback to the server's race-elapsed time (`racingStartedAt` / `raceElapsedS`) precisely so a mid-race join doesn't replay from the top; the spec's reference `RecordingPlayer` instead anchors to local `performance.now()` at `start()` (spec 05:296/301), which a mid-stream joiner must **not** copy (it would replay the whole timeline from t=0 and snap to the finish). M7 must anchor playback to a server clock: on every `RACE_STARTED`/`PROGRESS`/`current-round` message compute `playbackStart = clientNow − serverElapsedMs` (`RACE_STARTED.startedAt` and `PROGRESS.elapsedMs` already exist, 03:251) and continuously re-derive it to correct drift. **New M7 exit-criterion:** a player that loads or reconnects mid-race seeks to the correct offset, not t=0.

- **M3/M7 — build the renderer once, rebuild only round contents (high).** Project 1 hard-froze long-running terminals via per-round renderer/texture recreation (GPU contexts piled toward the browser cap; the fix was to own the renderer in a lifetime scope built once and dispose per-round contents). The marbles2d player is an iframe hosts leave running for hours across many rounds, so: create the `PIXI.Application`/renderer/shared textures **once** on mount; per round only swap stage contents and dispose the prior round's display objects, textures, and filters; hoist per-frame allocations out of the Pixi ticker. **New exit-criterion:** a many-round (200+) heap-snapshot soak test shows zero monotonic GPU/heap growth (a single-race demo will not surface it).

- **M2 + §6 — anti-runaway-leader and min-roll-speed as core physics; "drama" as a measurable gate (high).** The spec's only drag is `F_drag = −k·v`, `k=0.001` (05:152), which does **not** cap terminal velocity and **will** reproduce project 1's two recurring complaints: a lucky leader runs away mid-track, and marbles crawl at the shallow finish. Project 1's fixes are core gameplay-physics (`internal/sim/course_procedural_v6.go`: `CatchupGain` + a `MinRollSpeed` floor applied **along-tangent only, no lateral/normal**, optional post-podium catch-up), and it made drama a test gate (`course_procedural_test.go` fails when "the procedural course is too much of a drag race"). Add to M2, as default-OFF per-track config knobs (so legacy goldens stay byte-identical when zero): a terminal-velocity drag cap and a slope-proportional min-roll-speed floor (top up the along-tangent component only). Add a **drama/competitiveness validator** to §6 (bounded leader-breakaway, minimum lead-change count, winner-spread across many seeds) as a release gate for any new/changed segment. **R10 gains:** pacing knobs shift the duration band and must be re-swept together with the duration validator.

- **M2 + §6 — containment / escape audit and complete-permutation guarantee (high).** Project 1 had marbles tunnel through thin walls and trap in funnels (a V-pocket fired on a large fraction of seeds; a production screenshot showed a ball fallen *through* the track). 2D is easier but the class survives: (1) state explicitly that `forceFinish` always emits a **complete deterministic** finish permutation (progress, then `ball.id`) covering never-finished balls, so a wedged marble can't yield an unsettleable result; (2) call out swept/continuous collision for fast balls in M2 (4 substeps alone is not a tunneling guarantee at terminal speed against a thin segment); (3) add a deterministic per-round containment/escape sanity audit (every ball on-track each frame? everyone finished?) wired to the persisted seed, so a "my marble clipped the rail / got stuck" report is replayable offline. The completion ≥99.9% segment validator partially covers this but not the trap-coordinate diagnosis.

- **M8 + §6 — shrinkage + cap for thin/combinatorial markets (high).** Calibration from "millions of dry-run rounds" cures the zero-frequency problem for `winner`/`top3` — that half is covered. But `exactOrder` over 8 balls has base rate ~1/40320: in any finite run many permutations have empirical frequency exactly 0, and a single per-market `payoutMultiplier` cannot price a 0-frequency outcome. Project 1 solved this with Beta-Binomial shrinkage toward each market's structural base rate (`internal/odds/odds.go` `SmoothPriors` + `markets.BaseRate`) plus a `MaxOdds` cap sized to the bet-chip UI. Add the same for thin markets. **Record the meta-lesson (R5/M8):** when a published multiplier looks wrong, fix the **estimator** (shrinkage) — clamping the output hides a broken estimator (project 1's owner rejected the clamp-only fix on sight).

- **M8 + §6 — CPU cap + order-independent merge for Monte-Carlo work (high).** Project 1's uncapped MC fan-out pegged every core and **tripped a production load alert on the shared host**, starving co-tenants (it was then capped via `MARBLE_ODDS_WORKERS`). M8 names the parallelization compute cost but specifies no co-tenant budget or reproducibility discipline. Add: a bounded `worker_threads` pool with an env-tunable cap that reserves cores for co-tenants (the dev/prod box is shared; an uncapped Node burst starves the event loop and neighbors); a determinism rule that parallel sims **draw all RNG inputs serially up front, fan out pure compute, and merge via order-independent integer accumulation** so worker count never changes results (and you can scale workers without re-running the cert/determinism gate); and keep any per-round pricing off the betting critical path. Applies to the M4/M8 5000-sim validators and the millions-of-rounds RTP harness too.

- **tools/ (extend `marbles-sim`) — operator replay backstop (medium).** The M6 `@marbles-race/verifier` is player-facing (commit-reveal + reproduction); add the operator-facing backstop project 1 only built after its first "I saw a ball tunnel" complaint: a one-command tool that loads a persisted round record and asserts recomputed `result.order` + recording-sha256 == stored, exiting non-zero on mismatch — so an operator answers "round X looked wrong" offline and CI catches determinism regressions on **real recorded rounds**, not just golden seeds. The Recording already stamps `coreVersion` (covers deploy-vs-fairness attribution); the tool must run the same pinned core build and assert the `coreVersion` match.

- **M4 / §6 — per-lane structural-edge check + spawn-clipping guard (medium).** The ball-id EV-bias probe (flat per-ball-id win-rate) would statistically catch a t=0 spawn-geometry lateral bias — strong coverage. Add the specific guards project 1 learned (its `vSpawnSpread` had to be widened 7.0→12.0 because marbles overlapped at spawn, sp6/sp8 plans): probe per-**start-slot/lane** win-rate (not only per-ball-id), and add a track-authoring assertion that every spawn position is fully inside the containment geometry at t=0 (no spawn clipping a side rail), since a 2D lane layout reproduces this bug if spawn x-positions overlap a rail.

- **Phase-2 design constraints (low, not MVP gaps).** In-running/"who's-leading" side bets are explicitly out of MVP (spec 10:174, deferred pending regulator pre-approval). Record two constraints for when they arrive: resolve checkpoint/position markets on per-ball **max-progress crossing** of a gate (not instantaneous position), and make any mid-race settlement **idempotent** against finish settlement by keying off bet status (settle only fully-in-running bets mid-race; finish pass skips already-terminal bets). Also note: marbles2d itself never holds wallets/stakes — the host owns money and `result.order` is the sole financial truth — but the `payoutMultiplier: number` crossing the protocol (03:219) should be specified with a documented precision/rounding direction rather than left an unconstrained float.

---

## Decisions for the owner (confirm to start)

**D1 — First reviewable artifact.** Browser-first vs CLI-first vs **both in M3**.
→ *Recommendation: both in M3* — the headless cross-arch determinism gate + `marbles-sim` is the proof (built inside M2); M3 adds the browser player whose in-browser core is cross-checked against the headless core. The CLI is the proof, the browser is the steering wheel, they share one core.

**D2 — Admin framework + timing.** Angular (your background, spec-leaning) vs React/Vue; early editor vs **late at M9**.
→ *Recommendation: Angular, built late at M9.* Author the 7 segments / 8 balls as schema-validated fixtures via the M4 CLI validators; the SPA becomes a thin, low-risk wrapper over already-trusted core validation. Keep canvas/validator/replay framework-agnostic so Betsys can rewrite the shell.

**D3 — Dev storage/preview during M0–M4.** **Storage interface (in-memory/local-file) first**, real PG/Redis/S3-MinIO swapped in at M5 — vs full docker-compose from day one vs SQLite-until-M9.
→ *Recommendation: storage interface first.* The vertical slice needs no database; defining the interface in M0 makes the M5 cutover mechanical and keeps the cert-critical core free of platform concerns.
