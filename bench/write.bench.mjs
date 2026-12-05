import assert from "node:assert/strict";
import { cpus } from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import * as current from "../dist/js.js";

assert.ok(process.argv[2], "Pass a copy of the baseline dist/js.js");
const baseline = await import(pathToFileURL(resolve(process.argv[2])).href);
const cases = [];

function add(name, baselineWrite, currentWrite, expected) {
  assert.deepEqual(baselineWrite(), expected, name);
  assert.deepEqual(currentWrite(), expected, name);
  cases.push({ name, writes: [baselineWrite, currentWrite], rates: [[], []] });
}

for (const width of [8, 16, 32, 64, 256]) {
  const expected = Buffer.from(Array.from({ length: width }, (_, i) => (i * 131 + 73) & 255));
  const value = BigInt(`0x${expected.toString("hex")}`);
  add(`${width} B BE allocating`,
    () => baseline.toBufferBE(value, width), () => current.toBufferBE(value, width), expected);
  if (width === 64) {
    const before = Buffer.alloc(width);
    const after = Buffer.alloc(width);
    add("64 B LE into reused buffer",
      () => { baseline.toBufferLEInto(value, width, before); return before; },
      () => { current.toBufferLEInto(value, width, after); return after; },
      Buffer.from(expected).reverse());
  }
}

const oversized = (1n << 1048576n) | 0x123n;
const truncated = Buffer.alloc(32);
truncated.writeUInt16BE(0x123, 30);
add("1 Mibit input, 32 B BE result",
  () => baseline.toBufferBE(oversized, 32), () => current.toBufferBE(oversized, 32), truncated);

const padded = Buffer.alloc(4096);
padded.writeUInt16BE(0x123, 4094);
add("4 KiB BE, small positive payload",
  () => baseline.toBufferBE(0x123n, 4096), () => current.toBufferBE(0x123n, 4096), padded);
const signed = Buffer.alloc(4096, 0xff);
signed[4094] = 0xfe;
add("4 KiB BE, small signed payload",
  () => baseline.toSignedBufferBE(-257n, 4096), () => current.toSignedBufferBE(-257n, 4096), signed);

let output;
for (const { writes } of cases) for (const write of writes) for (let i = 0; i < 32; i++) output = write();
for (let round = 0; round < 5; round++) {
  for (const { writes, rates } of cases) {
    for (const side of [round % 2, 1 - round % 2]) {
      const write = writes[side];
      const start = performance.now();
      let ops = 0;
      let elapsed;
      do {
        for (let i = 0; i < 16; i++) output = write();
        ops += 16;
        elapsed = performance.now() - start;
      } while (elapsed < 70);
      rates[side].push(ops / (elapsed * 1000));
    }
  }
}
assert.ok(Buffer.isBuffer(output));
console.log(`Node ${process.version}, ${process.platform}/${process.arch}, ${cpus()[0]?.model}`);
console.log("Case | Baseline M ops/s | Audited M ops/s | Audited / baseline");
for (const { name, rates } of cases) {
  const [before, after] = rates.map((samples) => samples.sort((a, b) => a - b)[2]);
  console.log(`${name} | ${before.toFixed(3)} | ${after.toFixed(3)} | ${(after / before).toFixed(2)}x`);
}
