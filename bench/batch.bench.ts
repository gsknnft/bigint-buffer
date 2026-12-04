import { performance } from 'node:perf_hooks';
import * as lib from '../src/index.js';

// Records per call; results are per record.
const COUNT = 1024;

function nsPerRecord(fn: () => unknown, targetMs = 250): number {
  for (let i = 0; i < 50; i++) fn();
  let iterations = 16;
  for (;;) {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) fn();
    const elapsed = performance.now() - start;
    if (elapsed >= targetMs) return (elapsed * 1e6) / (iterations * COUNT);
    iterations *= 2;
  }
}

console.log(`${lib.isNative ? 'native addon' : 'JS fallback'}, ${COUNT} records per call, ns per record`);
console.log('width | scalar read | batch read | scalar write-into | batch write-into');
for (const width of [8, 16, 32]) {
  const source = Buffer.alloc(width * COUNT);
  for (let i = 0; i < source.length; i++) source[i] = (i * 131 + 7) & 0xff;
  const values = lib.toBigIntBEBatch(source, { width });
  const target = Buffer.alloc(source.length);

  const scalarRead = () => {
    const out = new Array<bigint>(COUNT);
    for (let i = 0; i < COUNT; i++) out[i] = lib.toBigIntBE(source.subarray(i * width, (i + 1) * width));
    return out;
  };
  const batchRead = () => lib.toBigIntBEBatch(source, { width });
  const scalarWrite = () => {
    for (let i = 0; i < COUNT; i++) lib.toBufferBEInto(values[i], width, target, i * width);
  };
  const batchWrite = () => lib.toBufferBEBatchInto(values, target, { width });

  const check = scalarRead();
  if (check.some((v, i) => v !== values[i])) throw new Error('read mismatch');
  batchWrite();
  if (!target.equals(source)) throw new Error('write mismatch');

  const row = [scalarRead, batchRead, scalarWrite, batchWrite].map((f) => nsPerRecord(f).toFixed(1));
  console.log(`${String(width).padStart(5)} | ${row.join(' | ')}`);
}
