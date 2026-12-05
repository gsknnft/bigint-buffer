import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Lib = typeof import("../src/index.js");

const loadLib = async (disableNative: boolean): Promise<Lib> => {
  vi.resetModules();
  vi.stubEnv("BIGINT_BUFFER_DISABLE_NATIVE", disableNative ? "1" : "0");
  vi.stubEnv("BIGINT_BUFFER_REQUIRE_NATIVE", "0");
  try {
    return await import("../src/index.js");
  } finally {
    vi.unstubAllEnvs();
  }
};

const libs: Array<[string, Lib]> = [];

beforeAll(async () => {
  libs.push(["native-enabled", await loadLib(false)], ["js", await loadLib(true)]);
});

afterAll(() => {
  vi.resetModules();
});

// Both sides of the native dispatch threshold (8 vs 9 bytes) plus odd widths.
const WIDTHS = [1, 3, 8, 9, 16, 17, 32, 33];

const patterned = (length: number): Buffer => {
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = (i * 131 + 7) & 0xff;
  return out;
};

describe.each([0, 1])("fixed-stride batches (lib %i)", (index) => {
  const lib = () => libs[index][1];

  it.each(WIDTHS)("reads like a scalar loop at width %i, including stride and offset", (width) => {
    const { toBigIntBE, toBigIntLE, toBigIntBEBatch, toBigIntLEBatch } = lib();
    const stride = width + 3;
    const offset = 5;
    const count = 7;
    const source = new Uint8Array(patterned(offset + (count - 1) * stride + width + 2));

    const expectedBE = Array.from({ length: count }, (_, i) =>
      toBigIntBE(source.subarray(offset + i * stride, offset + i * stride + width)),
    );
    const expectedLE = Array.from({ length: count }, (_, i) =>
      toBigIntLE(source.subarray(offset + i * stride, offset + i * stride + width)),
    );
    expect(toBigIntBEBatch(source, { width, offset, stride, count })).toEqual(expectedBE);
    expect(toBigIntLEBatch(source, { width, offset, stride, count })).toEqual(expectedLE);
    // count defaults to every whole record that fits
    expect(toBigIntBEBatch(source, { width, offset, stride })).toEqual(expectedBE);
  });

  it.each(WIDTHS)("writes like a scalar loop at width %i and leaves gaps untouched", (width) => {
    const { toBigIntBEBatch, toBufferBEInto, toBufferLEInto, toBufferBEBatchInto, toBufferLEBatchInto } = lib();
    const values = toBigIntBEBatch(patterned(width * 6), { width });
    values.push(0n, (1n << BigInt(width * 8)) - 1n);
    const stride = width + 2;
    const offset = 3;
    const size = offset + (values.length - 1) * stride + width + 4;

    for (const [batch, scalar] of [
      [toBufferBEBatchInto, toBufferBEInto],
      [toBufferLEBatchInto, toBufferLEInto],
    ] as const) {
      const expected = new Uint8Array(size).fill(0xaa);
      values.forEach((value, i) => scalar(value, width, expected, offset + i * stride));
      const actual = new Uint8Array(size).fill(0xaa);
      expect(batch(values, actual, { width, offset, stride })).toBe((values.length - 1) * stride + width);
      expect(actual).toEqual(expected);
    }
  });

  it("packs contiguous records into a new buffer", () => {
    const { toBufferBEBatch, toBufferLEBatch, toBigIntBEBatch, toBigIntLEBatch } = lib();
    const values = [1n, 0xffffn, 0x0102n];
    expect(toBufferBEBatch(values, 2).toString("hex")).toBe("0001ffff0102");
    expect(toBufferLEBatch(values, 2).toString("hex")).toBe("0100ffff0201");
    expect(toBigIntBEBatch(toBufferBEBatch(values, 2), { width: 2 })).toEqual(values);
    expect(toBigIntLEBatch(toBufferLEBatch(values, 2), { width: 2 })).toEqual(values);
    expect(toBufferBEBatch([], 4)).toHaveLength(0);
  });

  it("handles empty and partial inputs", () => {
    const { toBigIntBEBatch, toBufferBEBatchInto } = lib();
    expect(toBigIntBEBatch(Buffer.alloc(0), { width: 4 })).toEqual([]);
    expect(toBigIntBEBatch(Buffer.alloc(7), { width: 4 })).toEqual([0n]); // trailing 3 bytes ignored
    expect(toBigIntBEBatch(Buffer.alloc(8), { width: 4, offset: 8 })).toEqual([]);
    expect(toBufferBEBatchInto([], Buffer.alloc(0), { width: 4 })).toBe(0);
  });

  it("validates the layout before reading", () => {
    const { toBigIntBEBatch } = lib();
    const source = Buffer.alloc(16);
    expect(() => toBigIntBEBatch(source, { width: 0 })).toThrow(/at least 1/);
    expect(() => toBigIntBEBatch(source, { width: 1.5 })).toThrow(RangeError);
    expect(() => toBigIntBEBatch(source, { width: 4, stride: 3 })).toThrow(/stride/);
    expect(() => toBigIntBEBatch(source, { width: 4, offset: -1 })).toThrow(/offset/);
    expect(() => toBigIntBEBatch(source, { width: 4, offset: 17 })).toThrow(/exceeds length/);
    expect(() => toBigIntBEBatch(source, { width: 4, count: 5 })).toThrow(/exceed length/);
    expect(() => toBigIntBEBatch(source, { width: 4, count: -1 })).toThrow(/count/);
    expect(() => toBigIntBEBatch(source, undefined as never)).toThrow(TypeError);
  });

  it("validates every value before writing anything", () => {
    const { toBufferBEBatchInto, toBufferBEBatch } = lib();
    const target = Buffer.alloc(8, 0xaa);
    expect(() => toBufferBEBatchInto([1n, 0x10000n], target, { width: 2 })).toThrow(/values\[1\]/);
    expect(() => toBufferBEBatchInto([1n, -1n], target, { width: 2 })).toThrow(/values\[1\]/);
    expect(() => toBufferBEBatchInto([1n, 2 as never], target, { width: 2 })).toThrow(TypeError);
    expect(() => toBufferBEBatchInto([1n, 2n, 3n, 4n, 5n], target, { width: 2 })).toThrow(/exceed length/);
    expect(target.toString("hex")).toBe("aaaaaaaaaaaaaaaa");
    expect(() => toBufferBEBatch(null as never, 2)).toThrow(TypeError);
    expect(() => toBufferBEBatch([0n, 0n], 2 ** 28)).toThrow(/exceeds maximum/);
  });

  it("writes the values it validated and checks capacity before reading values", () => {
    const { toBufferBEBatchInto, toBufferBEBatch } = lib();
    const target = Buffer.alloc(2, 0xaa);
    let reads = 0;
    const values = { length: 2, 0: 1n, get 1() { return ++reads === 1 ? 2n : 256n; } };
    expect(toBufferBEBatchInto(values, target, { width: 1 })).toBe(2);
    expect(target.toString("hex")).toBe("0102");
    expect(reads).toBe(1);

    const tooMany = {
      length: 3,
      get 0() { throw new Error("must check capacity before reading"); },
    } as ArrayLike<bigint>;
    expect(() => toBufferBEBatchInto(tooMany, target, { width: 1 })).toThrow(/exceed length/);
    expect(() => toBufferBEBatch(tooMany, 2 ** 28)).toThrow(/exceeds maximum/);
    expect(() => toBufferBEBatch({ length: -1 }, 1)).toThrow(TypeError);
    expect(target.toString("hex")).toBe("0102");
  });
});
