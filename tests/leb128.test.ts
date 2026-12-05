import { describe, expect, it } from "vitest";
import {
  encodeSLEB128,
  encodeULEB128,
  readSLEB128,
  readULEB128,
  sleb128ByteLength,
  uleb128ByteLength,
  writeSLEB128Into,
  writeULEB128Into,
} from "../src/index.js";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const bytes = (h: string) => Buffer.from(h, "hex");

const U64_MAX = (1n << 64n) - 1n;

describe("unsigned LEB128", () => {
  it("uses real byte views for reads and writes without coercing other values", () => {
    const backing = new Uint8Array([0xaa, 0, 0, 0xaa]);
    const target = new DataView(backing.buffer, 1, 2);
    expect(writeULEB128Into(624n, target)).toBe(2);
    expect(readULEB128(target)).toEqual({ value: 624n, bytesRead: 2 });
    expect([...backing]).toEqual([0xaa, 0xf0, 0x04, 0xaa]);
    const wide = new Uint16Array([257]);
    Object.defineProperty(wide, "BYTES_PER_ELEMENT", { value: 1 });
    expect(() => readULEB128(wide as never)).toThrow(TypeError);
    expect(() => readSLEB128("1" as never)).toThrow(TypeError);
    expect(() => writeULEB128Into(1n, wide as never)).toThrow(TypeError);
  });
  it.each([
    [0n, "00"],
    [1n, "01"],
    [127n, "7f"],
    [128n, "8001"],
    [300n, "ac02"],
    [624485n, "e58e26"], // WebAssembly / Wikipedia reference vector
    [(1n << 49n) - 1n, "ffffffffffff7f"], // 7 groups: last value decoded purely as a number
    [1n << 49n, "80808080808080" + "01"], // 8th group crosses into the bigint path
    [U64_MAX, "ffffffffffffffffff01"],
  ])("encodes and decodes %s", (value, encoded) => {
    expect(hex(encodeULEB128(value))).toBe(encoded);
    expect(uleb128ByteLength(value)).toBe(encoded.length / 2);
    expect(readULEB128(bytes(encoded))).toEqual({ value, bytesRead: encoded.length / 2 });
  });

  it("round-trips values of every bit length up to 512", () => {
    for (let bits = 1; bits <= 512; bits++) {
      const value = (1n << BigInt(bits)) - 1n - BigInt(bits);
      const positive = value < 0n ? 0n : value;
      expect(readULEB128(encodeULEB128(positive), 0, { maxBits: 512 }).value).toBe(positive);
    }
  });

  it("reads at an offset and reports bytes consumed", () => {
    const input = bytes("ffe58e26ff");
    expect(readULEB128(input, 1)).toEqual({ value: 624485n, bytesRead: 3 });
    const view = new Uint8Array(input.buffer, input.byteOffset + 1, 3);
    expect(readULEB128(view)).toEqual({ value: 624485n, bytesRead: 3 });
  });

  it("rejects non-canonical encodings unless allowed", () => {
    expect(() => readULEB128(bytes("8000"))).toThrow(/non-canonical/);
    expect(() => readULEB128(bytes("ff00"))).toThrow(/non-canonical/);
    expect(readULEB128(bytes("8000"), 0, { allowNonCanonical: true })).toEqual({ value: 0n, bytesRead: 2 });
    // WebAssembly-style padding to the full width of a u32
    expect(readULEB128(bytes("8180808000"), 0, { maxBits: 32, allowNonCanonical: true }).value).toBe(1n);
  });

  it("enforces maxBits by length and by value", () => {
    expect(() => readULEB128(bytes("80808080808080808002"))).toThrow(/exceeds 64 bits/); // 2^64
    expect(() => readULEB128(bytes("8080808080808080808001"))).toThrow(/exceeds 10 bytes/);
    expect(readULEB128(bytes("80808080808080808002"), 0, { maxBits: 65 }).value).toBe(1n << 64n);
    expect(() => readULEB128(bytes("8002"), 0, { maxBits: 8 })).toThrow(/exceeds 8 bits/);
    expect(() => readULEB128(bytes("00"), 0, { maxBits: 0 })).toThrow(RangeError);
    expect(() => readULEB128(bytes("00"), 0, { maxBits: 2 ** 21 })).toThrow(RangeError);
  });

  it("rejects truncated input and bad offsets", () => {
    expect(() => readULEB128(bytes("80"))).toThrow(/truncated/);
    expect(() => readULEB128(bytes(""))).toThrow(/truncated/);
    expect(() => readULEB128(bytes("00"), 1)).toThrow(/truncated/);
    expect(() => readULEB128(bytes("00"), -1)).toThrow(/offset/);
    expect(() => readULEB128(bytes("00"), 0.5)).toThrow(/offset/);
  });

  it("writes into a target without touching neighbouring bytes", () => {
    const target = Buffer.alloc(6, 0xaa);
    expect(writeULEB128Into(624485n, target, 2)).toBe(3);
    expect(hex(target)).toBe("aaaae58e26aa");
    expect(writeULEB128Into(U64_MAX + 1n, new Uint8Array(10))).toBe(10);
  });

  it("writes nothing when the encoding does not fit", () => {
    const target = Buffer.alloc(3, 0xaa);
    expect(() => writeULEB128Into(624485n, target, 1)).toThrow(/exceeds target length/);
    expect(hex(target)).toBe("aaaaaa");
  });

  it("rejects negative and non-bigint values", () => {
    expect(() => encodeULEB128(-1n)).toThrow(RangeError);
    expect(() => encodeULEB128(1 as unknown as bigint)).toThrow(TypeError);
  });
});

