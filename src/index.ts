import { Buffer } from "buffer";
import { normalizeBase64 } from "./base64.js";
// Export robust Buffer/BigInt methods at top level
export {
  FIXED_POINT_DECIMALS,
  FIXED_POINT_PATTERN,
  ZERO_FIXED_POINT,
  toFixedPoint,
  fromFixedPoint,
  addFixedPoint,
  subtractFixedPoint,
  averageFixedPoint,
  compareFixedPoint,
  fixedPointToBigInt,
  toBigIntValue,
} from "./fixed-point.js";
export {
  readULEB128,
  readSLEB128,
  writeULEB128Into,
  writeSLEB128Into,
  encodeULEB128,
  encodeSLEB128,
  uleb128ByteLength,
  sleb128ByteLength,
  type LEB128ReadOptions,
  type LEB128ReadResult,
} from "./leb128.js";
export {
  readCompactSize,
  writeCompactSizeInto,
  encodeCompactSize,
  compactSizeByteLength,
  readScaleCompact,
  writeScaleCompactInto,
  encodeScaleCompact,
  scaleCompactByteLength,
  type CompactReadResult,
} from "./compact.js";
import {
  IS_BROWSER,
  loadNative,
  type ConverterInterface,
} from "./converter.js";

import { assertUnsignedBigInt, toByteBuffer, type ByteInput } from "./bytes.js";
export type { ByteInput } from "./bytes.js";

type ReadUint64 = (buf: Buffer, offset: number) => bigint;
type WriteUint64 = (buf: Buffer, offset: number, value: bigint) => void;

const hasRead64LE = typeof Buffer.prototype.readBigUInt64LE === "function";
const hasRead64BE = typeof Buffer.prototype.readBigUInt64BE === "function";
const hasWrite64LE = typeof Buffer.prototype.writeBigUInt64LE === "function";
const hasWrite64BE = typeof Buffer.prototype.writeBigUInt64BE === "function";

const read64LE: ReadUint64 = hasRead64LE
  ? (buf, offset) => buf.readBigUInt64LE(offset)
  : (buf, offset) => {
      let out = 0n;
      for (let i = 7; i >= 0; i--) {
        out = (out << 8n) + BigInt(buf[offset + i]);
      }
      return out;
    };

const read64BE: ReadUint64 = hasRead64BE
  ? (buf, offset) => buf.readBigUInt64BE(offset)
  : (buf, offset) => {
      let out = 0n;
      for (let i = 0; i < 8; i++) {
        out = (out << 8n) + BigInt(buf[offset + i]);
      }
      return out;
    };

const write64LE: WriteUint64 = hasWrite64LE
  ? (buf, offset, value) => {
      buf.writeBigUInt64LE(value, offset);
    }
  : (buf, offset, value) => {
      let temp = value;
      for (let i = 0; i < 8; i++) {
        buf[offset + i] = Number(temp & 0xffn);
        temp >>= 8n;
      }
    };

const write64BE: WriteUint64 = hasWrite64BE
  ? (buf, offset, value) => {
      buf.writeBigUInt64BE(value, offset);
    }
  : (buf, offset, value) => {
      let temp = value;
      for (let i = 7; i >= 0; i--) {
        buf[offset + i] = Number(temp & 0xffn);
        temp >>= 8n;
      }
    };

// Positional readers/writers: operate on buf[start, start + len) so batch
// APIs can walk a buffer without allocating a view per record.
// The 1-7 bytes outside whole 64-bit words, read as one integer: Buffer's
// readUInt*(…, 6) covers 48 bits exactly in a double, so at most one BigInt
// conversion (two for 7 bytes) instead of one per byte.
const readTailLE = (buf: Buffer, start: number, n: number): bigint =>
  n === 1
    ? BigInt(buf[start])
    : n <= 6
      ? BigInt(buf.readUIntLE(start, n))
      : BigInt(buf.readUIntLE(start, 6)) + (BigInt(buf[start + 6]) << 48n);

const readTailBE = (buf: Buffer, start: number, n: number): bigint =>
  n === 1
    ? BigInt(buf[start])
    : n <= 6
      ? BigInt(buf.readUIntBE(start, n))
      : (BigInt(buf[start]) << 48n) + BigInt(buf.readUIntBE(start + 1, 6));

