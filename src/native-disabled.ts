// Build-time replacement for ./converter.ts in the `@gsknnft/bigint-buffer/js`
// entry. It keeps the native loader, `bindings`, `node-gyp-build`, and every
// `require`/`dlopen` path out of that bundle entirely.
import type { Buffer } from "buffer";

export interface ConverterInterface {
  toBigInt: (buf: Buffer, bigEndian?: boolean) => bigint;
  fromBigInt: (num: bigint, buf: Buffer, bigEndian?: boolean) => Buffer;
}

export const IS_BROWSER = false;

export function loadNative(): ConverterInterface | undefined {
  return undefined;
}
