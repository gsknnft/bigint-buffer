import { describe, expect, it } from "vitest";
import {
  compactSizeByteLength,
  encodeCompactSize,
  encodeScaleCompact,
  readCompactSize,
  readScaleCompact,
  scaleCompactByteLength,
  writeCompactSizeInto,
  writeScaleCompactInto,
} from "../src/index.js";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const bytes = (h: string) => Buffer.from(h, "hex");

const U64_MAX = (1n << 64n) - 1n;
const SCALE_MAX = (1n << 536n) - 1n;

describe("Bitcoin CompactSize", () => {
  it.each([
    // [value, encoding] at and around every mode boundary
    [0n, "00"],
    [1n, "01"],
    [0xfcn, "fc"],
    [0xfdn, "fdfd00"],
    [0xfen, "fdfe00"],
    [0xffffn, "fdffff"],
    [0x10000n, "fe00000100"],
    [0xffffffffn, "feffffffff"],
    [0x100000000n, "ff0000000001000000"],
    [U64_MAX, "ffffffffffffffffff"],
  ])("encodes and decodes %s", (value, encoded) => {
    expect(hex(encodeCompactSize(value))).toBe(encoded);
    expect(compactSizeByteLength(value)).toBe(encoded.length / 2);
    expect(readCompactSize(bytes(encoded))).toEqual({ value, bytesRead: encoded.length / 2 });
  });

  it("rejects values outside uint64", () => {
    expect(() => encodeCompactSize(U64_MAX + 1n)).toThrow(/exceeds 64 bits/);
    expect(() => encodeCompactSize(-1n)).toThrow(RangeError);
    expect(() => encodeCompactSize(1 as never)).toThrow(TypeError);
  });

  it.each([
    ["fdfc00", "252 in the 3-byte form"],
    ["fd0000", "0 in the 3-byte form"],
    ["feffff0000", "0xffff in the 5-byte form"],
    ["ffffffffff00000000", "0xffffffff in the 9-byte form"],
    ["ff0000000000000000", "0 in the 9-byte form"],
  ])("rejects the non-canonical encoding %s (%s)", (encoded) => {
    expect(() => readCompactSize(bytes(encoded))).toThrow(/non-canonical/);
  });

  it.each(["", "fd", "fdff", "fe000001", "ff00000000010000"])("rejects truncated input %j", (encoded) => {
    expect(() => readCompactSize(bytes(encoded))).toThrow(/truncated/);
  });

  it("reads at an offset, from views, and reports bytes consumed", () => {
    const input = bytes("aafdfd00bb");
    expect(readCompactSize(input, 1)).toEqual({ value: 0xfdn, bytesRead: 3 });
    expect(readCompactSize(new Uint8Array(input.buffer, input.byteOffset + 1, 3))).toEqual({ value: 0xfdn, bytesRead: 3 });
    expect(() => readCompactSize(input, -1)).toThrow(/offset/);
    expect(() => readCompactSize(input, 5)).toThrow(/truncated/);
  });

  it("writes into a target and writes nothing when it does not fit", () => {
    const target = new Uint8Array(7).fill(0xaa);
    expect(writeCompactSizeInto(0x10000n, target, 1)).toBe(5);
    expect(hex(target)).toBe("aafe00000100aa");

    const small = Buffer.alloc(8, 0xaa);
    expect(() => writeCompactSizeInto(U64_MAX, small)).toThrow(/exceeds target length/);
    expect(() => writeCompactSizeInto(0xfdn, small, 6)).toThrow(/exceeds target length/);
    expect(hex(small)).toBe("aaaaaaaaaaaaaaaa");
  });
});

describe("SCALE compact", () => {
  it.each([
    // Reference vectors from the SCALE codec documentation
    [0n, "00"],
    [1n, "04"],
    [42n, "a8"],
    [69n, "1501"],
    [65535n, "feff0300"],
    [100000000000000n, "0b00407a10f35a"],
    // Mode boundaries
    [63n, "fc"],
    [64n, "0101"],
    [(1n << 14n) - 1n, "fdff"],
    [1n << 14n, "02000100"],
    [(1n << 30n) - 1n, "feffffff"],
    [1n << 30n, "0300000040"],
    [(1n << 32n) - 1n, "03ffffffff"],
    [1n << 32n, "070000000001"],
    [U64_MAX, "13ffffffffffffffff"],
  ])("encodes and decodes %s", (value, encoded) => {
    expect(hex(encodeScaleCompact(value))).toBe(encoded);
    expect(scaleCompactByteLength(value)).toBe(encoded.length / 2);
    expect(readScaleCompact(bytes(encoded))).toEqual({ value, bytesRead: encoded.length / 2 });
  });

  it("supports the full big-integer range: 67 payload bytes plus the prefix", () => {
    const encoded = encodeScaleCompact(SCALE_MAX);
    expect(encoded).toHaveLength(68);
    expect(encoded[0]).toBe(0xff); // ((67 - 4) << 2) | 0b11
    expect(readScaleCompact(encoded)).toEqual({ value: SCALE_MAX, bytesRead: 68 });
    expect(() => encodeScaleCompact(SCALE_MAX + 1n)).toThrow(/exceeds 536 bits/);
    expect(() => encodeScaleCompact(-1n)).toThrow(RangeError);
  });

  it("round-trips every big-integer payload length", () => {
    for (let n = 4; n <= 67; n++) {
      const payload = Buffer.from(Array.from({ length: n }, (_, i) => (n * 17 + i * 131) & 0xff));
      payload[n - 1] |= 0x80;
      const value = BigInt(`0x${Buffer.from(payload).reverse().toString("hex")}`);
      const encoded = encodeScaleCompact(value);
      expect(encoded).toEqual(Buffer.concat([Buffer.of(((n - 4) << 2) | 3), payload]));
      expect(readScaleCompact(encoded)).toEqual({ value, bytesRead: 1 + n });
    }
  });

  it.each([
    ["0100", "63 in two-byte mode"],
    ["fd00", "63 in two-byte mode (high bits)"],
    ["02000000", "0 in four-byte mode"],
    ["feff0000", "16383 in four-byte mode"],
    ["03ffffff3f", "2^30 - 1 in big-integer mode"],
    ["0700000040" + "00", "2^30 with a redundant high zero byte"],
    ["03000000" + "00", "0 in big-integer mode"],
  ])("rejects the non-canonical encoding %s (%s)", (encoded) => {
    expect(() => readScaleCompact(bytes(encoded))).toThrow(/non-canonical/);
  });

  it.each(["", "01", "020000", "03000000", "ff" + "ff".repeat(66)])("rejects truncated input %j", (encoded) => {
    expect(() => readScaleCompact(bytes(encoded))).toThrow(/truncated/);
  });

  it("reads at an offset and writes nothing when it does not fit", () => {
    const input = bytes("aa1501bb");
    expect(readScaleCompact(input, 1)).toEqual({ value: 69n, bytesRead: 2 });

    const target = new Uint8Array(4).fill(0xaa);
    expect(writeScaleCompactInto(69n, target, 1)).toBe(2);
    expect(hex(target)).toBe("aa1501aa");
    expect(() => writeScaleCompactInto(1n << 30n, target)).toThrow(/exceeds target length/);
    expect(hex(target)).toBe("aa1501aa");
  });
});
