import { describe, expect, it } from "vitest";
import * as conversion from "../../src/conversion.js";

describe("conversion entry hardening", () => {
  it("applies the same width ceiling, sign check, and input check as the root", () => {
    expect(() => conversion.toBufferBE(1n, 2 ** 28 + 1)).toThrow(/exceeds maximum/);
    expect(() => conversion.toBufferLE(-1n, 4)).toThrow(/negative/);
    expect(() => conversion.toBufferBE(1 as never, 4)).toThrow(TypeError);
    expect(() => conversion.toBigIntBE(new Uint32Array([1]) as never)).toThrow(TypeError);
    expect(conversion.toBigIntBE(new DataView(new Uint8Array([1, 2]).buffer))).toBe(258n);
  });
});
