// Fixed-point helpers: pure BigInt/string code with no native dependency.
import { bigintToHex, hexToBigint } from "./hex.js";
export const FIXED_POINT_DECIMALS = 9;
export const FIXED_POINT_PATTERN = /^-?0x[0-9a-f]+$/i;
export const ZERO_FIXED_POINT: string = "0x0";

const normalizeHex = (value: string): string =>
  value.startsWith("0x") || value.startsWith("0X") ? value : `0x${value}`;

export const toHexString = (value: bigint): string => {
  if (value === 0n) {
    return ZERO_FIXED_POINT;
  }
  const isNegative = value < 0n;
  const absValue = isNegative ? -value : value;
  const hexValue = bigintToHex(absValue);
  return `${isNegative ? "-" : ""}0x${hexValue}`;
};

export const toBigIntValue = (value?: string): bigint => {
  if (!value) {
    return 0n;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return 0n;
  }
  const isNegative = trimmed.startsWith("-");
  const body = isNegative ? trimmed.slice(1) : trimmed;
  const normalized = normalizeHex(body);
  const bigValue = hexToBigint(normalized);
  return isNegative ? -bigValue : bigValue;
};

export function toFixedPoint(
  value: number,
  decimals: number = FIXED_POINT_DECIMALS
): string {
  if (!Number.isFinite(value)) {
    return ZERO_FIXED_POINT;
  }
  const scale = 10n ** BigInt(decimals);
  const scaled = BigInt(Math.round(value * Number(scale)));
  return toHexString(scaled);
}

export function fromFixedPoint(value?: string, decimals: number = 9): number {
  if (!value) return 0;
  const trimmed = value.trim();
  if (trimmed.length === 0) return 0;
  const isNegative = trimmed.startsWith('-');
  const body = isNegative ? trimmed.slice(1) : trimmed;
  const bigValue = isNegative ? -BigInt(body) : BigInt(body);
  const scale = 10 ** decimals;
  return Number(bigValue) / scale;
}


export function addFixedPoint(a: string, b: string): string {
  return toHexString(toBigIntValue(a) + toBigIntValue(b));
}

export function subtractFixedPoint(a: string, b: string): string {
  return toHexString(toBigIntValue(a) - toBigIntValue(b));
}

export function averageFixedPoint(values: string[]): string {
  if (values.length === 0) {
    return ZERO_FIXED_POINT;
  }
  const sum = values.reduce((acc, value) => acc + toBigIntValue(value), 0n);
  return toHexString(sum / BigInt(values.length));
}

export function compareFixedPoint(a: string, b: string): number {
  const diff = toBigIntValue(a) - toBigIntValue(b);
  if (diff === 0n) {
    return 0;
  }
  return diff > 0n ? 1 : -1;
}

export function fixedPointToBigInt(value?: string): bigint {
  return toBigIntValue(value);
}