// Walks from the most significant end so it can shift-and-add like readBEAt
// instead of multiplying by a growing BigInt. Layout: the (len & 7) low-order
// bytes come first, followed by whole little-endian 64-bit words.
const readLEAt = (buf: Buffer, start: number, len: number): bigint => {
  if (len === 8) return read64LE(buf, start);
  const tail = len & 7;
  const wordsStart = start + tail;

  let result = 0n;
  for (let offset = start + len - 8; offset >= wordsStart; offset -= 8) {
    result = (result << 64n) + read64LE(buf, offset);
  }
  if (tail === 0) return result;
  return len === tail
    ? readTailLE(buf, start, tail)
    : (result << BigInt(tail * 8)) + readTailLE(buf, start, tail);
};

const readBEAt = (buf: Buffer, start: number, len: number): bigint => {
  if (len === 8) return read64BE(buf, start);
  const tail = len & 7;
  const end = start + len;

  let result = tail === 0 ? 0n : readTailBE(buf, start, tail);
  for (let offset = start + tail; offset < end; offset += 8) {
    result = (result << 64n) + read64BE(buf, offset);
  }
  return result;
};

// From 16 bytes, formatting the value as hex and letting Buffer decode it
// natively beats shifting a BigInt per word: about 2x at 32 bytes, and the
// shift loop grows quadratically with width. The browser build's Buffer
// polyfill decodes hex in JS, so it keeps the word loop.
const HEX_WRITE_MIN_WIDTH = 16;
const NATIVE_STACK_WIDTH = 256;
const SMALL_HEX_MAX_WIDTH = 256;
const SMALL_HEX_VALUE_LIMIT = 1n << BigInt(SMALL_HEX_MAX_WIDTH * 8);
const useHexWrites = !IS_BROWSER;

const writeHexAt = (num: bigint, target: Buffer, start: number, width: number, bigEndian: boolean): void => {
  // Keep the short path for common widths. Bound the amount of hex it may
  // produce even when a caller supplies a much larger unsigned value.
  if (width <= SMALL_HEX_MAX_WIDTH && num >= 0n && num < SMALL_HEX_VALUE_LIMIT) {
    const digits = width * 2;
    let hex = num.toString(16);
    if (hex.length > digits) hex = hex.slice(-digits);
    else if (hex.length < digits) hex = hex.padStart(digits, "0");
    target.write(hex, start, width, "hex");
    if (!bigEndian) {
      if (start === 0 && width === target.length) target.reverse();
      else target.subarray(start, start + width).reverse();
    }
    return;
  }

  const negative = num < 0n;
  const bits = BigInt.asUintN(width * 8, negative ? ~num : num);
  const pad = negative ? 0xff : 0;
  if (bits === 0n) {
    target.fill(pad, start, start + width);
    return;
  }

  let hex = bits.toString(16);
  if (hex.length & 1) hex = "0" + hex;
  const length = hex.length / 2;
  const payload = bigEndian ? start + width - length : start;
  const end = payload + length;
  target.write(hex, payload, length, "hex");
  if (negative) {
    for (let i = payload; i < end; i++) target[i] ^= 0xff;
  }
  if (bigEndian) {
    if (payload > start) target.fill(pad, start, payload);
  } else {
    if (payload === 0 && end === target.length) target.reverse();
    else if (length > 1) target.subarray(payload, end).reverse();
    if (end < start + width) target.fill(pad, end, start + width);
  }
};

