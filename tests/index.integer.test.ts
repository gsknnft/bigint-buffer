import { describe, expect, it } from "vitest";
import * as lib from "../src/index.js";

describe("signed integers", () => {
  it("encodes two's complement and reads offset views", () => {
    const bigEndian = lib.toSignedBufferBE(-258n, 3);
    const littleEndian = lib.toSignedBufferLE(-258n, 3);
    expect(bigEndian.toString("hex")).toBe("fffefe");
    expect(littleEndian.toString("hex")).toBe("fefeff");

    const bytes = Uint8Array.of(0x00, 0xfe, 0xff, 0x00);
    expect(lib.toSignedBigIntBE(bytes.subarray(1, 3))).toBe(-257n);
    expect(lib.toSignedBigIntLE(bytes.subarray(1, 3))).toBe(-2n);
    expect(lib.toSignedBufferLE(-2n, 9).toString("hex")).toBe("feffffffffffffffff");
    expect(lib.toSignedBufferBE(-2n, 9).toString("hex")).toBe("fffffffffffffffffe");
  });

  it("accepts the signed bounds and rejects overflow or empty widths", () => {
    expect(lib.toSignedBigIntBE(lib.toSignedBufferBE(127n, 1))).toBe(127n);
    expect(lib.toSignedBigIntLE(lib.toSignedBufferLE(-128n, 1))).toBe(-128n);
    expect(() => lib.toSignedBufferBE(128n, 1)).toThrow(RangeError);
    expect(() => lib.toSignedBufferLE(-129n, 1)).toThrow(RangeError);
    expect(() => lib.toSignedBufferBE(0n, 0)).toThrow(RangeError);
    expect(() => lib.toSignedBigIntLE(new ArrayBuffer(0))).toThrow(RangeError);
  });
});

describe("unsigned presets", () => {
  it.each([
    [8, lib.toU64BE, lib.toU64LE, lib.u64ToBufferBE, lib.u64ToBufferLE],
    [16, lib.toU128BE, lib.toU128LE, lib.u128ToBufferBE, lib.u128ToBufferLE],
    [32, lib.toU256BE, lib.toU256LE, lib.u256ToBufferBE, lib.u256ToBufferLE],
    [64, lib.toU512BE, lib.toU512LE, lib.u512ToBufferBE, lib.u512ToBufferLE],
  ] as const)("enforces the %i-byte format", (width, readBE, readLE, writeBE, writeLE) => {
    const limit = 1n << BigInt(width * 8);
    expect(readBE(writeBE(limit - 2n))).toBe(limit - 2n);
    expect(readLE(writeLE(limit - 2n))).toBe(limit - 2n);
    expect(writeBE(1n)[width - 1]).toBe(1);
    expect(writeLE(1n)[0]).toBe(1);
    expect(() => readBE(new ArrayBuffer(width - 1))).toThrow(RangeError);
    expect(() => readLE(new Uint8Array(width + 1))).toThrow(RangeError);
    expect(() => writeBE(limit)).toThrow(RangeError);
    expect(() => writeLE(-1n)).toThrow(RangeError);
  });
});
