# Benchmark Snapshot

## 2.5.0 write audit

December 5, 2026, Node 24.22.1 on Windows x64, Intel Core Ultra 7 155U. The benchmark checks output bytes before timing and reports medians from five samples of at least 70 ms per implementation, alternating sample order. Baseline is the original 2.5.0 candidate at `02845b4`. Throughput is in millions of operations per second.

| `/js` workload | Baseline | Audited |
|---|---:|---:|
| 8-byte BE, allocating | 8.340 | 8.120 |
| 16-byte BE, allocating | 4.903 | 5.027 |
| 32-byte BE, allocating | 4.038 | 3.846 |
| 64-byte BE, allocating | 2.897 | 2.733 |
| 64-byte LE, reused buffer | 1.739 | 2.428 |
| 256-byte BE, allocating | 1.343 | 1.266 |
| 1 Mibit value truncated to a 32-byte BE result | 0.003 | 3.378 |
| Small positive value, padded to 4 KiB BE | 0.155 | 0.462 |
| Small negative value, sign-extended to 4 KiB BE | 0.096 | 0.389 |

Common allocating writes ranged from 6% slower to 3% faster on this machine. Reused writes avoid an extra Buffer view in JavaScript, and the largest gains come from avoiding width-sized temporary values and formatting only the bits that reach the output. These measurements are for Node.

```bash
git worktree add --detach ../bigint-buffer-250-baseline 02845b4
npm --prefix ../bigint-buffer-250-baseline ci --ignore-scripts
npm --prefix ../bigint-buffer-250-baseline run build
npm run build
node bench/write.bench.mjs ../bigint-buffer-250-baseline/dist/js.js
```

## 2.4.0 release candidate

Measured on December 4, 2026, with Node 24.22.1 on Windows x64 and an Intel Core Ultra 7 155U. The runner checks results against fixture bytes or a reference before timing. It reports the median and range of five samples of at least 80 ms, alternating the order between samples. These are steady-state measurements on one machine.

### Fixed-width big-endian conversions

Millions of operations per second. Each write in this table allocates a new Buffer.

| Width | 2.3.1 native read / write | 2.4.0 native read / write | 2.3.1 `/js` read / write | 2.4.0 `/js` read / write | Buffer + hex read / write |
|---|---:|---:|---:|---:|---:|
| 8 bytes | 10.53 / 8.99 | 10.18 / 8.74 | 20.25 / 6.43 | 17.79 / 6.68 | 3.01 / 5.81 |
| 32 bytes | 10.43 / 7.64 | 10.25 / 7.71 | 3.74 / 2.15 | 3.60 / 2.09 | 2.52 / 3.74 |
| 33 bytes | 9.14 / 6.76 | 8.79 / 7.07 | 3.35 / 1.95 | 3.21 / 1.92 | 2.53 / 3.67 |

On this machine, the JavaScript path led the 8-byte reads. Native led the 32- and 33-byte reads and allocating writes. The hex baseline was faster than `/js` for allocating writes at those two widths. The 2.4.0 native 32-byte read ranged from 10.06 to 10.40 million/s, and the `/js` read ranged from 2.72 to 3.69 million/s.

For batches of 256 eight-byte records, `/js` read **25.62 million records/s** and wrote into reused storage at **9.63 million records/s**. The corresponding scalar loops reached 12.19 and 6.76 million records/s.

### Compact codecs

Millions of operations per second through `/js`. The baseline is the pre-audit candidate at `36f0f49`. Encodes in this table allocate a new Buffer.

| Fixture | Baseline decode / encode | Audited decode / encode |
|---|---:|---:|
| CompactSize, 50,000 | 5.70 / 3.77 | 5.45 / 4.44 |
| CompactSize, 64-bit | 4.22 / 2.65 | 4.18 / 3.10 |
| SCALE, four-byte mode | 5.91 / 3.65 | 5.71 / 4.24 |
| SCALE, eight payload bytes | 2.79 / 1.32 | 3.84 / 2.18 |
| SCALE, 67 payload bytes | 0.41 / 0.29 | 1.15 / 0.61 |

CompactSize encoders calculate the width once. SCALE large integers use 64-bit reads and writes for whole words. The 67-byte SCALE decode was about **2.8×** as fast as the baseline.

### Reproduce

Use a machine with a loadable native binary in both the current checkout and the published 2.3.1 package.

```bash
git worktree add --detach ../bigint-buffer-before-audit 36f0f49
npm --prefix ../bigint-buffer-before-audit ci --ignore-scripts
npm --prefix ../bigint-buffer-before-audit run build
npm run build
mkdir -p .rollup.cache/release-bench
npm pack @gsknnft/bigint-buffer@2.3.1 --pack-destination .rollup.cache/release-bench
tar -xf .rollup.cache/release-bench/gsknnft-bigint-buffer-2.3.1.tgz -C .rollup.cache/release-bench
node bench/release.bench.mjs .rollup.cache/release-bench/package ../bigint-buffer-before-audit/dist
```

## Historical snapshot

Environment:
- Package: `@gsknnft/bigint-buffer@1.5.0`
- Runtime: `Node 24` on `win32 x64`
- Runner: `tsx src/index.bench.ts`
- Date: `2026-02-20`

## Results (ops/s, ns/op)

- LE bigint-buffer ToBigInt (small): 11,557,896 ops/s, 86.52 ns/op
- BE bigint-buffer ToBigInt (small): 11,645,445 ops/s, 85.87 ns/op
- LE bigint-buffer ToBigInt (mid, aligned): 10,877,869 ops/s, 91.93 ns/op
- BE bigint-buffer ToBigInt (mid, aligned): 10,869,145 ops/s, 92.00 ns/op
- LE bigint-buffer ToBigInt (huge): 7,476,468 ops/s, 133.75 ns/op
- BE bigint-buffer ToBigInt (huge): 7,522,035 ops/s, 132.94 ns/op

- LE bigint-buffer to buffer (small): 10,261,093 ops/s, 97.46 ns/op
- BE bigint-buffer to buffer (small): 9,572,074 ops/s, 104.47 ns/op
- LE bigint-buffer to buffer (large): 7,372,083 ops/s, 135.65 ns/op
- BE bigint-buffer to buffer (large): 7,329,966 ops/s, 136.43 ns/op
- LE bigint-buffer to buffer (large, truncated): 9,472,302 ops/s, 105.57 ns/op
- BE bigint-buffer to buffer (large, truncated): 10,317,251 ops/s, 96.93 ns/op

- BN to buffer (large): 5,555,777 ops/s, 179.99 ns/op
- BN multiply: 5,346,543 ops/s, 187.04 ns/op
- bigint multiply: 31,271,348 ops/s, 31.98 ns/op

## Reproduce

```bash
pnpm run benchmark
```