const writeLEAt = (num: bigint, target: Buffer, start: number, width: number): void => {
  if (useHexWrites && width >= HEX_WRITE_MIN_WIDTH) {
    writeHexAt(num, target, start, width, false);
    return;
  }
  let remaining = num;
  let offset = start;
  const end = start + width;

  const limit = start + width - (width % 8);
  for (; offset < limit; offset += 8) {
    if (remaining === 0n || remaining === -1n) {
      target.fill(remaining === 0n ? 0 : 0xff, offset, end);
      return;
    }
    write64LE(target, offset, remaining & 0xffffffffffffffffn);
    remaining >>= 64n;
  }

  for (; offset < end; offset++) {
    target[offset] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
};

const writeBEAt = (num: bigint, target: Buffer, start: number, width: number): void => {
  if (useHexWrites && width >= HEX_WRITE_MIN_WIDTH) {
    writeHexAt(num, target, start, width, true);
    return;
  }
  let remaining = num;
  let offset = start + width;

  const limit = start + (width & ~7);
  while (offset > limit) {
    offset--;
    target[offset] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }

  for (; offset > start; offset -= 8) {
    if (remaining === 0n || remaining === -1n) {
      target.fill(remaining === 0n ? 0 : 0xff, start, offset);
      return;
    }
    write64BE(target, offset - 8, remaining & 0xffffffffffffffffn);
    remaining >>= 64n;
  }
};

const bufferToBigIntLE = (buf: Buffer): bigint => readLEAt(buf, 0, buf.length);
const bufferToBigIntBE = (buf: Buffer): bigint => readBEAt(buf, 0, buf.length);

const writeBigIntToBufferLE = (num: bigint, target: Buffer): Buffer => {
  writeLEAt(num, target, 0, target.length);
  return target;
};

const writeBigIntToBufferBE = (num: bigint, target: Buffer): Buffer => {
  writeBEAt(num, target, 0, target.length);
  return target;
};

const byteLengthFromBigint = (value: bigint): number => {
  if (value === 0n) return 1;
  let tmp = value;
  let bytes = 0;
  while (tmp > 0n) {
    bytes++;
    tmp >>= 8n;
  }
  return bytes;
};

// Hard ceiling on width to prevent DoS / OOM from a hostile or buggy caller.
// 2^28 = 256 MiB - well above any legitimate bigint serialization use
// (RSA-16384 is 2 KiB, post-quantum schemes top out in the low tens of KiB).
const MAX_WIDTH = 1 << 28;

const assertWidth = (width: number, fnName: string): void => {
  if (!Number.isInteger(width) || width < 0) {
    throw new RangeError(`${fnName} width must be a non-negative integer`);
  }
  if (width > MAX_WIDTH) {
    throw new RangeError(
      `${fnName} width ${width} exceeds maximum ${MAX_WIDTH}`,
    );
  }
};

const toBufferInput = (input: ByteInput, fn = "bigint-buffer"): Buffer =>
  toByteBuffer(input, fn);

const jsConverter: ConverterInterface = {
  toBigInt: (buf: Buffer, bigEndian = true) =>
    bigEndian ? bufferToBigIntBE(buf) : bufferToBigIntLE(buf),
  fromBigInt: (num: bigint, buf: Buffer, bigEndian = true) =>
    bigEndian
      ? writeBigIntToBufferBE(num, buf)
      : writeBigIntToBufferLE(num, buf),
};

let converter: ConverterInterface = jsConverter;
export let isNative = false;

if (!IS_BROWSER) {
  const nativeConverter = loadNative();
  if (nativeConverter !== undefined) {
    converter = nativeConverter;
    isNative = true;
  }
}

/**
 * Convert a little-endian buffer into a BigInt.
 * @param buf The little-endian buffer to convert
 * @returns A BigInt with the little-endian representation of buf.
 */
export function toBigIntLE(buf: ByteInput): bigint {
  return converter.toBigInt(toBufferInput(buf, "toBigIntLE"), false);
}

export function validateBigIntBuffer(): boolean {
  try {
    const test = toBigIntLE(Buffer.from([0x01, 0x00]));
    return test === BigInt(1);
  } catch {
    return false;
  }
}

/**
 * Convert a big-endian buffer into a BigInt
 * @param buf The big-endian buffer to convert.
 * @returns A BigInt with the big-endian representation of buf.
 */
export function toBigIntBE(buf: ByteInput): bigint {
  return converter.toBigInt(toBufferInput(buf, "toBigIntBE"), true);
}

/**
 * Convert a BigInt to a little-endian buffer.
 * @param num   The BigInt to convert.
 * @param width The number of bytes that the resulting buffer should be.
 * @returns A little-endian buffer representation of num.
 */
export function toBufferLE(num: bigint, width: number): Buffer {
  assertWidth(width, "toBufferLE");
  assertUnsignedBigInt(num, "toBufferLE", "toSignedBufferLE");
  const target = width === 0 ? Buffer.alloc(0) : Buffer.allocUnsafe(width);
  return converter.fromBigInt(num, target, false);
}

/**
 * Convert a BigInt to a big-endian buffer.
 * @param num   The BigInt to convert.
 * @param width The number of bytes that the resulting buffer should be.
 * @returns A big-endian buffer representation of num.
 */
export function toBufferBE(num: bigint, width: number): Buffer {
  assertWidth(width, "toBufferBE");
  assertUnsignedBigInt(num, "toBufferBE", "toSignedBufferBE");
  const target = width === 0 ? Buffer.alloc(0) : Buffer.allocUnsafe(width);
  return converter.fromBigInt(num, target, true);
}

function writeInto(
  num: bigint,
  width: number,
  target: ByteInput,
  offset: number,
  bigEndian: boolean,
  fnName: string,
): number {
  assertWidth(width, fnName);
  assertUnsignedBigInt(num, fnName);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError(`${fnName}: offset must be a non-negative integer`);
  }
  const bytes = toByteBuffer(target, fnName);
  if (offset + width > bytes.length) {
    throw new RangeError(
      `${fnName}: write of ${width} bytes at offset ${offset} exceeds target length ${bytes.length}`,
    );
  }
  if (width === 0) return 0;

  if (isNative) {
    converter.fromBigInt(num, bytes.subarray(offset, offset + width), bigEndian);
  } else {
    const write = bigEndian ? writeBEAt : writeLEAt;
    write(num, bytes, offset, width);
  }
  return width;
}

