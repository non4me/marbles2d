import { describe, it, expect } from "vitest";
import { commit, verifyCommit, clientSeed, compositeSeed, COMMIT_PREFIX } from "./seed.js";
import { sha256 } from "./sha256.js";
import { hmacSha256 } from "./hmac.js";
import { utf8, toHex } from "./bytes.js";

const serverSeed = new Uint8Array(32).map((_, i) => (i * 37 + 11) & 0xff);

describe("provably-fair seed pipeline (§5.2)", () => {
  it("commit = sha256:<hex of sha256(server_seed)>", () => {
    const c = commit(serverSeed);
    expect(c.startsWith(COMMIT_PREFIX)).toBe(true);
    expect(c).toBe(COMMIT_PREFIX + toHex(sha256(serverSeed)));
  });

  it("verifyCommit accepts the true seed and rejects a tampered one", () => {
    const c = commit(serverSeed);
    expect(verifyCommit(serverSeed, c)).toBe(true);
    expect(verifyCommit(serverSeed, c.slice(COMMIT_PREFIX.length))).toBe(true); // prefix optional
    const tampered = serverSeed.slice();
    tampered[0]! ^= 0x01;
    expect(verifyCommit(tampered, c)).toBe(false);
    expect(verifyCommit(serverSeed, "sha256:deadbeef")).toBe(false);
    expect(verifyCommit(serverSeed, "not-hex")).toBe(false);
  });

  it("clientSeed is the frozen, publicly re-derivable format", () => {
    expect(clientSeed("pl_main", "2026-06-07")).toBe("pool:pl_main:2026-06-07");
  });

  it("compositeSeed = HMAC_SHA256(server_seed, `${clientSeed}:${nonce}`), 32 bytes", () => {
    const cs = clientSeed("pl_main", "2026-06-07");
    const got = compositeSeed({ serverSeed, clientSeed: cs, nonce: 42 });
    expect(got.length).toBe(32);
    expect(toHex(got)).toBe(toHex(hmacSha256(serverSeed, utf8(`${cs}:42`))));
  });

  it("compositeSeed is deterministic and sensitive to every input", () => {
    const cs = clientSeed("pl_main", "2026-06-07");
    const base = toHex(compositeSeed({ serverSeed, clientSeed: cs, nonce: 42 }));
    expect(toHex(compositeSeed({ serverSeed, clientSeed: cs, nonce: 42 }))).toBe(base); // stable
    expect(toHex(compositeSeed({ serverSeed, clientSeed: cs, nonce: 43 }))).not.toBe(base); // nonce
    expect(toHex(compositeSeed({ serverSeed, clientSeed: "pool:other:2026-06-07", nonce: 42 }))).not.toBe(base); // client
    const s2 = serverSeed.slice();
    s2[5]! ^= 0xff;
    expect(toHex(compositeSeed({ serverSeed: s2, clientSeed: cs, nonce: 42 }))).not.toBe(base); // server
  });
});
