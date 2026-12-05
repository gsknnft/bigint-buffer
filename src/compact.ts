import { Buffer } from "buffer";
import { toByteBuffer, type ByteInput } from "./bytes.js";

/**
 * Bitcoin CompactSize and SCALE compact integers. Both are length-prefixed
 * little-endian formats, unrelated to LEB128. Readers accept only the
 * shortest (canonical) encoding of each value, as Bitcoin Core and
 * parity-scale-codec do, so every value has exactly one encoding.
 */

export interface CompactReadResult {
  value: bigint;
  /** Number of bytes consumed from `offset`. */
  bytesRead: number;
}

const U16_LIMIT = 0x1_0000n;
const U32_LIMIT = 0x1_0000_0000n;
const U64_LIMIT = 1n << 64n;
const U64_MASK = U64_LIMIT - 1n;

const assertOffset = (offset: number, fn: string): void => {
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError(`${fn}: offset must be a non-negative integer`);
  }
};

const assertAvailable = (buf: Buffer, offset: number, needed: number, fn: string): void => {
  if (offset + needed > buf.length) {
    throw new RangeError(
      `${fn}: truncated input; need ${needed} bytes at offset ${offset}, have ${Math.max(0, buf.length - offset)}`,
    );
  }
};

function assertValue(value: unknown, fn: string): asserts value is bigint {
  if (typeof value !== "bigint") throw new TypeError(`${fn}: expected a bigint`);
  if (value < 0n) throw new RangeError(`${fn}: value must be non-negative`);
}

const assertRoom = (target: Buffer, offset: number, length: number, fn: string): void => {
  assertOffset(offset, fn);
  if (offset + length > target.length) {
    throw new RangeError(
      `${fn}: write of ${length} bytes at offset ${offset} exceeds target length ${target.length}`,
    );
  }
};

const byteLength = (value: bigint): number =>
  value === 0n ? 0 : Math.ceil(value.toString(16).length / 2);

// ========== Bitcoin CompactSize ==========
//
//   value < 0xfd            1 byte:  value
//   value <= 0xffff         3 bytes: 0xfd, uint16 LE
//   value <= 0xffffffff     5 bytes: 0xfe, uint32 LE
//   value <  2^64           9 bytes: 0xff, uint64 LE
//
// The full uint64 range is accepted. Bitcoin Core additionally caps vector
// sizes (MAX_SIZE, 32 MiB); apply such protocol limits at the caller.

/** Number of bytes the CompactSize encoding of `value` uses. */
export function compactSizeByteLength(value: bigint): number {
  assertValue(value, "compactSizeByteLength");
  if (value < 0xfdn) return 1;
  if (value < U16_LIMIT) return 3;
  if (value < U32_LIMIT) return 5;
  if (value < U64_LIMIT) return 9;
  throw new RangeError("compactSizeByteLength: value exceeds 64 bits");
}

/** Decode a Bitcoin CompactSize integer starting at `offset`. */
export function readCompactSize(input: ByteInput, offset: number = 0): CompactReadResult {
  const fn = "readCompactSize";
  const buf = toByteBuffer(input, fn);
  assertOffset(offset, fn);
  assertAvailable(buf, offset, 1, fn);
  const marker = buf[offset];
  if (marker < 0xfd) return { value: BigInt(marker), bytesRead: 1 };

  let value: bigint;
  let min: bigint;
  let bytesRead: number;
  if (marker === 0xfd) {
    assertAvailable(buf, offset, 3, fn);
    value = BigInt(buf.readUInt16LE(offset + 1));
    min = 0xfdn;
    bytesRead = 3;
  } else if (marker === 0xfe) {
    assertAvailable(buf, offset, 5, fn);
    value = BigInt(buf.readUInt32LE(offset + 1));
    min = U16_LIMIT;
    bytesRead = 5;
  } else {
    assertAvailable(buf, offset, 9, fn);
    value = buf.readBigUInt64LE(offset + 1);
    min = U32_LIMIT;
    bytesRead = 9;
  }
  if (value < min) {
    throw new RangeError(`${fn}: non-canonical encoding (${value} fits in a shorter form)`);
  }
  return { value, bytesRead };
}

/**
 * Write the CompactSize encoding of `value` into `target` at `offset`.
 * Nothing is written if it does not fit. Returns bytes written.
 */
export function writeCompactSizeInto(
  value: bigint,
  target: ByteInput,
  offset: number = 0,
): number {
  const fn = "writeCompactSizeInto";
  const length = compactSizeByteLength(value);
  const buf = toByteBuffer(target, fn);
  assertRoom(buf, offset, length, fn);
  writeCompactSize(value, buf, offset, length);
  return length;
}

function writeCompactSize(value: bigint, buf: Buffer, offset: number, length: number): void {
  switch (length) {
    case 1:
      buf[offset] = Number(value);
      break;
    case 3:
      buf[offset] = 0xfd;
      buf.writeUInt16LE(Number(value), offset + 1);
      break;
    case 5:
      buf[offset] = 0xfe;
      buf.writeUInt32LE(Number(value), offset + 1);
      break;
    default:
      buf[offset] = 0xff;
      buf.writeBigUInt64LE(value, offset + 1);
  }
}

/** Encode `value` as a CompactSize integer in a new Buffer. */
export function encodeCompactSize(value: bigint): Buffer {
  const length = compactSizeByteLength(value);
  const out = Buffer.allocUnsafe(length);
  writeCompactSize(value, out, 0, length);
  return out;
}