/**
 * Write a BigInt into an existing buffer using big-endian encoding, starting at `offset`.
 * Reuses the target's storage. Returns the number of bytes written.
 */
export function toBufferBEInto(
  num: bigint,
  width: number,
  target: ByteInput,
  offset: number = 0,
): number {
  return writeInto(num, width, target, offset, true, "toBufferBEInto");
}

/**
 * Write a BigInt into an existing buffer using little-endian encoding, starting at `offset`.
 * Reuses the target's storage. Returns the number of bytes written.
 */
export function toBufferLEInto(
  num: bigint,
  width: number,
  target: ByteInput,
  offset: number = 0,
): number {
  return writeInto(num, width, target, offset, false, "toBufferLEInto");
}

function readSigned(input: ByteInput, bigEndian: boolean): bigint {
  const buf = toBufferInput(input);
  if (buf.length === 0) throw new RangeError("Signed input must contain at least one byte");
  return BigInt.asIntN(buf.length * 8, converter.toBigInt(buf, bigEndian));
}

function writeSigned(num: bigint, width: number, bigEndian: boolean): Buffer {
  assertWidth(width, "Signed integer");
  if (width === 0) throw new RangeError("Signed width must be at least one byte");
  if (typeof num !== "bigint") throw new TypeError("Expected a bigint");
  if (BigInt.asIntN(width * 8, num) !== num) {
    throw new RangeError(`Signed integer does not fit in ${width} bytes`);
  }
  const target = Buffer.allocUnsafe(width);
  // Keep native sign conversion within the addon's stack staging capacity.
  // Wider negative values can sign-extend directly into the output in JS.
  if (num < 0n) {
    if (width <= NATIVE_STACK_WIDTH) {
      return converter.fromBigInt(BigInt.asUintN(width * 8, num), target, bigEndian);
    }
    return jsConverter.fromBigInt(num, target, bigEndian);
  }
  return converter.fromBigInt(num, target, bigEndian);
}

/** Read a big-endian two's-complement integer. */
export function toSignedBigIntBE(input: ByteInput): bigint {
  return readSigned(input, true);
}

/** Read a little-endian two's-complement integer. */
export function toSignedBigIntLE(input: ByteInput): bigint {
  return readSigned(input, false);
}

/** Write a big-endian two's-complement integer, rejecting overflow. */
export function toSignedBufferBE(num: bigint, width: number): Buffer {
  return writeSigned(num, width, true);
}

/** Write a little-endian two's-complement integer, rejecting overflow. */
export function toSignedBufferLE(num: bigint, width: number): Buffer {
  return writeSigned(num, width, false);
}

