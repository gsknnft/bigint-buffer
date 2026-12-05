# Security Policy

## Reporting a Vulnerability

Please report vulnerabilities by opening a private security advisory on GitHub:

- https://github.com/gsknnft/bigint-buffer/security/advisories

If private advisory flow is unavailable, open an issue and request a secure contact channel.

## Supply Chain Notes

This package intentionally includes:

- Native addon artifacts (`prebuilds/<platform>-<arch>/*.node`) for performance-critical bigint/buffer conversion. Each is built from `src/bigint-buffer.c` on its target platform in the release workflow, smoke-tested there, and published with npm provenance.
- Optional native build tooling via explicit user action (`npm run rebuild`).

It has **no npm dependencies, required or optional**. The native loader is part of the package. It loads only fixed file names: `build/Release/bigint_buffer.node`, its `dist/` copy, or `prebuilds/<platform>-<arch>/@gsknnft+bigint-buffer[.<glibc|musl>].node`. It never globs or lists directories. Supply-chain scanners may still report "native code" because the tarball contains `.node` binaries. Import `@gsknnft/bigint-buffer/js` to keep native loading code out of your bundle entirely.

The published manifest sets `gypfile: false` to suppress npm's implicit native build. CI checks that a normal install of the packed release succeeds with lifecycle scripts enabled.

The browser build includes `buffer` and its dependencies. Review these build dependencies when auditing browser consumers.

## Environment Variables

The package reads the following environment variables. Treat them with the same trust as the rest of the process environment — anyone who can set them can already influence process behavior.

- `BIGINT_BUFFER_NATIVE_PATH` — sets an explicit native addon root. Use an absolute directory without `..` segments. The loader uses `build/Release/bigint_buffer.node` (or its `dist/` copy) when present, otherwise the matching `prebuilds/<platform>-<arch>/` binary. It resolves symlinks and requires the binary to stay inside that directory. An invalid or unavailable override uses the normal fallback policy. Set this only from a trusted environment and use a directory writable only by trusted accounts.
- `BIGINT_BUFFER_DISABLE_NATIVE` — set to `1` before import to skip native loading in both entry points. This takes precedence over `BIGINT_BUFFER_REQUIRE_NATIVE` and `BIGINT_BUFFER_NATIVE_PATH`.
- `BIGINT_BUFFER_SILENT_NATIVE_FAIL` — suppress the optional debug fallback diagnostic when the native binding fails to load.
- `BIGINT_BUFFER_REQUIRE_NATIVE` — when set to `1`, fail startup instead of using the pure-JS fallback if the native addon cannot be loaded.
- `BIGINT_BUFFER_DEBUG` — enables verbose path-resolution logging. Do not enable in production; paths may be logged to wherever stdout is routed.

## Input-Size Considerations

The conversion helpers operate on arbitrary-precision `BigInt` values. Inputs of unbounded size can cause unbounded CPU or memory use:

- `toBufferBE(n, width)` and `toBufferLE(n, width)` enforce a `width` ceiling of 2^28 bytes (256 MiB). Calls above that throw `RangeError`. The same ceiling applies to `toBufferBEInto`/`toBufferLEInto`.
- `bigintToBuf(n)`, `bigintToHex(n)`, `bigintToBase64(n)`, `base64ToBigint(s)`, `hexToBigint(s)`, and `textToBigint(s)` do not bound their inputs. If you accept these inputs from untrusted sources, enforce your own size limits on the source string / bigint before calling.
- CompactSize consumes at most 9 bytes and SCALE compact at most 68. Both reject truncated and noncanonical encodings. A protocol's limit for a decoded count or length belongs at the call site, before using it to allocate or loop.
- LEB128 reads default to 64 bits. Set `maxBits` to the field width from your protocol. Use a bounded record count for batch reads, which allocate an array of decoded values. Batch writes validate and retain the values before touching the target.
- Byte views share storage with the caller. Synchronize access to shared memory across workers for the duration of a conversion. Detached backing stores are rejected.

## Native Addon Hardening

The N-API native addon ([src/bigint-buffer.c](src/bigint-buffer.c)) follows defensive practice:

- Every N-API call's return value is checked and surfaced as a JavaScript error on failure. Asserts are not relied upon (they compile out under `NDEBUG`).
- Arguments are type-validated (`napi_is_buffer`, `napi_typeof`) before use; type mismatches throw `TypeError`.
- `malloc()` results are NULL-checked; allocation failure throws `ENOMEM`.
- Empty inputs are handled at the function head before any pointer arithmetic.

If you ship a custom build of the native addon, please preserve these checks — the JS layer trusts the C side to either return a valid value or throw.

## Timing

Native and JavaScript conversions are optimized for throughput. Their execution time can depend on the numeric value and input length, even with fixed-width helpers. Use primitives that explicitly provide constant-time guarantees for secret-dependent operations.

## Release Verification

The release workflow requires [npm provenance](https://docs.npmjs.com/generating-provenance-statements). It checks that the tag matches the package version and tests the exact tarball that it publishes. Check the specific published version with `npm view @gsknnft/bigint-buffer@<version> dist.attestations --json`.

## Verification Guidance

Before consuming a new release:

1. Inspect package tarball contents with `npm pack --dry-run`.
2. Confirm `gypfile` is `false` and there are no install-time scripts in `package.json`.
3. Run `npm audit --omit=dev` for installed runtime dependencies and review `dist/browser/THIRD_PARTY_LICENSES.md` for the dependencies embedded in the browser bundle.
4. Confirm npm provenance attestation is present on the published version.
