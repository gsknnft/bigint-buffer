// Release smoke test, run on each prebuild runner after `vite build`.
//
// Loads the package the way consumers do (dist/index.js with
// BIGINT_BUFFER_REQUIRE_NATIVE=1), so it tests the package's own resolver
// rather than loading the binary directly. Checks:
//   - the CommonJS build (dist/cjs/) loads the same binary
//   - native loading succeeded and came from prebuilds/<platform>-<arch>/
//   - on Linux, the binary's libc tag matches the expected libc (argv[2])
//   - BE/LE reads and writes match a reference at word and staging-buffer
//     boundaries, on offset slices.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const expectedLibc = process.argv[2]; // "glibc" | "musl" on Linux

assert.ok(!existsSync(resolve(root, "build", "Release")), "remove build/Release first so only prebuilds can load");
assert.ok(!existsSync(resolve(root, "dist", "build", "Release")), "remove dist/build/Release first so only prebuilds can load");

process.env.BIGINT_BUFFER_REQUIRE_NATIVE = "1";
delete process.env.BIGINT_BUFFER_DISABLE_NATIVE;
delete process.env.BIGINT_BUFFER_NATIVE_PATH;

const lib = await import(pathToFileURL(resolve(root, "dist", "index.js")).href);
const { nativeBinaryPath } = await import(pathToFileURL(resolve(root, "dist", "converter.js")).href);

assert.equal(lib.isNative, true, "package entry did not load the native addon");
const loaded = relative(root, nativeBinaryPath()).split(sep).join("/");

// The CommonJS build derives its loader's require() from __filename instead of
// import.meta.url; it must find the same prebuild.
const cjsRequire = createRequire(import.meta.url);
const cjsLib = cjsRequire(resolve(root, "dist", "cjs", "index.cjs"));
const cjsConverter = cjsRequire(resolve(root, "dist", "cjs", "converter.cjs"));
assert.equal(cjsLib.isNative, true, "CommonJS entry did not load the native addon");
assert.equal(
  relative(root, cjsConverter.nativeBinaryPath()).split(sep).join("/"),
  loaded,
  "CommonJS entry loaded a different binary",
);
assert.equal(cjsLib.toBigIntLE(cjsLib.toBufferLE(2n ** 130n + 7n, 17)), 2n ** 130n + 7n, "CommonJS round trip");
const target = `${process.platform}-${process.arch}`;
assert.ok(loaded.startsWith(`prebuilds/${target}/`), `loaded ${loaded}, expected prebuilds/${target}/`);
if (process.platform === "linux") {
  assert.ok(expectedLibc, "pass the expected libc (glibc or musl) on Linux");
  assert.ok(loaded.endsWith(`.${expectedLibc}.node`), `loaded ${loaded}, expected a ${expectedLibc} prebuild`);
}

for (const width of [1, 7, 8, 9, 15, 16, 17, 24, 31, 32, 33, 255, 256, 257, 264]) {
  const backing = Buffer.alloc(width + 2, 0xff);
  const bytes = backing.subarray(1, -1);
  for (let i = 0; i < width; i++) bytes[i] = (i * 37 + 19) & 0xff;
  const expectedBE = BigInt(`0x${bytes.toString("hex")}`);
  const expectedLE = BigInt(`0x${Buffer.from(bytes).reverse().toString("hex")}`);
  assert.equal(lib.toBigIntBE(bytes), expectedBE, `BE read at width ${width}`);
  assert.equal(lib.toBigIntLE(bytes), expectedLE, `LE read at width ${width}`);
  assert.ok(lib.toBufferBE(expectedBE, width).equals(bytes), `BE write at width ${width}`);
  assert.ok(lib.toBufferLE(expectedLE, width).equals(bytes), `LE write at width ${width}`);
}
console.log(`Native prebuild loaded through the package entry: ${loaded}`);
