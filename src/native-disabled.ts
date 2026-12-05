// Build-time replacement for the native loader in browser and /js bundles.
import type { Buffer } from "buffer";

export interface ConverterInterface {
  toBigInt: (buf: Buffer, bigEndian?: boolean) => bigint;
  fromBigInt: (num: bigint, buf: Buffer, bigEndian?: boolean) => Buffer;
}

declare const __BIGINT_BUFFER_BROWSER__: boolean;
export const IS_BROWSER = __BIGINT_BUFFER_BROWSER__;

export function loadNative(): ConverterInterface | undefined {
  return undefined;
}
