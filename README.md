# @gsknnft/bigint-buffer

[![NPM Version](https://img.shields.io/npm/v/@gsknnft/bigint-buffer.svg?style=flat-square)](https://www.npmjs.com/package/@gsknnft/bigint-buffer)
[![Node Version](https://img.shields.io/node/v/@gsknnft/bigint-buffer.svg?style=flat-square)](https://nodejs.org)
[![Security Status](https://img.shields.io/badge/security-reviewed-green?style=flat-square)](SECURITY.md)

BigInt and Buffer conversion for Node.js and browsers, as ESM or CommonJS, with optional native acceleration, writes into reusable buffers, and fixed-point and base-conversion helpers.

> **Replacing `bigint-buffer`?** The original package's latest release, 1.1.5, has an unpatched buffer overflow in `toBigIntLE()`, [CVE-2025-3194 / GHSA-3gc7-fjrx-p6mg](https://github.com/advisories/GHSA-3gc7-fjrx-p6mg). This package is not affected: inputs are type-checked, empty buffers return `0n` before the native addon touches memory, and every N-API call is checked. Switch by changing the import to `@gsknnft/bigint-buffer/js` (pure JS) or `@gsknnft/bigint-buffer` (native when available). See [Pure-JS entry](#pure-js-entry-js).
>
> If `bigint-buffer` comes in through another dependency, alias it to this package. This needs Node 22.12 or later.
>
> npm, in `package.json`:
>
> ```json
> "overrides": { "bigint-buffer": "npm:@gsknnft/bigint-buffer@^2.5.0" }
> ```
>
> Yarn, in `package.json`:
>
> ```json
> "resolutions": { "bigint-buffer": "npm:@gsknnft/bigint-buffer@^2.5.0" }
> ```
>
> pnpm, in `pnpm-workspace.yaml`:
>
> ```yaml
> overrides:
>   bigint-buffer: npm:@gsknnft/bigint-buffer@^2.5.0
> ```

## Install

```bash
npm install @gsknnft/bigint-buffer
```

## Quick Start

```ts
import {
  toBigIntBE,
  toBigIntLE,
  toBufferBE,
  toBufferLE,
  toBufferBEInto,
  toBufferLEInto,
  bigintToHex,
  hexToBigint,
  bigintToBase64,
  base64ToBigint,
} from "@gsknnft/bigint-buffer";

const value = toBigIntBE(Buffer.from("deadbeef", "hex"));
const out = toBufferLE(value, 8);

const hex = bigintToHex(123456789n); // "075bcd15"
const back = hexToBigint(hex);

const b64 = bigintToBase64(123456789n);
const fromB64 = base64ToBigint(b64);
```

## Writing into existing buffers

For hot paths (network framing, ring buffers, batch serialization), write directly into a pre-allocated target instead of returning a fresh `Buffer` each call:

```ts
import { toBufferBEInto, toBufferLEInto } from "@gsknnft/bigint-buffer";

const scratch = Buffer.alloc(1024);
let offset = 0;

for (const n of values) {
  offset += toBufferBEInto(n, 8, scratch, offset);
}
// scratch now contains all values in big-endian order.
```

The `*Into` family accepts `Buffer` or `Uint8Array` targets (including subarrays with non-zero `byteOffset`), bounds-checks the write region, returns the byte count written, and enforces a 256 MiB safety ceiling on `width` to fail loudly on hostile inputs.

## Signed and fixed-width integers

```ts
import { toSignedBigIntLE, toSignedBufferLE, toU256BE, u256ToBufferBE } from "@gsknnft/bigint-buffer";

const signed = toSignedBufferLE(-257n, 2);
toSignedBigIntLE(signed);                 // -257n
toU256BE(u256ToBufferBE(42n));            // 42n
```

`toSignedBigIntBE` and `toSignedBigIntLE` decode two's-complement values. `toSignedBufferBE` and `toSignedBufferLE` encode them at a specified byte width. Signed helpers require at least one byte and reject values outside the signed range.

For unsigned `u64`, `u128`, `u256`, and `u512`, use `toU{bits}BE` or `toU{bits}LE` to read and `u{bits}ToBufferBE` or `u{bits}ToBufferLE` to write. The readers require exactly the preset width. The writers reject negative values and overflow.

## Batches of fixed-width records

Read or write many same-width integers in one call, for example a column of u64 balances or a table of 32-byte hashes:

```ts
import { toBigIntBEBatch, toBufferBEBatchInto, toBufferBEBatch } from "@gsknnft/bigint-buffer";

const balances = toBigIntBEBatch(page, { width: 8 });                       // every whole 8-byte record
const ids = toBigIntBEBatch(rows, { width: 16, offset: 4, stride: 40, count: 100 }); // a field inside 40-byte rows

const bytesSpanned = toBufferBEBatchInto(values, target, { width: 32, offset: 0, stride: 48 });
const packed = toBufferBEBatch(values, 8);                                  // contiguous, new Buffer
```

`stride` (default `width`) is the distance between record starts and must be at least `width`. If you omit `count`, the reader takes every whole record that fits after `offset` and ignores trailing bytes. Writers check every value and the whole layout before writing any byte, and they leave bytes between records untouched. A batch never allocates a view per record. Up to 8 bytes per record it uses word-sized JS reads and writes; wider records use the native addon when it is loaded. LE variants use the same options.

## LEB128 varints

Unsigned and signed LEB128, as used by WebAssembly, DWARF, and protobuf varints. For Bitcoin and Substrate formats, see [CompactSize and SCALE compact](#compactsize-and-scale-compact).

```ts
import { readULEB128, writeULEB128Into, encodeSLEB128, readSLEB128 } from "@gsknnft/bigint-buffer";

const { value, bytesRead } = readULEB128(buf, offset);           // u64 by default
const big = readULEB128(buf, 0, { maxBits: 256 });               // opt in to wider values
const written = writeULEB128Into(624485n, target, offset);       // returns bytes written
encodeSLEB128(-123456n);                                         // <Buffer c0 bb 78>
```

Reads accept values up to `maxBits` (default 64) and reject longer encodings. They also reject truncated input and non-canonical encodings such as `0x80 0x00`, so every value has exactly one encoding. Pass `allowNonCanonical: true` to accept padded forms, such as WebAssembly's fixed-width `u32` padding. Writers always emit the shortest encoding and write nothing if it does not fit. `uleb128ByteLength` and `sleb128ByteLength` return the encoded size.

## CompactSize and SCALE compact

Length-prefixed integer formats used by Bitcoin and Polkadot/Substrate. Each uses the same API shape as LEB128:

```ts
import {
  readCompactSize, writeCompactSizeInto, encodeCompactSize, compactSizeByteLength,
  readScaleCompact, writeScaleCompactInto, encodeScaleCompact, scaleCompactByteLength,
} from "@gsknnft/bigint-buffer";

encodeCompactSize(253n);                       // <Buffer fd fd 00>
const { value, bytesRead } = readCompactSize(tx, offset);

encodeScaleCompact(69n);                       // <Buffer 15 01>
readScaleCompact(Buffer.from("0b00407a10f35a", "hex")).value; // 100000000000000n
```

| Format | Encoding | Range | Max size |
|---|---|---|---|
| Bitcoin CompactSize | `< 0xfd` as one byte; otherwise `0xfd`/`0xfe`/`0xff` followed by a uint16, uint32, or uint64 LE | full uint64 | 9 bytes |
| SCALE compact | low 2 bits pick single-byte, two-byte, four-byte, or big-integer mode | 0 to 2^536 − 1 | 68 bytes (prefix + 67) |

Readers accept only the shortest encoding of each value, as Bitcoin Core and parity-scale-codec do. They also reject truncated input. Writers write nothing if the encoding does not fit the target. CompactSize accepts the full uint64 range. Bitcoin Core's 32 MiB `MAX_SIZE` limit on vector lengths is a protocol rule, so apply it in your own code.

## FixedPoint Helpers

```ts
import {
  toFixedPoint,
  fromFixedPoint,
  addFixedPoint,
  subtractFixedPoint,
  averageFixedPoint,
  compareFixedPoint,
} from "@gsknnft/bigint-buffer";

const a = toFixedPoint(12.34, 9);
const b = toFixedPoint(7.66, 9);
const sum = addFixedPoint(a, b);
const avg = averageFixedPoint([a, b]);
const cmp = compareFixedPoint(a, b);
const back = fromFixedPoint(sum, 9);
```

## Native Loading

The package loads the optional C N-API addon when available and otherwise uses JavaScript. The npm tarball ships N-API prebuilds for Linux x64 and arm64 (glibc and musl), macOS x64 and arm64, and Windows x64 and arm64. Nothing compiles at install time, and the manifest disables npm's implicit build hook. On other platforms, the package uses JavaScript unless you compile the addon with `npm run rebuild` from a development checkout.

The loader is built into the package and has no npm dependencies. It looks only for these fixed file names, in order:

1. `build/Release/bigint_buffer.node`, a local `npm run rebuild`
2. `dist/build/Release/bigint_buffer.node`, the same build synced into `dist`
3. `prebuilds/<platform>-<arch>/@gsknnft+bigint-buffer.<glibc|musl>.node` on Linux, matched to the running C library
4. `prebuilds/<platform>-<arch>/@gsknnft+bigint-buffer.node`

On Linux, a glibc binary is never loaded on musl, and a musl binary is never loaded on glibc.

```bash
npm run rebuild   # compiles the N-API addon and rebuilds dist
```

Set `BIGINT_BUFFER_DISABLE_NATIVE=1` before importing either entry point to force JavaScript. By default the loader checks for an installed prebuild or local build. To use an explicit addon, set `BIGINT_BUFFER_NATIVE_PATH` to an absolute package root. Its binary must resolve within that directory. Use `BIGINT_BUFFER_REQUIRE_NATIVE=1` to fail when native loading is unavailable, or `BIGINT_BUFFER_DEBUG=1` to show loader diagnostics. [Native loading policy](SECURITY.md)

## Pure-JS entry (`/js`)

`@gsknnft/bigint-buffer/js` exports the same API as the root without native loading code. Both formats use the built-in Buffer module on Node, and `isNative` is always `false`. Browser bundlers get the browser build with its bundled Buffer polyfill.

It also works as a drop-in replacement for `bigint-buffer@1.x`:

```ts
- import { toBigIntBE, toBigIntLE, toBufferBE, toBufferLE } from "bigint-buffer";
+ import { toBigIntBE, toBigIntLE, toBufferBE, toBufferLE } from "@gsknnft/bigint-buffer/js";
```

The four functions keep the 1.x signatures. They also accept `Uint8Array` and `ArrayBuffer`, and they throw `RangeError` on an invalid `width` where 1.x did not. `require("@gsknnft/bigint-buffer/js")` works too; see [ESM and CommonJS](#esm-and-commonjs).

## Browser Support

Bundlers that resolve the `browser` export use the browser build for both entry points. It includes a Buffer polyfill, so the same imports and Buffer methods work without installing a separate polyfill. Browser tests run in Chromium, Firefox, and WebKit.

## Electron

Native addon for the main process; pure JS fallback in the renderer.

- Main / preload (Node): `@gsknnft/bigint-buffer`
- Renderer (browser): `@gsknnft/bigint-buffer`

Native binaries cannot load from inside an asar archive, so unpack `node_modules/@gsknnft/bigint-buffer/prebuilds/**` (for example with electron-builder's `asarUnpack`). If your packager relocates the package, set `BIGINT_BUFFER_NATIVE_PATH` to the absolute package directory. The loader uses `build/Release/bigint_buffer.node` when present and otherwise the matching `prebuilds/<platform>-<arch>/` binary. In a typical Electron setup this is `resources/app.asar.unpacked/node_modules/@gsknnft/bigint-buffer`.

## Exports

| Subpath | Purpose |
|---|---|
| `@gsknnft/bigint-buffer` | Full public API (BigInt<->Buffer, hex/base64/text helpers, fixed-point) |
| `@gsknnft/bigint-buffer/js` | Same API as the root with no native loading code; always pure JS |
| `@gsknnft/bigint-buffer/conversion` | Conversion helpers, with the same native loading policy on Node |
| `@gsknnft/bigint-buffer/build/Release/bigint_buffer.node` | Direct path to a locally built addon after `npm run rebuild` syncs it into `dist`. Published installs load from `prebuilds/` instead. |

## ESM and CommonJS

Every entry point ships as ESM and as CommonJS, each with its own TypeScript declarations:

```js
import { toBigIntBE } from "@gsknnft/bigint-buffer";       // dist/index.js
const { toBigIntBE } = require("@gsknnft/bigint-buffer");  // dist/cjs/index.cjs
```

`require()` loads the CommonJS build directly, so it also works where Node's `require(esm)` does not, such as Jest's default CommonJS mode. Both builds use the same native loader and find the same prebuild. TypeScript resolves the matching declarations under `nodenext`, `bundler`, and the legacy `node10` resolution.

If one process loads the package both ways, it gets two independent copies of the JavaScript. The functions are stateless, and Node loads the native addon once, so this only matters if you compare objects across the two copies.

## Scripts

```bash
npm test               # vitest run (node + browser projects)
npm run test:node      # node-only suite (vitest)
npm run test:browser   # Chromium, Firefox, and WebKit via Playwright
npm run test:package   # install and smoke-test the pack after npm run build
npm run coverage       # Node coverage (V8)
npm run benchmark      # tsx bench/index.bench.ts
npm run build          # vite build + tsc + declarations + native sync
npm run rebuild        # node-gyp rebuild then build
npm run prebuilds      # prebuildify the native addon
npm run lint           # eslint (flat config)
npm run fix            # eslint --fix
```

## Runtime Compatibility

- Node >= 22.12
- Native prebuilds: Linux x64/arm64 (glibc and musl), macOS x64/arm64, Windows x64/arm64. Other platforms use the JS fallback.
- Browsers: Chromium, Firefox, and WebKit (tested)
- Zero npm dependencies (required or optional). The native loader is built in.

## Benchmarks

The 2.5.0 audit measured wide writes against commit `02845b4`, the original 2.5.0 candidate. On Windows x64, a 64-byte little-endian write into reused storage rose from 1.74 to 2.43 million writes/s. Writing a small negative value into 4 KiB rose from 0.096 to 0.389 million writes/s. [2.5.0 results and reproduction steps](benchmark.md#250-write-audit)

On Node 24.22.1 and Windows x64, the 2.4.0 candidate read 32-byte big-endian values at 10.25 million operations/s with native acceleration and 3.60 million/s through `/js`. The Buffer-plus-hex baseline reached 2.52 million/s. For allocating writes at the same width, the three paths reached 7.71, 2.09, and 3.74 million/s respectively. [Benchmark results and reproduction steps](benchmark.md)

## Security

See the security policy for reporting, timing behavior, input-size considerations, and provenance verification. [SECURITY.md](SECURITY.md)

## Upgrading from 1.x

2.0.0 moved to ESM and removed the nested `bigint-conversion` package. 2.5.0 added a CommonJS build back, so `require()` works again. Browser bundlers use the same import paths as Node. [Migration notes](CHANGELOG.md)

## License

Apache-2.0
