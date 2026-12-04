import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const npm = process.env.npm_execpath;
assert.ok(npm, "Run this check with npm run test:package");
const verifyNative = process.env.TEST_PACKAGE_NATIVE === "1";
const releaseTarball = process.argv[2];
assert.ok(!releaseTarball || verifyNative, "A release tarball requires TEST_PACKAGE_NATIVE=1");

const scratch = mkdtempSync(join(tmpdir(), "bigint-buffer-package-"));
try {
  const npmRun = (args, options) =>
    execFileSync(process.execPath, [npm, ...args], { encoding: "utf8", ...options });
  const [pack] = JSON.parse(npmRun(["pack", "--json", "--pack-destination", scratch]));
  for (const path of ["dist/browser/index.js", "dist/browser/conversion.js", "dist/browser/THIRD_PARTY_LICENSES.md"]) {
    assert.ok(pack.files.some((file) => file.path === path), `Tarball is missing ${path}`);
  }
  if (verifyNative) {
    const name = pack.name.replace("/", "+");
    const expectedBinaries = [
      ...["darwin-arm64", "darwin-x64", "win32-arm64", "win32-x64"]
        .map((target) => `prebuilds/${target}/${name}.node`),
      ...["linux-arm64", "linux-x64"].flatMap((target) =>
        ["glibc", "musl"].map((libc) => `prebuilds/${target}/${name}.${libc}.node`),
      ),
    ];
    const binaries = pack.files.filter((file) => file.path.endsWith(".node"));
    assert.deepEqual(
      binaries.map((file) => file.path).sort(),
      expectedBinaries.sort(),
      "Tarball must contain exactly the eight release prebuilds",
    );
    assert.ok(binaries.every((file) => file.size > 0), "Tarball contains an empty prebuild");
    assert.ok(
      !pack.files.some(({ path }) =>
        path.startsWith("build/") ||
        /(?:^|\/)(?:Makefile|[^/]+\.(?:mk|o|obj|a|lib|exp|pdb|gypi))$/.test(path)
      ),
      "Tarball contains native build intermediates",
    );
  }
  writeFileSync(join(scratch, "package.json"), JSON.stringify({ private: true }));

  npmRun([
    "install",
    "--engine-strict",
    "--ignore-scripts=false",
    "--foreground-scripts",
    "--no-audit",
    "--no-fund",
    join(scratch, pack.filename),
  ], { cwd: scratch, stdio: "inherit" });

  const installed = join(scratch, "node_modules", "@gsknnft", "bigint-buffer");
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(manifest.gypfile, false);
  for (const hook of ["preinstall", "install", "postinstall"]) {
    assert.equal(manifest.scripts?.[hook], undefined, `Unexpected ${hook} hook`);
  }
  assert.deepEqual(manifest.dependencies ?? {}, {});

  for (const [format, load] of [
    ["module", `
      import * as lib from "@gsknnft/bigint-buffer";
      import * as conversion from "@gsknnft/bigint-buffer/conversion";
    `],
    ["commonjs", `
      const lib = require("@gsknnft/bigint-buffer");
      const conversion = require("@gsknnft/bigint-buffer/conversion");
    `],
  ]) {
    execFileSync(process.execPath, ["--input-type", format, "--eval", `
      ${load}
      if (lib.isNative || lib.toSignedBigIntLE(lib.toSignedBufferLE(-257n, 2)) !== -257n) {
        throw new Error("Packed root API failed");
      }
      if (conversion.toBigIntBE(Buffer.from([1, 2])) !== 258n) {
        throw new Error("Packed conversion API failed");
      }
    `], {
      cwd: scratch,
      env: { ...process.env, BIGINT_BUFFER_DISABLE_NATIVE: "1" },
      stdio: "inherit",
    });
  }

  // The /js entry must contain no native loading code at all, and must stay
  // pure JS even when native loading is required and a prebuild is present.
  const jsEntry = readFileSync(join(installed, "dist", "js.js"), "utf8");
  for (const needle of ["bindings", "node-gyp-build", "createRequire", "dlopen", "getBuiltinModule", ".node\""]) {
    assert.ok(!jsEntry.includes(needle), `dist/js.js references ${needle}`);
  }
  for (const [format, load] of [
    ["module", `import * as js from "@gsknnft/bigint-buffer/js";`],
    ["commonjs", `const js = require("@gsknnft/bigint-buffer/js");`],
  ]) {
    execFileSync(process.execPath, ["--input-type", format, "--eval", `
      ${load}
      const n = 2n ** 200n + 5n;
      if (js.isNative !== false) throw new Error("/js loaded the native addon");
      if (js.toBigIntBE(js.toBufferBE(n, 32)) !== n || js.toBigIntLE(js.toBufferLE(258n, 2)) !== 258n) {
        throw new Error("Packed /js API failed");
      }
      if (js.readULEB128(js.encodeULEB128(624485n)).value !== 624485n) {
        throw new Error("Packed /js LEB128 failed");
      }
    `], {
      cwd: scratch,
      env: { ...process.env, BIGINT_BUFFER_REQUIRE_NATIVE: "1", BIGINT_BUFFER_DISABLE_NATIVE: "0" },
      stdio: "inherit",
    });
  }
  if (verifyNative) {
    const env = { ...process.env, BIGINT_BUFFER_REQUIRE_NATIVE: "1" };
    delete env.BIGINT_BUFFER_DISABLE_NATIVE;
    delete env.BIGINT_BUFFER_NATIVE_PATH;
    execFileSync(process.execPath, ["--input-type", "module", "--eval", `
      import * as lib from "@gsknnft/bigint-buffer";
      const n = 2n ** 200n + 5n;
      if (!lib.isNative || lib.toBigIntBE(lib.toBufferBE(n, 32)) !== n) {
        throw new Error("Packed native prebuild failed");
      }
    `], {
      cwd: scratch,
      env,
      stdio: "inherit",
    });
    console.log(`Packed native prebuild loaded on ${process.platform}-${process.arch}`);
  }
  if (releaseTarball) {
    copyFileSync(join(scratch, pack.filename), releaseTarball, constants.COPYFILE_EXCL);
    console.log(`Verified release tarball: ${releaseTarball}`);
  }
  console.log(`Packed install passed on Node ${process.version}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
