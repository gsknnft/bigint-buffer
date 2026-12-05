# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

## [2.5.0] - 2026-12-05

### Added
- **CommonJS build.** Every entry point (`.`, `/conversion`, `/js`) now has a `require` export condition pointing at `dist/cjs/*.cjs`, with `.d.cts` declarations.
  - `require()` no longer depends on Node's `require(esm)`, so the package works in Jest's default CommonJS mode and other CommonJS-only loaders.
  - `main` and `types` point at the CommonJS build, and `typesVersions` maps the subpaths, so TypeScript's legacy `node10` resolution finds the declarations.
  - `import` resolves to the same ESM files as before.
  - The release smoke test now checks that the CommonJS build loads the same native prebuild on all eight targets.

### Changed
- **Faster pure-JS writes from 16 bytes up.** The JS writer now formats the value as hex and lets Buffer decode it, instead of shifting the BigInt one word at a time. On Node 24 (Windows x64), allocating `/js` writes went from 2.31 to 4.61 million/s at 32 bytes BE (2.41 to 3.95 LE), and from 0.31 to 1.35 million/s at 256 bytes. BE writes now match the Buffer-plus-hex baseline. Overflow still keeps the low `width` bytes. Native writes, and widths below 16, are unchanged. The browser build keeps the word loop, because its Buffer polyfill decodes hex in JavaScript.
- Signed writes convert negative values with `BigInt.asUintN` before writing, so they no longer need a separate JS path when the native addon is loaded.
- Development: TypeScript 6.0 and typedoc 0.28.20. GitHub Actions moved to checkout v7, setup-node v7, upload-artifact v7, and download-artifact v8.

### Fixed
- A local Windows build from a shell that reported the drive letter in lower case bundled a second copy of the native loader. Published builds, which come from Linux, were not affected.

## [2.4.0] - 2026-12-04

### Added
- **Bitcoin CompactSize.**
  - `readCompactSize` returns `{ value, bytesRead }`, and `writeCompactSizeInto` returns the number of bytes written.
  - `encodeCompactSize` returns a new Buffer, and `compactSizeByteLength` returns the encoded size.
  - Covers the full uint64 range.
- **SCALE compact.**
  - `readScaleCompact`, `writeScaleCompactInto`, `encodeScaleCompact` and `scaleCompactByteLength`, with the same return shapes.
  - Supports all four modes, up to 2^536 − 1: 67 payload bytes plus the prefix byte.
- Both readers reject non-canonical (longer than necessary) and truncated encodings. Both writers write nothing when the target is too small. Tests cover every mode boundary and the published SCALE reference vectors.
- `ByteInput` is now exported. It is the input type accepted by all readers and `*Into` writers: `Uint8Array` (including `Buffer`), `Uint8ClampedArray`, `Int8Array`, `DataView`, `ArrayBuffer`, and `SharedArrayBuffer`.

### Fixed
- **TypeScript declarations were missing from the published tarball.** Declarations now build straight into `dist/`, and the packed-install check compiles a TypeScript consumer against them.
- **Malformed Base64 decoded to a wrong number instead of throwing.** `base64ToBigint` used to pass such input to `Buffer`, which silently stops at the first bad character. It now rejects:
  - misplaced or extra `=` padding, such as `"QQ="`; `"QQ"` and `"QQ=="` are still accepted
  - a length that leaves a single dangling character
  - characters outside the standard and URL-safe alphabets

  Correct input, with or without padding, decodes as before.
- **LEB128 readers and writers coerced unsupported inputs.** They now accept the same byte inputs as every other function and throw `TypeError` for anything else.
- **A detached buffer could decode as `0n`.** Detached inputs are now told apart from empty ones and throw.
- **Batch writers re-read `values` after validating them,** so an array with getters could change a value between the check and the write. They now validate a snapshot and write that.
- Offsets, strides, and counts must be safe integers.

### Changed
- **Browser bundles no longer contain the native loader.** They now use the same stub as `/js`.
- **The default native lookup is narrower.** It now covers only this package's own install directory and Electron's `app.asar.unpacked` copy. The loader no longer guesses parent directories of the bundle. If a bundler relocates or inlines the package, set `BIGINT_BUFFER_NATIVE_PATH`, or it uses the JS fallback.
- **Linux libc detection** reads the running process's loader from `/proc/self/maps` first, then the `ldd` script, then Alpine's marker file. If libc cannot be identified, only an untagged prebuild is considered, instead of assuming glibc.

