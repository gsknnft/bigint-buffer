import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import BN from 'bn.js';
import * as conv from '../src/conversion.js';
import * as rootLib from '../src/index.js';

type BenchCase = {
  name: string;
  fn: () => unknown;
};

type BenchResult = {
  name: string;
  opsPerSec: number;
  nsPerOp: number;
  runs: number;
};

function runCase(test: BenchCase, targetMs = 300): BenchResult {
  // Warmup
  for (let i = 0; i < 2000; i++) test.fn();

  let iterations = 1024;
  let elapsed: number;

  while (true) {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) test.fn();
    elapsed = performance.now() - start;
    if (elapsed >= targetMs || iterations >= (1 << 24)) break;
    iterations *= 2;
  }

  const opsPerSec = (iterations / elapsed) * 1000;
  const nsPerOp = (elapsed * 1e6) / iterations;
  return { name: test.name, opsPerSec, nsPerOp, runs: iterations };
}

function printResult(r: BenchResult): void {
  const ops = r.opsPerSec >= 100 ? r.opsPerSec.toFixed(0) : r.opsPerSec.toFixed(2);
  const ns = r.nsPerOp.toFixed(2);
  console.log(`${r.name}: ${ops} ops/s ${ns} ns/op (${r.runs} runs)`);
}

const smallHex = 'deadbeef';
const smallBuf = Buffer.from(smallHex, 'hex');
const smallString = `0x${smallHex}`;

const midHex = 'badc0ffee0ddf00d';
const midBuf = Buffer.from(midHex, 'hex');
const midString = `0x${midHex}`;

const hugeHex =
  'badc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00d';
const hugeBuf = Buffer.from(hugeHex, 'hex');
const hugeString = `0x${hugeHex}`;

const smallValue = 12345678n;
const largeValue = BigInt(
  '0xbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00d'
);

const bnSmallValue = new BN('12345678', 10);
const bnLargeValue = new BN(
  'badc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00dbadc0ffee0ddf00d',
  16
);

const bigIntToBufferWithStringBE = (n: bigint, width: number): Buffer => {
  if (width === 0) return Buffer.alloc(0);
  const hex = n.toString(16);
  return Buffer.from(hex.padStart(width * 2, '0').slice(-width * 2), 'hex');
};

const bigIntToBufferWithStringLE = (n: bigint, width: number): Buffer => {
  return bigIntToBufferWithStringBE(n, width).reverse();
};

const b1 = Buffer.from('0123456789ABCDEF0123456789ABCDEF', 'hex');
const b2 = Buffer.from('0123456789ABCDEF0123456789ABCDEF', 'hex');
const bn1 = new BN('0123456789ABCDEF0123456789ABCDEF', 'hex');
const bn2 = new BN('0123456789ABCDEF0123456789ABCDEF', 'hex');
const n1 = 0x0123456789ABCDEFn;
const n2 = 0x0123456789ABCDEFn;

