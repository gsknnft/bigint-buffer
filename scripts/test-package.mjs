import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const npm = process.env.npm_execpath;
assert.ok(npm, "Run this check with npm run test:package");

const scratch = mkdtempSync(join(tmpdir(), "bigint-buffer-package-"));
try {
  const npmRun = (args, options) =>
    execFileSync(process.execPath, [npm, ...args], { encoding: "utf8", ...options });
  const [pack] = JSON.parse(npmRun(["pack", "--json", "--pack-destination", scratch]));
  for (const path of ["dist/browser/index.js", "dist/browser/conversion.js", "dist/browser/THIRD_PARTY_LICENSES.md"]) {
    assert.ok(pack.files.some((file) => file.path === path), `Tarball is missing ${path}`);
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
  if (process.env.TEST_PACKAGE_NATIVE === "1") {
    assert.ok(
      pack.files.some((file) => file.path.startsWith("prebuilds/") && file.path.endsWith(".node")),
      "Tarball has no prebuilds",
    );
    const { BIGINT_BUFFER_DISABLE_NATIVE: _ignored, ...env } = process.env;
    execFileSync(process.execPath, ["--input-type", "module", "--eval", `
      import * as lib from "@gsknnft/bigint-buffer";
      const n = 2n ** 200n + 5n;
      if (!lib.isNative || lib.toBigIntBE(lib.toBufferBE(n, 32)) !== n) {
        throw new Error("Packed native prebuild failed");
      }
    `], {
      cwd: scratch,
      env: { ...env, BIGINT_BUFFER_REQUIRE_NATIVE: "1" },
      stdio: "inherit",
    });
    console.log(`Packed native prebuild loaded on ${process.platform}-${process.arch}`);
  }
  console.log(`Packed install passed on Node ${process.version}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