## [2.3.1] - 2026-12-04

### Changed
- **Zero dependencies.** Removed the optional `bindings` and `node-gyp-build` dependencies; the native loader is now built in. It looks only for fixed file names, in order:
  1. `build/Release/bigint_buffer.node`
  2. its `dist/` copy
  3. the libc-matched `prebuilds/<platform>-<arch>/@gsknnft+bigint-buffer.<glibc|musl>.node` on Linux
  4. an untagged prebuild

  A glibc binary is never loaded on musl or vice versa. Local `npm run rebuild` output, the Electron `app.asar.unpacked` location, `BIGINT_BUFFER_NATIVE_PATH`, `BIGINT_BUFFER_DISABLE_NATIVE`, and `BIGINT_BUFFER_REQUIRE_NATIVE` behave as before.
- Each release prebuild job now builds the package and imports its entry point with `BIGINT_BUFFER_REQUIRE_NATIVE=1`. It checks which file the package's own resolver loaded, including the libc tag on Linux, then verifies conversions through the public API. Previously the job loaded the binary directly, bypassing the resolver.

### Removed
- `resolveBindings` (internal) and the unused legacy `scripts/install.cjs`.

## [2.3.0] - 2026-12-04

### Added
- **Fixed-stride batch APIs.**
  - `toBigIntBEBatch` / `toBigIntLEBatch(input, { width, count?, offset?, stride? })` read many same-width unsigned records.
  - `toBufferBEBatchInto` / `toBufferLEBatchInto(values, target, { width, offset?, stride? })` write them.
  - `toBufferBEBatch` / `toBufferLEBatch(values, width)` pack them into a new Buffer.
  - Layout and values are validated before any byte is read or written. Writers reject negative or overflowing values instead of truncating them. No per-record views are allocated.
  - Records up to 8 bytes use word-sized JS reads and writes; wider records use the native addon when loaded. On the benchmark machine, 8-byte native-enabled batch reads ran about 3× faster than a scalar `toBigIntBE(subarray)` loop. At 16 and 32 bytes, batches matched or beat it, within benchmark noise for 16-byte writes. See `bench/batch.bench.ts`.
- **LEB128 varints.**
  - `readULEB128` / `readSLEB128` return `{ value, bytesRead }`.
  - `writeULEB128Into` / `writeSLEB128Into` return the number of bytes written.
  - `encodeULEB128` / `encodeSLEB128` return a new Buffer, and `uleb128ByteLength` / `sleb128ByteLength` return the encoded size.
  - Reads are bounded by `maxBits` (default 64), and reject truncated or non-canonical input unless `allowNonCanonical` is set.

- **`@gsknnft/bigint-buffer/js` entry point.**
  - Same API as the root, built from the same source with the native loader replaced at build time. The file contains no `bindings`, `node-gyp-build`, `require`, or `dlopen` reference, and `isNative` is always `false`.
  - It is a separate bundle, so another dependency importing the root cannot switch it to native.
  - It works as a drop-in import for `bigint-buffer@1.x`'s `toBigIntBE`, `toBigIntLE`, `toBufferBE`, and `toBufferLE`.

### Fixed
- **Negative values behaved differently per platform.** With the native addon, `toBufferBE`/`toBufferLE` and the `*Into` writers threw `RangeError` for negative values. The JS path, used in browsers, in `/js`, and wherever no prebuild loads, silently wrote two's-complement bytes. Both paths now throw `RangeError`, and the message names the signed alternative (`toSignedBufferBE`/`toSignedBufferLE`). Non-bigint values throw `TypeError` on both paths.
- **Wrong input types produced silently wrong numbers.** JS callers bypassing the types got garbage instead of an error. For example, `toBigIntBE(new Uint16Array([0x1234]))` returned `0x34`, a `DataView` read as `0`, and a string read as its UTF-8 bytes.
  - Inputs and `*Into` targets now accept `Buffer`, 1-byte typed arrays (`Uint8Array`, `Uint8ClampedArray`, `Int8Array`), `DataView`, `ArrayBuffer`, and `SharedArrayBuffer`, including from other realms. Everything else throws `TypeError`.
  - A detached target now throws `TypeError`, like a detached input, instead of a misleading length `RangeError`.