const cases: BenchCase[] = [
  { name: 'no-op', fn: () => undefined },

  { name: 'bigint from hex string (small)', fn: () => BigInt(smallString) },
  { name: 'bigint from hex string from buffer (small)', fn: () => BigInt(`0x${smallBuf.toString('hex')}`) },
  { name: 'BN from hex string from buffer (small)', fn: () => new BN(smallBuf.toString('hex'), 16) },
  { name: 'LE bigint-buffer ToBigInt (small)', fn: () => conv.toBigIntLE(smallBuf) },
  { name: 'BE bigint-buffer ToBigInt (small)', fn: () => conv.toBigIntBE(smallBuf) },

  { name: 'bigint from hex string (mid, aligned)', fn: () => BigInt(midString) },
  { name: 'bigint from hex string from buffer (mid, aligned)', fn: () => BigInt(`0x${midBuf.toString('hex')}`) },
  { name: 'BN from hex string from buffer (mid, aligned)', fn: () => new BN(midBuf.toString('hex'), 16) },
  { name: 'LE bigint-buffer ToBigInt (mid, aligned)', fn: () => conv.toBigIntLE(midBuf) },
  { name: 'BE bigint-buffer ToBigInt (mid, aligned)', fn: () => conv.toBigIntBE(midBuf) },

  { name: 'bigint from hex string (huge)', fn: () => BigInt(hugeString) },
  { name: 'bigint from hex string from buffer (huge)', fn: () => BigInt(`0x${hugeBuf.toString('hex')}`) },
  { name: 'BN from hex string from buffer (huge)', fn: () => new BN(hugeBuf.toString('hex'), 16) },
  { name: 'LE bigint-buffer ToBigInt (huge)', fn: () => conv.toBigIntLE(hugeBuf) },
  { name: 'BE bigint-buffer ToBigInt (huge)', fn: () => conv.toBigIntBE(hugeBuf) },

  { name: 'LE bigint to hex string to buffer (small)', fn: () => bigIntToBufferWithStringLE(smallValue, 8) },
  { name: 'BE bigint to hex string to buffer (small)', fn: () => bigIntToBufferWithStringBE(smallValue, 8) },
  { name: 'BN to buffer (small)', fn: () => bnSmallValue.toArrayLike(Buffer, 'be', 8) },
  { name: 'LE bigint-buffer to buffer (small)', fn: () => conv.toBufferLE(smallValue, 8) },
  { name: 'BE bigint-buffer to buffer (small)', fn: () => conv.toBufferBE(smallValue, 8) },

  { name: 'LE bigint to hex string to buffer (large)', fn: () => bigIntToBufferWithStringLE(largeValue, 48) },
  { name: 'BE bigint to hex string to buffer (large)', fn: () => bigIntToBufferWithStringBE(largeValue, 48) },
  { name: 'BN to buffer (large)', fn: () => bnLargeValue.toArrayLike(Buffer, 'be', 48) },
  { name: 'LE bigint-buffer to buffer (large)', fn: () => conv.toBufferLE(largeValue, 48) },
  { name: 'BE bigint-buffer to buffer (large)', fn: () => conv.toBufferBE(largeValue, 48) },

  { name: 'LE bigint-buffer to buffer (large, truncated)', fn: () => conv.toBufferLE(largeValue, 8) },
  { name: 'BE bigint-buffer to buffer (large, truncated)', fn: () => conv.toBufferBE(largeValue, 8) },

  ...(() => {
    const scratchSmall = Buffer.alloc(1024);
    const scratchLarge = Buffer.alloc(4096);
    let offSmall = 0;
    let offLarge = 0;
    return [
      {
        name: 'BE toBufferBEInto (small, zero-alloc)',
        fn: () => {
          rootLib.toBufferBEInto(smallValue, 8, scratchSmall, offSmall);
          offSmall = (offSmall + 8) % (scratchSmall.length - 8);
        },
      },
      {
        name: 'LE toBufferLEInto (small, zero-alloc)',
        fn: () => {
          rootLib.toBufferLEInto(smallValue, 8, scratchSmall, offSmall);
          offSmall = (offSmall + 8) % (scratchSmall.length - 8);
        },
      },
      {
        name: 'BE toBufferBEInto (large, zero-alloc)',
        fn: () => {
          rootLib.toBufferBEInto(largeValue, 48, scratchLarge, offLarge);
          offLarge = (offLarge + 48) % (scratchLarge.length - 48);
        },
      },
    ];
  })(),

  { name: 'Buffer equality comparison', fn: () => b1.compare(b2) === 0 },
  { name: 'BN equality comparison', fn: () => bn1.eq(bn2) },
  { name: 'bigint equality comparison', fn: () => n1 === n2 },
  { name: 'BN multiply', fn: () => bn1.mul(bn2) },
  { name: 'bigint multiply', fn: () => n1 * n2 },
];

async function runComparison(safePath?: string): Promise<void> {
  const width = 32;
  const bytes = Buffer.from('00112233445566778899aabbccddeeff'.repeat(2), 'hex');
  const value = BigInt(`0x${bytes.toString('hex')}`);
  const scratch = Buffer.alloc(width);
  const compareCases: BenchCase[] = [
    { name: 'Package read', fn: () => rootLib.toBigIntBE(bytes) },
    { name: 'Package allocating write', fn: () => rootLib.toBufferBE(value, width) },
    {
      name: 'Package write into reused buffer',
      fn: () => {
        rootLib.toBufferBEInto(value, width, scratch);
        return scratch;
      },
    },
    { name: 'Hex-string read', fn: () => BigInt(`0x${bytes.toString('hex')}`) },
    { name: 'Hex-string write', fn: () => bigIntToBufferWithStringBE(value, width) },
  ];

  if (safePath) {
    const safe = await import(pathToFileURL(resolve(safePath)).href);
    compareCases.push(
      { name: 'bigint-buffer-safe read', fn: () => safe.toBigIntBE(bytes) },
      { name: 'bigint-buffer-safe write', fn: () => safe.toBufferBE(value, width) },
    );
  }

  console.log(`Node ${process.version}, ${process.platform}/${process.arch}, ${cpus()[0]?.model}`);
  console.log(`${width}-byte BE input, ${rootLib.isNative ? 'native addon' : 'JS fallback'}`);
  for (const test of compareCases) {
    const result = test.fn();
    const matches = typeof result === 'bigint'
      ? result === value
      : Buffer.isBuffer(result) && result.equals(bytes);
    if (!matches) throw new Error(`${test.name} produced a different result`);
    printResult(runCase(test));
  }
}

if (process.argv[2] === '--comparison') {
  await runComparison(process.argv[3]);
} else {
  for (const test of cases) {
    printResult(runCase(test));
  }
}
