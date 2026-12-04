import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = resolve(process.argv[2] ?? fileURLToPath(new URL("../", import.meta.url)));
const prebuildDir = join(root, "prebuilds");
const binary = require("node-gyp-build").path(root);
const prebuildPath = relative(prebuildDir, binary);
assert.ok(
  prebuildPath && !prebuildPath.startsWith("..") && !isAbsolute(prebuildPath),
  `Expected a prebuild, loaded ${binary}`,
);

const native = require(binary);
for (const width of [1, 7, 8, 9, 15, 16, 17, 24, 31, 32, 33, 255, 256, 257, 264]) {
  const backing = Buffer.alloc(width + 2, 0xff);
  const bytes = backing.subarray(1, -1);
  for (let i = 0; i < width; i++) {
    bytes[i] = (i * 37 + 19) & 0xff;
  }
  const expectedBE = BigInt(`0x${bytes.toString("hex")}`);
  const expectedLE = BigInt(`0x${Buffer.from(bytes).reverse().toString("hex")}`);
  assert.equal(native.toBigInt(bytes, true), expectedBE, `BE read at width ${width}`);
  assert.equal(native.toBigInt(bytes, false), expectedLE, `LE read at width ${width}`);
}
console.log(`Native prebuild passed: ${prebuildPath}`);