- **`/conversion` was missing the 256 MiB width ceiling** that SECURITY.md documents for `toBufferBE`/`toBufferLE`. A hostile width could request an arbitrarily large allocation there. The ceiling and the input and sign checks now match the root entry point.

### Changed
- Writing a value wider than `width` still truncates to the low-order bytes on both paths, matching 1.x. Use the batch writers or `u{bits}ToBuffer*` presets when overflow should throw.
- **Faster JS reads.**
  - Little-endian reads now shift and add from the most significant word instead of multiplying by a growing BigInt. On the benchmark machine they ran about 1.4–2× faster from 3 bytes up; 1-byte reads take about 5–9 ns.
  - Both readers convert the 1–7 bytes outside whole 64-bit words with one `readUInt*` call instead of one BigInt per byte. Big-endian reads of 3–13 bytes ran up to 2× faster; wider reads are unchanged.
  - Results were checked identical to the previous readers for every width from 0 to 80 bytes at several offsets.
- The JS reader and writer now take a start position internally, so the batch APIs can reuse them.
- Fixed-point and hex helpers moved into native-free modules, `fixed-point.ts` and `hex.ts`. `/conversion` still exports them. Importing the root no longer loads `/conversion` and runs the native loader a second time.

## [2.2.1] - 2026-12-04

### Fixed
- **Native prebuilds for every platform actually ship.** The 2.2.0 tarball on npm contained only the Windows x64 binary, so Linux and macOS installs used the JS fallback. 2.2.1 ships all eight prebuilds listed in 2.2.0.
- **Undefined behavior in the native big-endian reader.** For inputs whose length was a multiple of 8 bytes and longer than one word, `toBigInt` evaluated a shift by 64 bits and a mask built from a negative shift. The results were discarded, but the C standard does not define these shifts, and optimizing compilers may miscompile the surrounding loop. The loop now reverses whole words and shifts out padding only when the input ends in a partial word.

### Changed
- Release CI now publishes the exact tarball it verified. Before publishing it checks that the tarball contains exactly the eight expected prebuilds and no build intermediates, then installs it and requires native loading on the release runner.
- Each prebuild job checks native big-endian and little-endian reads against a reference at word and staging-buffer boundaries (1–264 bytes), using offset slices. The Linux x64 job also runs that check against a build instrumented with UndefinedBehaviorSanitizer.
- `prepublishOnly` refuses to run unless all eight prebuilds are present, which blocks a local `npm publish` from shipping only the host binary.
- Pinned `node-gyp` 13.1.0 as a devDependency. The copy bundled with npm failed to locate Visual Studio on current Windows runners.

### Tests
- Added native-versus-JS parity tests for reads, writes, `*Into` writes at offsets, and signed encoding. They cover offset `Uint8Array` views and pooled `Buffer` slices at 20 widths from 1 to 1024 bytes.
- Detached `ArrayBuffer` inputs are now covered by tests. Reads throw `TypeError` and `*Into` writes throw `RangeError` before reaching either implementation.

## [2.2.0] - 2026-12-04

### Added
- Native prebuilds for Linux x64/arm64 (glibc and musl), macOS x64/arm64, and Windows x64/arm64, built and smoke-tested per platform in the release workflow. Previously only a Windows x64 prebuild shipped. *The published 2.2.0 tarball still contained only Windows x64; fixed in 2.2.1.*
- Signed two's-complement conversions: `toSignedBigIntBE`, `toSignedBigIntLE`, `toSignedBufferBE`, and `toSignedBufferLE`. Writers reject values outside the signed range for the given width; readers and writers require at least one byte.
- Fixed-width unsigned presets for `u64`, `u128`, `u256`, and `u512`: `toU{bits}BE` / `toU{bits}LE` read and require exactly the preset width; `u{bits}ToBufferBE` / `u{bits}ToBufferLE` write and reject negative values and overflow.
- `BIGINT_BUFFER_DISABLE_NATIVE=1` forces the pure-JS path in both entry points. It takes precedence over `BIGINT_BUFFER_REQUIRE_NATIVE` and `BIGINT_BUFFER_NATIVE_PATH`.
- Browser tests now run in Chromium, Firefox, and WebKit.
- `npm run test:package` installs the packed tarball and smoke-tests it; the release workflow runs it before publishing.
- README benchmark table comparing the native addon, the JS fallback, a Node Buffer/hex-string baseline, and `bigint-buffer-safe`.