function unsignedPreset(width: number) {
  function read(input: ByteInput, bigEndian: boolean): bigint {
    const buf = toBufferInput(input);
    if (buf.length !== width) throw new RangeError(`Expected exactly ${width} bytes`);
    return converter.toBigInt(buf, bigEndian);
  }

  function write(num: bigint, bigEndian: boolean): Buffer {
    if (typeof num !== "bigint") throw new TypeError("Expected a bigint");
    if (BigInt.asUintN(width * 8, num) !== num) {
      throw new RangeError(`Unsigned integer does not fit in ${width} bytes`);
    }
    return converter.fromBigInt(num, Buffer.allocUnsafe(width), bigEndian);
  }

  return {
    readBE: (input: ByteInput) => read(input, true),
    readLE: (input: ByteInput) => read(input, false),
    writeBE: (num: bigint) => write(num, true),
    writeLE: (num: bigint) => write(num, false),
  };
}

export const {
  readBE: toU64BE,
  readLE: toU64LE,
  writeBE: u64ToBufferBE,
  writeLE: u64ToBufferLE,
} = unsignedPreset(8);
export const {
  readBE: toU128BE,
  readLE: toU128LE,
  writeBE: u128ToBufferBE,
  writeLE: u128ToBufferLE,
} = unsignedPreset(16);
export const {
  readBE: toU256BE,
  readLE: toU256LE,
  writeBE: u256ToBufferBE,
  writeLE: u256ToBufferLE,
} = unsignedPreset(32);
export const {
  readBE: toU512BE,
  readLE: toU512LE,
  writeBE: u512ToBufferBE,
  writeLE: u512ToBufferLE,
} = unsignedPreset(64);

// ========== Fixed-stride batches ==========

export interface BatchReadOptions {
  /** Bytes per record (1 or more). */
  width: number;
  /** Records to read. Defaults to as many whole records as fit after `offset`. */
  count?: number;
  /** Byte offset of the first record (default 0). */
  offset?: number;
  /** Bytes from the start of one record to the next (default `width`, minimum `width`). */
  stride?: number;
}

export interface BatchWriteOptions {
  /** Bytes per record (1 or more). */
  width: number;
  /** Byte offset of the first record (default 0). */
  offset?: number;
  /** Bytes from the start of one record to the next (default `width`, minimum `width`). */
  stride?: number;
}

interface BatchLayout {
  width: number;
  offset: number;
  stride: number;
  count: number;
}

function resolveBatchLayout(
  fn: string,
  available: number,
  options: BatchReadOptions,
  count?: number,
): BatchLayout {
  if (options === null || typeof options !== "object") {
    throw new TypeError(`${fn}: options with a width are required`);
  }
  const { width, offset = 0, stride = width } = options;
  assertWidth(width, fn);
  if (width === 0) throw new RangeError(`${fn}: width must be at least 1`);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError(`${fn}: offset must be a non-negative integer`);
  }
  if (!Number.isSafeInteger(stride) || stride < width) {
    throw new RangeError(`${fn}: stride must be an integer no smaller than width`);
  }
  if (offset > available) {
    throw new RangeError(`${fn}: offset ${offset} exceeds length ${available}`);
  }
  const fit = available - offset < width ? 0 : Math.floor((available - offset - width) / stride) + 1;
  const records = count ?? options.count ?? fit;
  if (!Number.isSafeInteger(records) || records < 0) {
    throw new RangeError(`${fn}: count must be a non-negative integer`);
  }
  if (records > fit) {
    throw new RangeError(
      `${fn}: ${records} records of ${width} bytes (stride ${stride}) at offset ${offset} exceed length ${available}`,
    );
  }
  return { width, offset, stride, count: records };
}

// Measured on bench/batch.bench.ts: up to one 64-bit word, the positional JS
// readers/writers beat a per-record N-API call; above that the native addon wins.
const NATIVE_BATCH_MIN_WIDTH = 9;

const useNativeForBatch = (width: number): boolean =>
  isNative && width >= NATIVE_BATCH_MIN_WIDTH;

function readBatch(input: ByteInput, options: BatchReadOptions, bigEndian: boolean, fn: string): bigint[] {
  const buf = toBufferInput(input);
  const { width, offset, stride, count } = resolveBatchLayout(fn, buf.length, options);
  const out = new Array<bigint>(count);
  if (useNativeForBatch(width)) {
    for (let i = 0, pos = offset; i < count; i++, pos += stride) {
      out[i] = converter.toBigInt(buf.subarray(pos, pos + width), bigEndian);
    }
    return out;
  }
  const read = bigEndian ? readBEAt : readLEAt;
  for (let i = 0, pos = offset; i < count; i++, pos += stride) {
    out[i] = read(buf, pos, width);
  }
  return out;
}

