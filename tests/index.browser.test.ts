import { describe, expect, it } from "vitest";

describe("browser smoke test", async () => {
  const mod = await import("@gsknnft/bigint-buffer");
  const conversion = await import("@gsknnft/bigint-buffer/conversion");

  it("imports without referencing Node-only globals", () => {
    expect(typeof mod.toBigIntBE).toBe("function");
    expect(typeof mod.toBigIntLE).toBe("function");
    expect(typeof mod.toBufferBE).toBe("function");
    expect(typeof mod.toBufferLE).toBe("function");
    expect(typeof mod.toBufferBEInto).toBe("function");
    expect(typeof mod.toBufferLEInto).toBe("function");
  });

  it("falls back to pure JS (isNative === false) in browser", () => {
    expect(mod.isNative).toBe(false);
  });

  it("round-trips a 128-bit value through BE encoding", () => {
    const value = 0x1122334455667788_99aabbccddeeff00n;
    const buf = mod.toBufferBE(value, 16);
    expect(buf.length).toBe(16);
    expect(mod.toBigIntBE(buf)).toBe(value);
  });

  it("round-trips through LE encoding", () => {
    const value = 0xdeadbeefn;
    const buf = mod.toBufferLE(value, 8);
    expect(mod.toBigIntLE(buf)).toBe(value);
  });

  it("writes into a Uint8Array view", () => {
    const target = new Uint8Array(16);
    const written = mod.toBufferBEInto(0x1122334455667788n, 8, target, 4);
    expect(written).toBe(8);
    expect(target[4]).toBe(0x11);
    expect(target[11]).toBe(0x88);
  });

  it("hex round-trip works under browser TextEncoder/Decoder paths", () => {
    expect(mod.bigintToHex(0xdeadbeefn)).toBe("deadbeef");
    expect(mod.hexToBigint("0xdeadbeef")).toBe(0xdeadbeefn);
  });

  it("base64 round-trip", () => {
    const value = 0xdeadbeefn;
    expect(mod.base64ToBigint(mod.bigintToBase64(value))).toBe(value);
  });

  it("preserves Buffer methods and the conversion subpath", () => {
    const bytes = mod.toSignedBufferBE(-257n, 2);
    expect(bytes.toString("hex")).toBe("feff");
    expect(mod.toSignedBigIntBE(bytes)).toBe(-257n);
    expect(conversion.toBigIntBE(bytes)).toBe(65279n);
  });

  it("sign-extends sparse negative values on the browser word path", () => {
    const width = 4096;
    const bigEndian = mod.toSignedBufferBE(-257n, width);
    const littleEndian = mod.toSignedBufferLE(-257n, width);
    expect(bigEndian[0]).toBe(0xff);
    expect(bigEndian[width - 2]).toBe(0xfe);
    expect(littleEndian[1]).toBe(0xfe);
    expect(littleEndian[width - 1]).toBe(0xff);
    expect(mod.toSignedBigIntBE(bigEndian)).toBe(-257n);
    expect(mod.toSignedBigIntLE(littleEndian)).toBe(-257n);
  });

  it("width safety ceiling is enforced in the browser too", () => {
    const target = new Uint8Array(8);
    expect(() => mod.toBufferBEInto(0n, (1 << 28) + 1, target, 0)).toThrow(
      /exceeds maximum/,
    );
  });

  it("encodes varints and compact integers with the bundled Buffer", () => {
    const u64max = (1n << 64n) - 1n;
    expect(mod.readCompactSize(mod.encodeCompactSize(u64max))).toEqual({ value: u64max, bytesRead: 9 });
    expect(Array.from(mod.encodeCompactSize(0xfdn))).toEqual([0xfd, 0xfd, 0x00]);
    expect(mod.readScaleCompact(mod.encodeScaleCompact(100000000000000n)).value).toBe(100000000000000n);
    expect(mod.readULEB128(mod.encodeULEB128(624485n)).value).toBe(624485n);
    expect(mod.toBigIntBEBatch(mod.toBufferBEBatch([1n, 2n, 3n], 8), { width: 8 })).toEqual([1n, 2n, 3n]);
  });
});