### Changed
- Lowered the Node engine floor from `>=24.9.0` to `>=22.12.0`.
- `buffer` is no longer a runtime dependency. The browser build bundles it, so the package has zero required runtime dependencies (`bindings` and `node-gyp-build` remain optional).
- `BIGINT_BUFFER_NATIVE_PATH` is now validated and used exclusively when set. It must be an absolute directory with no `..` segments; the loader resolves symlinks and requires the `.node` binary to stay inside that directory. An invalid or unloadable override follows the normal fallback policy (JS fallback, or a startup error under `BIGINT_BUFFER_REQUIRE_NATIVE=1`) instead of falling through to other search locations. The override directory may contain either `build/Release/bigint_buffer.node` or the shipped `prebuilds/` tree.
- The published manifest sets `gypfile: false` so npm does not run an implicit native build on install.
- SECURITY.md documents that conversions are optimized for throughput and are not constant-time.

## [2.1.3] - 2026-08-14

### Fixed
- Treat an unavailable optional native addon as the expected pure-JS runtime path instead of printing a full error stack on every process start. Set `BIGINT_BUFFER_DEBUG=1` for a concise fallback diagnostic or `BIGINT_BUFFER_REQUIRE_NATIVE=1` to fail closed when native acceleration is mandatory.

## [2.1.1] - 2026-07-01

### Fixed
- Removed top-level await from the emitted native-loader path by using synchronous process.getBuiltinModule access for Node built-ins. This unblocks CJS/ESM bridge consumers that cannot load modules containing TLA.
- Raised the package engine floor to Node >=24.9.0 to match the runtime contract used by downstream gateway deployments.
- Added explicit buffer runtime dependency for browser builds and test aliasing so Vite resolves the browser polyfill instead of externalizing Node buffer.

### Changed
- Removed install-time lifecycle execution from published package surface (`install` script removed). Native builds remain explicit opt-in via `npm run rebuild`.
- Updated SECURITY/README to document the no-install-script trust model and explicit native build flow.
- Native addon internals (`src/bigint-buffer.c`) received an additional staging/alignment pass:
  - normalized stack staging constants (`STACK_TMP_BYTES` / `STACK_TMP_WORDS`)
  - removed dead macros/includes
  - hardened `toBigInt` aligned-word staging path
  - fixed `fromBigInt` staging-size logic to allocate/swap using full target width
- Test harness cleanup for Vitest hoist semantics: `vi.unmock(...)` moved to top-level in affected specs to avoid future hard errors.
- CI dependency install made deterministic by switching workflow installs to `npm ci`.
- Build/publish scripts made cross-platform by replacing shell `rm -rf` usage with Node `fs.rmSync(...)` cleanup scripts.

## [2.0.0] - 2026-05-20

Major release. ESM-only, single package, polyfill-free browser support, 100% line coverage, zero vulnerabilities.

### Added
- **Zero-allocation write API**: `toBufferBEInto(num, width, target, offset?)` and `toBufferLEInto(num, width, target, offset?)` write directly into a pre-allocated `Buffer` or `Uint8Array` (including subarrays with non-zero `byteOffset`). Bounds-checked, returns `bytesWritten`, inherits native acceleration when available.
- **256 MiB safety ceiling** on `width` for all buffer-allocating and buffer-writing entrypoints. Calls with `width > 2^28` throw `RangeError`, blocking DoS-by-allocation from hostile or buggy callers.
- **Real-browser test runtime**: `npm run test:browser` runs the public API against the actual `dist/index.js` in headless chromium via `@vitest/browser` + `playwright`. Catches Node-leak regressions that source-only Node tests miss.
- **npm provenance** at publish (`npm run publish:release` uses `--provenance --access public`).
- Expanded `SECURITY.md` covering env-var attack surface (`BIGINT_BUFFER_NATIVE_PATH` is a code-execution sink), input-size considerations for unbounded helpers, and release-verification guidance.