function batchValueCount(values: ArrayLike<bigint>, fn: string): number {
  const count = values?.length;
  if (values === null || typeof values !== "object" || !Number.isSafeInteger(count) || count < 0) {
    throw new TypeError(`${fn}: values must be an array of bigints`);
  }
  return count;
}

function checkedBatchValues(values: ArrayLike<bigint>, { count, width }: BatchLayout, fn: string): bigint[] {
  const checked = new Array<bigint>(count);
  const bits = BigInt(width * 8);
  for (let i = 0; i < count; i++) {
    const value = values[i];
    if (typeof value !== "bigint") {
      throw new TypeError(`${fn}: values[${i}] is not a bigint`);
    }
    // `value >> bits` stays cheap even for huge widths, unlike building 2^bits.
    if (value < 0n || value >> bits !== 0n) {
      throw new RangeError(`${fn}: values[${i}] does not fit in ${width} unsigned bytes`);
    }
    checked[i] = value;
  }
  return checked;
}

function writeBatch(
  values: bigint[],
  target: Buffer,
  layout: BatchLayout,
  bigEndian: boolean,
): number {
  const { width, offset, stride, count } = layout;
  if (useNativeForBatch(width)) {
    for (let i = 0, pos = offset; i < count; i++, pos += stride) {
      converter.fromBigInt(values[i], target.subarray(pos, pos + width), bigEndian);
    }
    return count === 0 ? 0 : (count - 1) * stride + width;
  }
  const write = bigEndian ? writeBEAt : writeLEAt;
  for (let i = 0, pos = offset; i < count; i++, pos += stride) {
    write(values[i], target, pos, width);
  }
  return count === 0 ? 0 : (count - 1) * stride + width;
}

function writeBatchInto(
  values: ArrayLike<bigint>,
  target: ByteInput,
  options: BatchWriteOptions,
  bigEndian: boolean,
  fn: string,
): number {
  const buf = toBufferInput(target);
  const available = buf.length;
  const layout = resolveBatchLayout(fn, available, options, batchValueCount(values, fn));
  const checked = checkedBatchValues(values, layout, fn);
  if (buf.length !== available) {
    throw new RangeError(`${fn}: target length changed during validation`);
  }
  return writeBatch(checked, buf, layout, bigEndian);
}

function writeBatchAlloc(values: ArrayLike<bigint>, width: number, bigEndian: boolean, fn: string): Buffer {
  assertWidth(width, fn);
  if (width === 0) throw new RangeError(`${fn}: width must be at least 1`);
  const count = batchValueCount(values, fn);
  const total = count * width;
  if (total > MAX_WIDTH) {
    throw new RangeError(`${fn}: output of ${total} bytes exceeds maximum ${MAX_WIDTH}`);
  }
  const layout = { width, offset: 0, stride: width, count };
  const checked = checkedBatchValues(values, layout, fn);
  const out = Buffer.allocUnsafe(total);
  writeBatch(checked, out, layout, bigEndian);
  return out;
}

/**
 * Read `count` big-endian unsigned records of `width` bytes, `stride` bytes
 * apart, starting at `offset`. Throws before reading if any record would
 * extend past the input.
 */
export function toBigIntBEBatch(input: ByteInput, options: BatchReadOptions): bigint[] {
  return readBatch(input, options, true, "toBigIntBEBatch");
}

/** Little-endian counterpart of {@link toBigIntBEBatch}. */
export function toBigIntLEBatch(input: ByteInput, options: BatchReadOptions): bigint[] {
  return readBatch(input, options, false, "toBigIntLEBatch");
}

/**
 * Write each value as a big-endian unsigned record of `width` bytes into
 * `target`, `stride` bytes apart, starting at `offset`. Every value and the
 * whole layout are validated before any byte is written; bytes between
 * records are left untouched. Returns the number of bytes spanned from
 * `offset` to the end of the last record.
 */
