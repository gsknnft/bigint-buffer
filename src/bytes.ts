import { Buffer } from "buffer";

// Shared input checks for the root, /js, and /conversion entry points.
// Native-free, so it is safe to bundle into the /js entry.

export type ByteInput = Uint8Array | Uint8ClampedArray | Int8Array | DataView | ArrayBufferLike;

const tag = (value: unknown): string => Object.prototype.toString.call(value);
const typedArray = Object.getPrototypeOf(Uint8Array.prototype);
const viewKind = Object.getOwnPropertyDescriptor(typedArray, Symbol.toStringTag)!.get!;
const viewBuffer = Object.getOwnPropertyDescriptor(typedArray, "buffer")!.get!;
const viewOffset = Object.getOwnPropertyDescriptor(typedArray, "byteOffset")!.get!;
const viewLength = Object.getOwnPropertyDescriptor(typedArray, "byteLength")!.get!;
const dataViewBuffer = Object.getOwnPropertyDescriptor(DataView.prototype, "buffer")!.get!;
const dataViewOffset = Object.getOwnPropertyDescriptor(DataView.prototype, "byteOffset")!.get!;
const dataViewLength = Object.getOwnPropertyDescriptor(DataView.prototype, "byteLength")!.get!;
const arrayBufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength")!.get!;
const sharedBufferLength = typeof SharedArrayBuffer === "undefined" ? undefined
  : Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, "byteLength")!.get!;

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
  if (ArrayBuffer.isView(input)) {
    const kind = viewKind.call(input);
    if (kind === undefined) {
      return Buffer.from(dataViewBuffer.call(input), dataViewOffset.call(input), dataViewLength.call(input));
    }
    if (kind === "Uint8Array" || kind === "Uint8ClampedArray" || kind === "Int8Array") {
      const length = viewLength.call(input);
      if (length !== 0 && kind === "Uint8Array" && Buffer.isBuffer(input)) return input;
      // Constructing a view also distinguishes a detached buffer from an empty one.
      return Buffer.from(viewBuffer.call(input), viewOffset.call(input), length);
    }
    const perElement = kind.includes("16") ? 2 : kind.includes("32") ? 4 : 8;
    throw new TypeError(
      `${fn}: expected bytes, got a ${perElement}-byte-per-element ${kind}; ` +
        "pass a Uint8Array view of its buffer to read raw bytes",
    );
  }
  const kind = tag(input);
  if (kind === "[object ArrayBuffer]") {
    return Buffer.from(input as ArrayBuffer, 0, arrayBufferLength.call(input));
  }
  if (kind === "[object SharedArrayBuffer]" && sharedBufferLength) {
    return Buffer.from(input as SharedArrayBuffer, 0, sharedBufferLength.call(input));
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