### Changed (Breaking)
- **ESM-only.** Dropped the CJS build (`dist/index.cjs`) and the UMD build. The `main`, `module`, and `exports.import` fields all point at the same `dist/index.js`. Consumers must use `import`, dynamic `import()`, or a bundler that handles ESM.
- **Flattened the `bigint-conversion` sub-package** into the root. The standalone `bigint-conversion` npm package is no longer published. All previously re-exported helpers (`bigintToBuf`, `bufToBigint`, `bigintToHex`, `bigintToBase64`, `parseHex`, `toFixedPoint`, etc.) remain available from `@gsknnft/bigint-buffer` and `@gsknnft/bigint-buffer/conversion`. Direct imports from the deep `dist/conversion/...` paths are gone.
- **Single browser-safe build.** Removed the separate `dist/index.browser.js` shim. The same `dist/index.js` works in Node and the browser; Node-only modules (`node:module`, `node:url`, `bindings`, `node-gyp-build`) are loaded via gated dynamic imports and tree-shake out of browser bundles.
- **Browser API surface in source matches Node.** Bundlers (Vite, Rollup, esbuild, webpack 5, Bun, Deno) no longer need `vite-plugin-node-polyfills` or similar to import this package.
- `engines.npm` raised from `>=9` to `>=10`, matching the floor for Node 20.

### Removed
- `dist/index.cjs`, `dist/index.umd.js`, `dist/conversion/cjs/*` — no CJS or UMD output.
- `dist/index.browser.js` — single browser-safe ESM build replaces it.
- `bigint-conversion@0.2.0` workspace package and the entire `src/conversion/` tree (sub-`package.json`, sub-rollup, sub-vite, sub-tsconfig, sub-node_modules).
- `vite-plugin-node-polyfills` (eliminated the `elliptic` / `crypto-browserify` / `node-stdlib-browser` chain of advisories).
- `@rollup/plugin-terser` and the minified browser bundle target (eliminated the `serialize-javascript` advisory chain).
- Legacy test stack: karma + 5 karma-* plugins, mocha, chai, puppeteer, ts-standard, ts-loader, ts-node, webpack, webpack-cli — all unused since the vitest migration.
- Dead build configs: `rollup.cjs.config.js`, `rollup.esm.config.js`, `rollup.conversion.{cjs,esm}.config.js`, `karma.conf.js`.
- `scripts/sync-conversion.ts` and `src/browser-entry.spec.ts` — the separate browser-entry generation step is obsolete.

### Security
- **31 vulnerabilities → 0** in the dependency tree (1 critical, 12 high, 10 moderate, 8 low → none).
- Fixed a real browser-crash bug in [src/converter.ts](src/converter.ts): top-level `import "node:module"` / `import "node:url"` previously executed before the `IS_BROWSER` guard ran, crashing any browser consumer who hit the source path through their own bundler. Now lifted into a gated dynamic import.
- Added the `width` safety ceiling described above.
- `prepublishOnly` now runs `npm test && npm audit --omit=dev` before publishing.
- **Native addon hardening pass** ([src/bigint-buffer.c](src/bigint-buffer.c)) — every `assert(status == napi_ok)` replaced with a `NAPI_CHECK` macro that throws a JavaScript error and returns. Asserts compile out under `NDEBUG`, so previously any N-API failure in a release build would proceed with garbage state (CWE-617 Reachable Assertion / CWE-754 Improper Check for Unusual or Exceptional Conditions). Other fixes in the same pass:
  - CWE-690 Unchecked Return for Null Pointer: `malloc()` results are checked; `ENOMEM` thrown on failure
  - CWE-704 Incorrect Type Conversion: arguments are type-validated via `napi_is_buffer` / `napi_typeof` before use (`TypeError` thrown on mismatch)
  - Edge cases: empty input (`len == 0` in `toBigInt`, `byte_width == 0` in `fromBigInt`) handled explicitly instead of relying on incidental behavior of downstream N-API calls
  - `init_all` propagates failures from every `napi_*` call instead of silently ignoring them