export function toBufferBEBatchInto(
  values: ArrayLike<bigint>,
  target: ByteInput,
  options: BatchWriteOptions,
): number {
  return writeBatchInto(values, target, options, true, "toBufferBEBatchInto");
}

/** Little-endian counterpart of {@link toBufferBEBatchInto}. */
export function toBufferLEBatchInto(
  values: ArrayLike<bigint>,
  target: ByteInput,
  options: BatchWriteOptions,
): number {
  return writeBatchInto(values, target, options, false, "toBufferLEBatchInto");
}

/** Pack values as contiguous big-endian records of `width` bytes in a new Buffer. */
export function toBufferBEBatch(values: ArrayLike<bigint>, width: number): Buffer {
  return writeBatchAlloc(values, width, true, "toBufferBEBatch");
}

/** Pack values as contiguous little-endian records of `width` bytes in a new Buffer. */
export function toBufferLEBatch(values: ArrayLike<bigint>, width: number): Buffer {
  return writeBatchAlloc(values, width, false, "toBufferLEBatch");
}

// ========== Conversion Utilities ==========

/**
 * Convert a bigint to a Buffer with automatic sizing.
 * Uses big-endian encoding and calculates the minimum buffer size needed.
 * @param num The bigint to convert
 * @returns A big-endian Buffer representation
 */
export function bigintToBuf(num: bigint): Buffer {
  if (num < BigInt(0)) {
    throw new Error("bigintToBuf: negative bigint values are not supported");
  }
  const width = byteLengthFromBigint(num);
  return toBufferBE(num, width);
}

/**
 * Convert a Buffer to a bigint.
 * Assumes big-endian encoding.
 * @param buf The buffer to convert
 * @returns A bigint representation of the buffer
 */
export function bufToBigint(buf: ByteInput): bigint {
  return toBigIntBE(buf);
}

/**
 * Convert a bigint to a hexadecimal string.
 * @param num The bigint to convert
 * @returns A hexadecimal string (without '0x' prefix)
 */
export function bigintToHex(num: bigint): string {
  if (num < BigInt(0)) {
    throw new Error("bigintToHex: negative bigint values are not supported");
  }
  const hex = num.toString(16);
  // Ensure even length for proper byte representation
  return hex.length % 2 === 0 ? hex : "0" + hex;
}

/**
 * Convert a hexadecimal string to a bigint.
 * @param hex The hexadecimal string (with or without '0x' prefix)
 * @returns A bigint representation
 */
export function hexToBigint(hex: string): bigint {
  // Remove '0x' prefix if present
  const cleanHex = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (cleanHex.length === 0) {
    return BigInt(0);
  }
  return BigInt(`0x${cleanHex}`);
}

/**
 * Convert a bigint to a decimal text string.
 * @param num The bigint to convert
 * @returns A decimal string representation
 */
export function bigintToText(num: bigint): string {
  return num.toString(10);
}

/**
 * Convert a decimal text string to a bigint.
 * @param text The decimal string to convert
 * @returns A bigint representation
 */
export function textToBigint(text: string): bigint {
  if (!text?.trim()) {
    throw new Error("textToBigint: input string cannot be empty");
  }
  try {
    return BigInt(text);
  } catch (e) {
    throw new Error(
      `textToBigint: invalid decimal string "${text}" ${e instanceof Error ? e.message : String(e)}`
    );
  }
}

/**
 * Convert a bigint to a base64 string.
 * @param num The bigint to convert
 * @returns A base64 string representation
 */
export function bigintToBase64(num: bigint): string {
  if (num < BigInt(0)) {
    throw new Error("bigintToBase64: negative bigint values are not supported");
  }
  const buf = bigintToBuf(num);
  return buf.toString("base64");
}

/**
 * Convert a base64 string to a bigint.
 * @param base64 The base64 string to convert
 * @returns A bigint representation
 */
export function base64ToBigint(base64: string): bigint {
  if (!base64?.trim()) {
    throw new Error("base64ToBigint: input string cannot be empty");
  }
  const normalized = normalizeBase64(base64.trim());
  if (normalized === undefined) {
    throw new Error("base64ToBigint: invalid base64 string format");
  }
  const buf = Buffer.from(normalized, "base64");
  return bufToBigint(buf);
}