// ========== SCALE compact ==========
//
// The low two bits of the first byte select the mode:
//   0b00  single byte     value < 2^6       (value << 2)
//   0b01  two bytes       value < 2^14      (value << 2 | 1) as uint16 LE
//   0b10  four bytes      value < 2^30      (value << 2 | 2) as uint32 LE
//   0b11  big integer     value < 2^536     prefix ((n - 4) << 2 | 3), then n
//                                           bytes LE, 4 <= n <= 67
// At most 67 payload bytes plus the prefix: 68 bytes on the wire.

const SCALE_SINGLE_LIMIT = 1n << 6n;
const SCALE_TWO_LIMIT = 1n << 14n;
const SCALE_FOUR_LIMIT = 1n << 30n;
const SCALE_MAX_PAYLOAD = 67;
const SCALE_LIMIT = 1n << BigInt(SCALE_MAX_PAYLOAD * 8);

/** Number of bytes the SCALE compact encoding of `value` uses. */
export function scaleCompactByteLength(value: bigint): number {
  assertValue(value, "scaleCompactByteLength");
  if (value < SCALE_SINGLE_LIMIT) return 1;
  if (value < SCALE_TWO_LIMIT) return 2;
  if (value < SCALE_FOUR_LIMIT) return 4;
  if (value < SCALE_LIMIT) return 1 + Math.max(4, byteLength(value));
  throw new RangeError(`scaleCompactByteLength: value exceeds ${SCALE_MAX_PAYLOAD * 8} bits`);
}

/** Decode a SCALE compact integer starting at `offset`. */
export function readScaleCompact(input: ByteInput, offset: number = 0): CompactReadResult {
  const fn = "readScaleCompact";
  const buf = toByteBuffer(input, fn);
  assertOffset(offset, fn);
  assertAvailable(buf, offset, 1, fn);
  const prefix = buf[offset];
  switch (prefix & 0b11) {
    case 0b00:
      return { value: BigInt(prefix >> 2), bytesRead: 1 };
    case 0b01: {
      assertAvailable(buf, offset, 2, fn);
      const value = BigInt(buf.readUInt16LE(offset) >> 2);
      if (value < SCALE_SINGLE_LIMIT) {
        throw new RangeError(`${fn}: non-canonical encoding (${value} fits in single-byte mode)`);
      }
      return { value, bytesRead: 2 };
    }
    case 0b10: {
      assertAvailable(buf, offset, 4, fn);
      const value = BigInt(buf.readUInt32LE(offset) >>> 2);
      if (value < SCALE_TWO_LIMIT) {
        throw new RangeError(`${fn}: non-canonical encoding (${value} fits in two-byte mode)`);
      }
      return { value, bytesRead: 4 };
    }
    default: {
      const length = (prefix >> 2) + 4;
      assertAvailable(buf, offset, 1 + length, fn);
      if (buf[offset + length] === 0) {
        throw new RangeError(`${fn}: non-canonical encoding (redundant high zero byte)`);
      }
      const value = readScalePayload(buf, offset + 1, length);
      if (value < SCALE_FOUR_LIMIT) {
        throw new RangeError(`${fn}: non-canonical encoding (${value} fits in four-byte mode)`);
      }
      return { value, bytesRead: 1 + length };
    }
  }
}

function readScalePayload(buf: Buffer, start: number, length: number): bigint {
  if (length === 8) return buf.readBigUInt64LE(start);
  let value = 0n;
  let end = start + length;
  for (; end - start >= 8; end -= 8) {
    value = (value << 64n) | buf.readBigUInt64LE(end - 8);
  }
  while (end > start) {
    value = (value << 8n) | BigInt(buf[--end]);
  }
  return value;
}

/**
 * Write the SCALE compact encoding of `value` into `target` at `offset`.
 * Nothing is written if it does not fit. Returns bytes written.
 */
export function writeScaleCompactInto(
  value: bigint,
  target: ByteInput,
  offset: number = 0,
): number {
  const fn = "writeScaleCompactInto";
  const length = scaleCompactByteLength(value);
  const buf = toByteBuffer(target, fn);
  assertRoom(buf, offset, length, fn);
  writeScaleCompact(value, buf, offset, length);
  return length;
}

function writeScaleCompact(value: bigint, buf: Buffer, offset: number, length: number): void {
  switch (length) {
    case 1:
      buf[offset] = Number(value) << 2;
      break;
    case 2:
      buf.writeUInt16LE((Number(value) << 2) | 0b01, offset);
      break;
    case 4:
      // value < 2^30, so value * 4 + 2 < 2^32 stays exact without bitwise ops.
      buf.writeUInt32LE(Number(value) * 4 + 0b10, offset);
      break;
    default: {
      const payload = length - 1;
      buf[offset] = ((payload - 4) << 2) | 0b11;
      let rest = value;
      let i = 1;
      for (; i + 7 <= payload; i += 8) {
        buf.writeBigUInt64LE(rest & U64_MASK, offset + i);
        rest >>= 64n;
      }
      for (; i <= payload; i++) {
        buf[offset + i] = Number(rest & 0xffn);
        rest >>= 8n;
      }
    }
  }
}

/** Encode `value` as a SCALE compact integer in a new Buffer. */
export function encodeScaleCompact(value: bigint): Buffer {
  const length = scaleCompactByteLength(value);
  const out = Buffer.allocUnsafe(length);
  writeScaleCompact(value, out, 0, length);
  return out;
}
