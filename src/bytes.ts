import { Buffer } from "buffer";

// Shared input checks for the root, /js, and /conversion entry points.
// Native-free, so it is safe to bundle into the /js entry.

export type ByteInput = Buffer | Uint8Array | ArrayBuffer;

const tag = (value: unknown): string => Object.prototype.toString.call(value);

/**
 * View the bytes of `input` as a Buffer without copying.
 *
 * Accepts Buffer, any 1-byte-per-element typed array (Uint8Array,
 * Uint8ClampedArray, Int8Array), DataView, ArrayBuffer, and SharedArrayBuffer,
 * including ones from other realms. Rejects wider typed arrays and every other
 * value with a TypeError: their bytes depend on platform endianness or are not
 * bytes at all, and coercing them used to produce silently wrong numbers.
 */
export function toByteBuffer(input: unknown, fn: string): Buffer {
  if (Buffer.isBuffer(input)) return input;
  if (ArrayBuffer.isView(input)) {
    const perElement = (input as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT;
    if (perElement === undefined || perElement === 1) {
      return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    throw new TypeError(
      `${fn}: expected bytes, got a ${perElement}-byte-per-element ${tag(input).slice(8, -1)}; ` +
        "pass a Uint8Array view of its buffer to read raw bytes",
    );
  }
  const kind = tag(input);
  if (kind === "[object ArrayBuffer]" || kind === "[object SharedArrayBuffer]") {
    return Buffer.from(input as ArrayBuffer);
  }
  throw new TypeError(`${fn}: expected a Buffer, Uint8Array, DataView, or ArrayBuffer`);
}

/**
 * Reject non-bigint and negative values for unsigned writers, so the JS path
 * behaves like the native addon instead of silently writing two's complement.
 */
export function assertUnsignedBigInt(num: unknown, fn: string, signedAlternative?: string): void {
  if (typeof num !== "bigint") {
    throw new TypeError(`${fn}: expected a bigint`);
  }
  if (num < 0n) {
    throw new RangeError(
      `${fn}: negative values are not supported` +
        (signedAlternative ? `; use ${signedAlternative} for two's complement` : ""),
    );
  }
}
