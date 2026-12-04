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

let native: Lib;
let js: Lib;

beforeAll(async () => {
  native = await loadLib(false);
  js = await loadLib(true);
});

afterAll(() => {
  vi.resetModules();
});

// Word (8), staging-buffer (256) and partial-word boundaries.
const WIDTHS = [1, 2, 7, 8, 9, 15, 16, 17, 24, 31, 32, 33, 63, 64, 65, 255, 256, 257, 264, 1024];

const patterned = (width: number, seed: number): Uint8Array => {
  const out = new Uint8Array(width);
  for (let i = 0; i < width; i++) out[i] = (i * 37 + seed * 11 + 19) & 0xff;
  return out;
};

const hexBE = (bytes: Uint8Array): bigint =>
  bytes.length === 0 ? 0n : BigInt(`0x${Buffer.from(bytes).toString("hex")}`);

describe.skipIf(process.env.BIGINT_BUFFER_DISABLE_NATIVE === "1")("native and JS parity", () => {
  it("runs against both implementations", () => {
    expect(js.isNative).toBe(false);
    if (!native.isNative) {
      console.warn("parity: native addon unavailable; comparing JS against reference only");
    }
  });

  it.each(WIDTHS)("reads offset Uint8Array views identically at width %i", (width) => {
    for (const seed of [0, 1, 0xff]) {
      const backing = new Uint8Array(width + 5).fill(0xee);
      const view = backing.subarray(3, 3 + width);
      view.set(patterned(width, seed));
      const expectedBE = hexBE(view);
      const expectedLE = hexBE(view.slice().reverse());

      for (const lib of [native, js]) {
        expect(lib.toBigIntBE(view)).toBe(expectedBE);
        expect(lib.toBigIntLE(view)).toBe(expectedLE);
        expect(lib.toSignedBigIntBE(view)).toBe(BigInt.asIntN(width * 8, expectedBE));
        expect(lib.toSignedBigIntLE(view)).toBe(BigInt.asIntN(width * 8, expectedLE));
      }
    }
  });

  it.each(WIDTHS)("reads pooled Buffer slices identically at width %i", (width) => {
    // Small Buffer.from() results share Node's pool and have a non-zero byteOffset.
    const bytes = Buffer.from(patterned(width, 3));
    for (const lib of [native, js]) {
      expect(lib.toBigIntBE(bytes)).toBe(hexBE(bytes));
      expect(lib.toBigIntLE(bytes)).toBe(hexBE(Buffer.from(bytes).reverse()));
    }
  });

  it.each(WIDTHS)("writes identically, including into offset views, at width %i", (width) => {
    const max = (1n << BigInt(width * 8)) - 1n;
    for (const value of [0n, 1n, max, max >> 1n, hexBE(patterned(width, 5))]) {
      const nativeBE = native.toBufferBE(value, width);
      expect(js.toBufferBE(value, width)).toEqual(nativeBE);
      expect(js.toBufferLE(value, width)).toEqual(native.toBufferLE(value, width));
      expect(hexBE(nativeBE)).toBe(value);

      const targets = [native, js].map(() => new Uint8Array(width + 6).fill(0xaa));
      native.toBufferBEInto(value, width, targets[0], 3);
      js.toBufferBEInto(value, width, targets[1], 3);
      expect(targets[1]).toEqual(targets[0]);
      expect([...targets[0].subarray(0, 3), ...targets[0].subarray(3 + width)]).toEqual(
        new Array(6).fill(0xaa),
      );
    }
  });

  it("encodes signed values identically", () => {
    for (const width of [1, 2, 8, 9, 16, 32, 33]) {
      const min = -(1n << BigInt(width * 8 - 1));
      for (const value of [min, min + 1n, -1n, 0n, 1n, -min - 1n]) {
        expect(js.toSignedBufferBE(value, width)).toEqual(native.toSignedBufferBE(value, width));
        expect(js.toSignedBufferLE(value, width)).toEqual(native.toSignedBufferLE(value, width));
      }
    }
  });

  it("rejects detached backing stores before reaching either implementation", () => {
    const backing = new ArrayBuffer(16);
    const view = new Uint8Array(backing, 4, 8);
    structuredClone(backing, { transfer: [backing] });

    for (const lib of [native, js]) {
      expect(() => lib.toBigIntBE(view)).toThrow(TypeError);
      expect(() => lib.toBigIntLE(backing)).toThrow(TypeError);
      expect(() => lib.toU64BE(view)).toThrow(TypeError);
      expect(() => lib.toBufferBEInto(1n, 8, view, 0)).toThrow(RangeError);
    }
  });
});