describe("signed LEB128", () => {
  it.each([
    [0n, "00"],
    [1n, "01"],
    [-1n, "7f"],
    [63n, "3f"],
    [64n, "c000"],
    [-64n, "40"],
    [-65n, "bf7f"],
    [127n, "ff00"],
    [-128n, "807f"],
    [-123456n, "c0bb78"], // WebAssembly / Wikipedia reference vector
    [-(1n << 63n), "808080808080808080" + "7f"],
    [(1n << 63n) - 1n, "ffffffffffffffff" + "ff00"],
  ])("encodes and decodes %s", (value, encoded) => {
    expect(hex(encodeSLEB128(value))).toBe(encoded);
    expect(sleb128ByteLength(value)).toBe(encoded.length / 2);
    expect(readSLEB128(bytes(encoded))).toEqual({ value, bytesRead: encoded.length / 2 });
  });

  it("round-trips signed values around every power of two up to 2^300", () => {
    for (let bits = 0; bits <= 300; bits++) {
      for (const value of [1n << BigInt(bits), -(1n << BigInt(bits)), (1n << BigInt(bits)) - 1n, -(1n << BigInt(bits)) - 1n]) {
        expect(readSLEB128(encodeSLEB128(value), 0, { maxBits: 302 }).value).toBe(value);
      }
    }
  });

  it("rejects redundant sign-extension groups unless allowed", () => {
    expect(() => readSLEB128(bytes("8000"))).toThrow(/non-canonical/); // 0
    expect(() => readSLEB128(bytes("ff7f"))).toThrow(/non-canonical/); // -1
    expect(readSLEB128(bytes("ff7f"), 0, { allowNonCanonical: true }).value).toBe(-1n);
    // These look similar but are canonical: the extra group carries the sign.
    expect(readSLEB128(bytes("c000")).value).toBe(64n);
    expect(readSLEB128(bytes("bf7f")).value).toBe(-65n);
  });

  it("enforces the signed maxBits range", () => {
    expect(readSLEB128(bytes("807f"), 0, { maxBits: 8 }).value).toBe(-128n);
    expect(() => readSLEB128(bytes("8001"), 0, { maxBits: 8 })).toThrow(/signed range/); // 128
    expect(() => readSLEB128(bytes("ff00"), 0, { maxBits: 7 })).toThrow(/exceeds 1 bytes/); // 127
    expect(() => readSLEB128(encodeSLEB128(1n << 63n))).toThrow(/signed range/);
  });

  it("writes into a target at an offset", () => {
    const target = new Uint8Array(5).fill(0xaa);
    expect(writeSLEB128Into(-123456n, target, 1)).toBe(3);
    expect(hex(target)).toBe("aac0bb78aa");
  });
});
