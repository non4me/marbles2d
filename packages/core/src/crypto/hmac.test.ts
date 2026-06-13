import { describe, it, expect } from "vitest";
import { hmacSha256 } from "./hmac.js";
import { utf8, toHex } from "./bytes.js";

// RFC 4231 HMAC-SHA-256 test vectors.
describe("hmac-sha256 (RFC 4231)", () => {
  it("Test Case 1 (20-byte 0x0b key, 'Hi There')", () => {
    const key = new Uint8Array(20).fill(0x0b);
    expect(toHex(hmacSha256(key, utf8("Hi There")))).toBe(
      "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
    );
  });
  it("Test Case 2 ('Jefe' key, 'what do ya want for nothing?')", () => {
    expect(toHex(hmacSha256(utf8("Jefe"), utf8("what do ya want for nothing?")))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });
  it("Test Case 6 (131-byte key > block size, hashed down first)", () => {
    const key = new Uint8Array(131).fill(0xaa);
    expect(toHex(hmacSha256(key, utf8("Test Using Larger Than Block-Size Key - Hash Key First")))).toBe(
      "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54",
    );
  });
});
