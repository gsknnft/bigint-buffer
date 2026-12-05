import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type Lib = typeof import("../src/index.js");

let js: Lib;

beforeAll(async () => {
  vi.resetModules();
  vi.stubEnv("BIGINT_BUFFER_DISABLE_NATIVE", "1");
  try {
    js = await import("../src/index.js");
  } finally {
    vi.unstubAllEnvs();
  }
});

afterAll(() => {
  vi.resetModules();
});

// Reference: the low `width` bytes of a non-negative value, big-endian.
const referenceBE = (value: bigint, width: number): Buffer => {
  const out = Buffer.alloc(width);
  let v = value;
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
};
const referenceLE = (value: bigint, width: number): Buffer => referenceBE(value, width).reverse();

// 15 and below use the word loop, 16 and up the hex path; odd widths cover partial words.
const WIDTHS = [8, 9, 15, 16, 17, 31, 32, 33, 100, 257, 1000];

describe("JS writer", () => {
  it("writes the word loop and the hex path identically at their boundary", () => {
    expect(js.isNative).toBe(false);
    for (const width of WIDTHS) {
      const bits = BigInt(width * 8);
      for (const value of [0n, 1n, 0xabn << (bits - 8n), (1n << bits) - 1n, (1n << (bits - 1n)) + 0x1234n]) {
        expect(js.toBufferBE(value, width), `BE ${width}`).toEqual(referenceBE(value, width));
        expect(js.toBufferLE(value, width), `LE ${width}`).toEqual(referenceLE(value, width));
      }
    }
  });

  it("keeps the low bytes when the value is wider than the target", () => {
    for (const width of WIDTHS) {
      const bits = BigInt(width * 8);
      for (const value of [1n << bits, (5n << (bits + 3n)) + 0x0102n, (1n << (bits * 3n)) - 1n]) {
        expect(js.toBufferBE(value, width), `BE ${width}`).toEqual(referenceBE(value, width));
        expect(js.toBufferLE(value, width), `LE ${width}`).toEqual(referenceLE(value, width));
      }
    }
  });

  it("writes negative signed values as two's complement at every width", () => {
    for (const width of WIDTHS) {
      const bits = width * 8;
      for (const value of [-1n, -2n, -(1n << BigInt(bits - 1)), -0x1234n]) {
        const unsigned = BigInt.asUintN(bits, value);
        expect(js.toSignedBufferBE(value, width)).toEqual(referenceBE(unsigned, width));
        expect(js.toSignedBufferLE(value, width)).toEqual(referenceLE(unsigned, width));
        expect(js.toSignedBigIntBE(js.toSignedBufferBE(value, width))).toBe(value);
        expect(js.toSignedBigIntLE(js.toSignedBufferLE(value, width))).toBe(value);
      }
    }
  });

  it("touches only the target range when writing into a larger buffer", () => {
    for (const width of WIDTHS) {
      const value = (1n << BigInt(width * 8 - 3)) + 0xfeedn;
      for (const [write, reference] of [
        [js.toBufferBEInto, referenceBE],
        [js.toBufferLEInto, referenceLE],
      ] as const) {
        const target = new Uint8Array(width + 7).fill(0xcc);
        expect(write(value, width, target, 3)).toBe(width);
        expect(Buffer.from(target.subarray(3, 3 + width))).toEqual(reference(value, width));
        expect([...target.subarray(0, 3), ...target.subarray(3 + width)]).toEqual(new Array(7).fill(0xcc));
      }
    }
  });

  it("writes wide batch records at their strides", () => {
    const width = 33;
    const values = [0n, 1n, (1n << 264n) - 1n, (1n << 263n) + 99n];
    const be = js.toBufferBEBatch(values, width);
    const le = js.toBufferLEBatch(values, width);
    values.forEach((value, i) => {
      expect(be.subarray(i * width, (i + 1) * width)).toEqual(referenceBE(value, width));
      expect(le.subarray(i * width, (i + 1) * width)).toEqual(referenceLE(value, width));
    });
    const target = Buffer.alloc(values.length * 40, 0xcc);
    js.toBufferLEBatchInto(values, target, { width, stride: 40, offset: 0 });
    values.forEach((value, i) => {
      expect(target.subarray(i * 40, i * 40 + width)).toEqual(referenceLE(value, width));
      expect([...target.subarray(i * 40 + width, (i + 1) * 40)]).toEqual(new Array(7).fill(0xcc));
    });
  });

  it("truncates a much larger input before writing and fills only the output window", () => {
    const width = 4096;
    const value = (1n << (1n << 20n)) | 0x123n;
    const bytes = new Uint8Array(width * 2 + 5).fill(0xaa);
    const data = new DataView(bytes.buffer, 1, bytes.length - 2);
    expect(js.toBufferBEInto(value, width, data, 1)).toBe(width);
    expect(js.toBufferLEInto(value, width, data, width + 1)).toBe(width);
    expect(Buffer.from(bytes.subarray(2, width + 2))).toEqual(referenceBE(0x123n, width));
    expect(Buffer.from(bytes.subarray(width + 2, width * 2 + 2))).toEqual(referenceLE(0x123n, width));
    expect([...bytes.subarray(0, 2), ...bytes.subarray(width * 2 + 2)]).toEqual(Array(5).fill(0xaa));
  });

  it("sign-extends sparse negatives without materializing a width-sized unsigned BigInt", () => {
    const width = 4096;
    const asUintN = vi.spyOn(BigInt, "asUintN");
    try {
      const expected = Buffer.alloc(width, 0xff);
      expected[width - 2] = 0xfe;
      expect(js.toSignedBufferBE(-257n, width)).toEqual(expected);
      expect(js.toSignedBufferLE(-257n, width)).toEqual(expected.reverse());
      expect(asUintN).not.toHaveBeenCalledWith(width * 8, -257n);
    } finally {
      asUintN.mockRestore();
    }
  });
});
