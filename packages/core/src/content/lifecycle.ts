// Artifact lifecycle (spec 04 §"Версионирование" + "Draft / Published"). The core
// invariant: a PUBLISHED artifact is immutable in-place — any edit produces a NEW
// version of the same id, and old versions live forever (rounds reference exact
// versions for replay + audit). We enforce it structurally: publish() validates
// the transition, stamps a content hash over the canonical bytes, and deep-freezes
// the object so an accidental mutation throws in strict mode. Timestamps are passed
// IN (core never reads the wall clock — same rule as the simulator).

import { canonicalHash } from "../recording/canonical.js";
import type { ArtifactMeta, ArtifactStatus } from "./types.js";

/** A published artifact carries the hash of its canonical bytes (the audit fingerprint). */
export interface Published<T extends ArtifactMeta> {
  artifact: Readonly<T>;
  contentHash: string;
}

/** Recursively Object.freeze an artifact so a published copy cannot be mutated. */
export function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value as Readonly<T>;
}

/** sha256 over the canonical bytes of an artifact — stable identity for audit/replay. */
export const contentHash = (artifact: ArtifactMeta): string => canonicalHash(artifact);

/**
 * Transition a DRAFT artifact to PUBLISHED: stamp publishedAt + a content hash and
 * freeze it. Throws if the artifact is not a draft (you cannot re-publish or edit a
 * published artifact — make a new version with revise()).
 */
export function publish<T extends ArtifactMeta>(draft: T, at: string): Published<T> {
  if (draft.status !== "draft") {
    throw new Error(`publish: artifact ${draft.id} is "${draft.status}", only a draft can be published`);
  }
  if (!Number.isInteger(draft.version) || draft.version < 1) {
    throw new Error(`publish: artifact ${draft.id} has invalid version ${draft.version} (must be integer ≥1)`);
  }
  const published = { ...draft, status: "published" as ArtifactStatus, publishedAt: at, updatedAt: at };
  return { contentHash: contentHash(published), artifact: deepFreeze(published) };
}

/**
 * Begin a new DRAFT revision of a published artifact: same id, version+1, status
 * back to draft, with `changes` merged in. This is the ONLY sanctioned way to edit
 * published content — the old version is untouched and still resolvable.
 */
export function revise<T extends ArtifactMeta>(
  published: Readonly<T>,
  changes: Partial<Omit<T, "id" | "version" | "status">>,
  at: string,
): T {
  return {
    ...published,
    ...changes,
    id: published.id,
    version: published.version + 1,
    status: "draft" as ArtifactStatus,
    updatedAt: at,
    publishedAt: undefined,
  };
}

/** Move a published artifact to deprecated (no new pools) or archived (replay-only). */
export function transition<T extends ArtifactMeta>(
  artifact: Readonly<T>,
  to: Extract<ArtifactStatus, "deprecated" | "archived">,
  at: string,
): T {
  if (artifact.status === "draft") {
    throw new Error(`transition: artifact ${artifact.id} is a draft — publish it before ${to}`);
  }
  return { ...artifact, status: to, updatedAt: at };
}
