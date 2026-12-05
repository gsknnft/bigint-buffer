import assert from "node:assert/strict";
import { cpus } from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

import * as native from "../dist/index.js";
import * as js from "../dist/js.js";

const [publishedDir, baselineDir] = process.argv.slice(2);
assert.ok(publishedDir && baselineDir, "Pass the published package directory and the pre-audit dist directory");
const load = (dir, entry) => import(pathToFileURL(resolve(dir, entry)).href);
const priorNative = await load(publishedDir, "dist/index.js");
const priorJS = await load(publishedDir, "dist/js.js");
const baseline = await load(baselineDir, "js.js");
assert.ok(native.isNative && priorNative.isNative, "Both package versions must load their native addon");
assert.equal(js.isNative, false);

const cases = [];
function compare(label, name, fn, expected, records = 1) {
  for (let i = 0; i < 16; i++) assert.deepEqual(fn(i), expected(i), `${label}: ${name}`);
  cases.push({ label, name, fn, records, samples: [] });
}

for (const width of [8, 32, 33]) {
  const bytes = Array.from({ length: 16 }, (_, n) =>
    Buffer.from(Array.from({ length: width }, (_, i) => (i * 67 + n * 37 + 129) & 255)));
  const values = bytes.map((buf) => BigInt(`0x${buf.toString("hex")}`));
  for (const [name, lib] of [["2.3.1 native", priorNative], ["2.3.1 /js", priorJS], ["2.4.0 native", native], ["2.4.0 /js", js]]) {
    compare(`BE read ${width} B`, name, (i) => lib.toBigIntBE(bytes[i]), (i) => values[i]);
    compare(`BE write ${width} B, allocating`, name,
      (i) => lib.toBufferBE(values[i], width), (i) => bytes[i]);
  }
  compare(`BE read ${width} B`, "Buffer + hex", (i) => BigInt(`0x${bytes[i].toString("hex")}`), (i) => values[i]);
  compare(`BE write ${width} B, allocating`, "Buffer + hex",
    (i) => Buffer.from(values[i].toString(16).padStart(width * 2, "0"), "hex"), (i) => bytes[i]);
}

const stream = Buffer.alloc(256 * 8);
const values = Array.from({ length: 256 }, (_, i) => (BigInt(i) << 56n) + 17n);
values.forEach((value, i) => stream.writeBigUInt64BE(value, i * 8));
const options = { width: 8 };
for (const [name, lib] of [["2.4.0 /js", js], ["pre-audit 2.4.0 /js", baseline]]) {
  compare("8 B batch read", name, () => lib.toBigIntBEBatch(stream, options), () => values, values.length);
  const target = Buffer.alloc(stream.length);
  compare("8 B batch write, reused", name, () => {
    lib.toBufferBEBatchInto(values, target, options);
    return target;
  }, () => stream, values.length);
}
compare("8 B batch read", "scalar /js + subarrays",
  () => values.map((_, i) => js.toBigIntBE(stream.subarray(i * 8, i * 8 + 8))), () => values, values.length);
const target = Buffer.alloc(stream.length);
compare("8 B batch write, reused", "scalar /js",
  () => {
    values.forEach((value, i) => js.toBufferBEInto(value, 8, target, i * 8));
    return target;
  }, () => stream, values.length);

for (const [label, prefix, value, expectedHex] of [
  ["CompactSize u16", "CompactSize", 50000n, "fd50c3"],
  ["CompactSize u64", "CompactSize", 0xfedcba9876543210n, "ff1032547698badcfe"],
  ["SCALE compact mode 2", "ScaleCompact", 50000n, "420d0300"],
  ["SCALE compact mode 3, u64", "ScaleCompact", 0xfedcba9876543210n, "131032547698badcfe"],
  ["SCALE compact max width", "ScaleCompact", (1n << 536n) - 1n, "ff".repeat(68)],
]) {
  const encoded = Buffer.from(expectedHex, "hex");
  for (const [name, lib] of [["pre-audit 2.4.0 /js", baseline], ["2.4.0 /js", js]]) {
    compare(`${label} decode`, name, () => lib[`read${prefix}`](encoded),
      () => ({ value, bytesRead: encoded.length }));
    compare(`${label} encode, allocating`, name, () => lib[`encode${prefix}`](value), () => encoded);
  }
}

let result;
const sampleMs = 80;
for (const { fn } of cases) for (let i = 0; i < 2048; i++) result = fn(i & 15);
for (let round = 0; round < 5; round++) {
  // Alternate sample order so the same implementation doesn't always run first.
  const order = round % 2 === 0 ? cases : [...cases].reverse();
  for (const entry of order) {
    const start = performance.now();
    let count = 0;
    let elapsed;
    do {
      for (let i = 0; i < 256; i++) result = entry.fn(i & 15);
      count += 256;
      elapsed = performance.now() - start;
    } while (elapsed < sampleMs);
    entry.samples.push(count * entry.records / (elapsed * 1000));
  }
}
assert.ok(result !== undefined);
console.log(`Node ${process.version}, ${process.platform}/${process.arch}, ${cpus()[0]?.model}`);
console.log("Median of five samples in million operations/s (million records/s for batches)");
for (const { label, name, samples } of cases) {
  samples.sort((a, b) => a - b);
  console.log(`${label} | ${name} | ${samples[2].toFixed(2)} | ${samples[0].toFixed(2)}–${samples[4].toFixed(2)}`);
}
