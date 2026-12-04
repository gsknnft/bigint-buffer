import { Buffer } from "buffer";

/**
 * LEB128 variable-length integers, as used by WebAssembly, DWARF, and
 * protobuf-style varints. This is NOT Bitcoin CompactSize or SCALE compact
 * encoding; those formats are incompatible.
 */

type ByteInput = Buffer | Uint8Array | ArrayBuffer;

export interface LEB128ReadOptions {
  /**
   * Largest accepted value, in bits (default 64). Reads reject encodings
   * longer than `ceil(maxBits / 7)` bytes and values that do not fit in
   * `maxBits` unsigned bits (or `maxBits` two's-complement bits for SLEB128).
   */
  maxBits?: number;
  /**
   * Accept redundant trailing groups such as `0x80 0x00` for 0 (default
   * false). Canonical-only decoding gives every value exactly one encoding,
   * which matters when encoded bytes are hashed or signed.
   */
  allowNonCanonical?: boolean;
}

export interface LEB128ReadResult {
  value: bigint;
  /** Number of bytes consumed from `offset`. */
  bytesRead: number;
}

const DEFAULT_MAX_BITS = 64;
// 2^20 bits = 128 KiB of payload; far above any real varint use.
const MAX_BITS_LIMIT = 1 << 20;
// Seven groups (49 bits) accumulate exactly in a double.
const NUMBER_GROUPS = 7;

const toBytes = (input: ByteInput): Uint8Array =>
  input instanceof Uint8Array ? input : new Uint8Array(input);

const resolveMaxBits = (maxBits: number | undefined, fn: string): number => {
  const bits = maxBits ?? DEFAULT_MAX_BITS;
  if (!Number.isInteger(bits) || bits < 1 || bits > MAX_BITS_LIMIT) {
    throw new RangeError(`${fn}: maxBits must be an integer from 1 to ${MAX_BITS_LIMIT}`);
  }
  return bits;
};

const assertOffset = (offset: number, fn: string): void => {
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError(`${fn}: offset must be a non-negative integer`);
  }
};

const bitLength = (value: bigint): number =>
  value === 0n ? 0 : value.toString(2).length;

function readGroups(
  bytes: Uint8Array,
  offset: number,
  maxBits: number,
  fn: string,
): { raw: bigint; bytesRead: number; last: number; previous: number } {
  assertOffset(offset, fn);
  const maxBytes = Math.ceil(maxBits / 7);
  let low = 0;
  let scale = 1;
  let high = 0n;
  let count = 0;
  let previous = 0;
  for (let i = offset; ; i++) {
    if (i >= bytes.length) {
      throw new RangeError(`${fn}: truncated input at offset ${offset}`);
    }
    if (count === maxBytes) {
      throw new RangeError(`${fn}: encoding exceeds ${maxBytes} bytes (maxBits ${maxBits})`);
    }
    const byte = bytes[i];
    const group = byte & 0x7f;
    if (count < NUMBER_GROUPS) {
      low += group * scale;
      scale *= 128;
    } else if (group !== 0) {
      high |= BigInt(group) << BigInt(7 * (count - NUMBER_GROUPS));
    }
    count++;
    if ((byte & 0x80) === 0) {
      const raw = count > NUMBER_GROUPS ? (high << 49n) | BigInt(low) : BigInt(low);
      return { raw, bytesRead: count, last: byte, previous };
    }
    previous = byte;
  }
}

/** Decode an unsigned LEB128 integer starting at `offset`. */
export function readULEB128(
  input: ByteInput,
  offset: number = 0,
  options: LEB128ReadOptions = {},
): LEB128ReadResult {
  const fn = "readULEB128";
  const maxBits = resolveMaxBits(options.maxBits, fn);
  const { raw, bytesRead, last } = readGroups(toBytes(input), offset, maxBits, fn);
  if (!options.allowNonCanonical && bytesRead > 1 && last === 0) {
    throw new RangeError(`${fn}: non-canonical encoding (redundant trailing zero group)`);
  }
  if (bitLength(raw) > maxBits) {
    throw new RangeError(`${fn}: value exceeds ${maxBits} bits`);
  }
  return { value: raw, bytesRead };
}

