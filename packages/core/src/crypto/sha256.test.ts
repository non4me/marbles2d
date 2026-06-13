import { describe, it, expect } from "vitest";
import { sha256 } from "./sha256.js";
import { utf8, toHex } from "./bytes.js";

const hash = (s: string): string => toHex(sha256(utf8(s)));

// FIPS 180-4 / NIST known-answer vectors. If any of these drift, the crypto is
// wrong and every commitment + composite seed is wrong.
describe("sha256 (NIST KATs)", () => {
  it('empty string', () => {
    expect(hash("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it('"abc"', () => {
    expect(hash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("56-byte message (two blocks)", () => {
    expect(hash("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });
  it("1,000,000 × 'a' (multi-block, length encoding)", () => {
    const a = utf8("a".repeat(1_000_000));
    expect(toHex(sha256(a))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });
});