### Infrastructure
- **Tests moved from `src/` to `tests/`.** `src/` is code-only.
- **Benchmarks moved to `bench/`** (`bench/index.bench.ts`).
- Single `tsconfig.json` (was three across the workspace). Single `vitest.config.ts` with `node` and `browser` projects.
- Strict TypeScript flags enabled: `strict`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `isolatedModules`.
- ESLint flat config (`eslint.config.js`) with separate rule sets for source vs. test files.
- 100% line coverage, 100% function coverage across 187 Node tests + 8 chromium tests.

### Migration

Most consumers can upgrade with no code changes — the public API is unchanged. Three scenarios require attention:

- **CJS consumers** (`require("@gsknnft/bigint-buffer")`): switch to `import`. If you can't move to ESM, pin to `1.5.x`.
- **Direct imports from `@gsknnft/bigint-buffer/dist/conversion/...`**: these paths are gone. Use the public exports (`@gsknnft/bigint-buffer` or `@gsknnft/bigint-buffer/conversion`).
- **Anyone depending on `bigint-conversion` standalone**: that package is no longer published. The same API is available at `@gsknnft/bigint-buffer/conversion`.

## [1.5.1] - 2026-02-20

### Fixed
- Fixed browser bundler compatibility regression introduced in `1.5.0` where Vite/Rollup could resolve `bigint-buffer` to a non-browser-safe entry and fail on Solana named imports.
- Added a dedicated root browser ESM shim (`dist/index.browser.js`) that re-exports the browser conversion surface with stable named exports.
- Corrected conversion browser ESM output so `dist/conversion/esm/index.browser.js` emits real ESM named exports (not CommonJS-style `exports.*` assignments).
- Fixed browser runtime `Buffer is not defined` failures by explicitly importing `Buffer` in source paths consumed by browser builds.

### Changed
- Root package `browser` and `exports["."].browser` now target the browser-safe root shim instead of Node/UMD entries.
- Added regression coverage for browser entry packaging/export wiring to prevent future Vite/Solana breakage.

## [1.5.0] - 2026-02-20

### Added
- Added `tsconfig.declarations.json` to emit only publishable declarations.
- Added `pnpm-workspace.yaml` for pnpm workspace compatibility.

### Changed
- Improved native module resolution robustness for bundled/relocated installs.
- Optimized conversion fallback paths in `src/conversion` to use chunked byte operations instead of hex round-trips.
- Normalized declaration generation flow (`declare` script) to clean stale type artifacts before emit.
- Moved TypeScript build info output out of `dist` via `tsBuildInfoFile` to prevent publish noise.
- Restored browser export for `./conversion` subpath in package exports.
- Cleaned release documentation and runtime guidance (Node/Electron/browser/native fallback behavior).
- De-duplicated top-level loader logic to reuse shared converter loader path.
- Expanded byte-input compatibility (`Buffer | Uint8Array | ArrayBuffer`) for top-level and conversion endian APIs.
- Replaced flaky benchmark harness with deterministic `tsx`/`perf_hooks` runner and refreshed benchmark snapshots.

### Fixed
- Removed stale/duplicate publish artifacts from package file list and declaration output process.
- Reduced false native load misses in host-bundled runtime layouts by preferring explicit package-root/module-root probing.
- Raised full-suite LCOV to >80% lines with deterministic fallback/runtime branch tests.
- Removed emitted bench/test JS and duplicate conversion native payload from publish tarball output.
- Fixed conversion workspace post-build path alignment so CI can always generate `dist/cjs/index.node.js` and `dist/esm/index.node.js` stubs.
- Replaced `ts-node` invocation with `tsx` for root TypeScript build scripts to avoid ESM `.ts` extension failures on GitHub Actions.

## [1.4.7] - 2026-02-19

### Added
- Added FixedPoint helper exports and integrated conversion helpers at top-level package surface.

### Changed
- Shipped native binary with package and maintained JS fallback behavior.

## [1.4.6] - 2026-02-18

### Fixed
- Fixed import/build path issues in FixedPoint utilities.

## [1.4.5] - 2026-02-17

### Added
- Added FixedPoint utility family and initial native packaging updates.

## [1.4.4] - 2026-02-16

### Changed
- CI/release pipeline hardening and deterministic install flow.

## [1.4.3] - 2026-02-15

### Changed
- Project stewardship and stability updates.