/** Decode a signed (two's-complement) LEB128 integer starting at `offset`. */
export function readSLEB128(
  input: ByteInput,
  offset: number = 0,
  options: LEB128ReadOptions = {},
): LEB128ReadResult {
  const fn = "readSLEB128";
  const maxBits = resolveMaxBits(options.maxBits, fn);
  const { raw, bytesRead, last, previous } = readGroups(toBytes(input), offset, maxBits, fn);
  if (
    !options.allowNonCanonical &&
    bytesRead > 1 &&
    ((last === 0x00 && (previous & 0x40) === 0) || (last === 0x7f && (previous & 0x40) !== 0))
  ) {
    throw new RangeError(`${fn}: non-canonical encoding (redundant sign-extension group)`);
  }
  const value = BigInt.asIntN(bytesRead * 7, raw);
  if (BigInt.asIntN(maxBits, value) !== value) {
    throw new RangeError(`${fn}: value exceeds ${maxBits}-bit signed range`);
  }
  return { value, bytesRead };
}

const assertBigInt = (value: unknown, fn: string): void => {
  if (typeof value !== "bigint") throw new TypeError(`${fn}: expected a bigint`);
};

/** Number of bytes the canonical unsigned LEB128 encoding of `value` uses. */
export function uleb128ByteLength(value: bigint): number {
  assertBigInt(value, "uleb128ByteLength");
  if (value < 0n) throw new RangeError("uleb128ByteLength: value must be non-negative");
  return Math.max(1, Math.ceil(bitLength(value) / 7));
}

/** Number of bytes the canonical signed LEB128 encoding of `value` uses. */
export function sleb128ByteLength(value: bigint): number {
  assertBigInt(value, "sleb128ByteLength");
  // One sign bit plus the magnitude bits of value (or of ~value when negative).
  return Math.ceil((bitLength(value < 0n ? ~value : value) + 1) / 7);
}

const assertRoom = (
  target: Uint8Array,
  offset: number,
  length: number,
  fn: string,
): void => {
  assertOffset(offset, fn);
  if (offset + length > target.length) {
    throw new RangeError(
      `${fn}: write of ${length} bytes at offset ${offset} exceeds target length ${target.length}`,
    );
  }
};

/**
 * Write the canonical unsigned LEB128 encoding of `value` into `target` at
 * `offset`. Nothing is written if it does not fit. Returns bytes written.
 */
export function writeULEB128Into(
  value: bigint,
  target: Buffer | Uint8Array,
  offset: number = 0,
): number {
  const fn = "writeULEB128Into";
  const length = uleb128ByteLength(value);
  assertRoom(target, offset, length, fn);
  if (value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    let n = Number(value);
    for (let i = 0; i < length - 1; i++) {
      target[offset + i] = (n % 128) | 0x80;
      n = Math.floor(n / 128);
    }
    target[offset + length - 1] = n;
    return length;
  }
  let rest = value;
  for (let i = 0; i < length - 1; i++) {
    target[offset + i] = Number(rest & 0x7fn) | 0x80;
    rest >>= 7n;
  }
  target[offset + length - 1] = Number(rest);
  return length;
}

/**
 * Write the canonical signed LEB128 encoding of `value` into `target` at
 * `offset`. Nothing is written if it does not fit. Returns bytes written.
 */
export function writeSLEB128Into(
  value: bigint,
  target: Buffer | Uint8Array,
  offset: number = 0,
): number {
  const fn = "writeSLEB128Into";
  const length = sleb128ByteLength(value);
  assertRoom(target, offset, length, fn);
  let rest = value;
  for (let i = 0; i < length - 1; i++) {
    target[offset + i] = Number(rest & 0x7fn) | 0x80;
    rest >>= 7n; // arithmetic shift keeps the sign
  }
  target[offset + length - 1] = Number(rest & 0x7fn);
  return length;
}

/** Encode `value` as canonical unsigned LEB128 in a new Buffer. */
export function encodeULEB128(value: bigint): Buffer {
  const out = Buffer.allocUnsafe(uleb128ByteLength(value));
  writeULEB128Into(value, out, 0);
  return out;
}

/** Encode `value` as canonical signed LEB128 in a new Buffer. */
export function encodeSLEB128(value: bigint): Buffer {
  const out = Buffer.allocUnsafe(sleb128ByteLength(value));
  writeSLEB128Into(value, out, 0);
  return out;
}
