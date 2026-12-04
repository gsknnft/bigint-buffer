import { copyFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("native loading policy", () => {
  it("disables native loading in both entry points even when native is required", async () => {
    vi.stubEnv("BIGINT_BUFFER_REQUIRE_NATIVE", "1");
    vi.stubEnv("BIGINT_BUFFER_NATIVE_PATH", "invalid-relative-path");
    vi.stubEnv("BIGINT_BUFFER_DISABLE_NATIVE", "1");

    const lib = await import("../src/index.js");
    const conversion = await import("../src/conversion.js");
    expect(lib.isNative).toBe(false);
    expect(lib.toBigIntBE(Buffer.from([1, 2]))).toBe(258n);
    expect(conversion.toBigIntBE(Buffer.from([1, 2]))).toBe(258n);
  });

  it.each([
    "relative",
    `${process.cwd()}${sep}unused${sep}..`,
  ])("validates the override before loading a native addon (%s)", async (override) => {
    vi.stubEnv("BIGINT_BUFFER_DISABLE_NATIVE", "0");
    vi.stubEnv("BIGINT_BUFFER_REQUIRE_NATIVE", "1");
    vi.stubEnv("BIGINT_BUFFER_NATIVE_PATH", override);

    await expect(import("../src/index.js")).rejects.toMatchObject({
      cause: { message: expect.stringContaining("must be an absolute directory") },
    });
  });

  it("loads the platform prebuild from an override without build/Release", async () => {
    const { resolve } = (await import("node-gyp-build")).default as { resolve: (dir: string) => string };
    let prebuild: string;
    try {
      prebuild = resolve(process.cwd());
    } catch {
      return; // no prebuild for this platform in the checkout
    }
    if (!prebuild.includes(`${sep}prebuilds${sep}`)) return;

    const scratch = mkdtempSync(join(tmpdir(), "bigint-buffer-native-"));
    try {
      const target = join(scratch, prebuild.slice(process.cwd().length + 1));
      mkdirSync(join(target, ".."), { recursive: true });
      copyFileSync(prebuild, target);

      vi.stubEnv("BIGINT_BUFFER_DISABLE_NATIVE", "0");
      vi.stubEnv("BIGINT_BUFFER_REQUIRE_NATIVE", "1");
      vi.stubEnv("BIGINT_BUFFER_NATIVE_PATH", scratch);

      const lib = await import("../src/index.js");
      expect(lib.isNative).toBe(true);
      expect(lib.toBigIntBE(lib.toBufferBE(2n ** 100n, 16))).toBe(2n ** 100n);
    } finally {
      try {
        rmSync(scratch, { recursive: true, force: true });
      } catch {
        // Windows keeps a loaded .node file locked until the process exits.
      }
    }
  });

  it("rejects a binary reached through a directory link outside the override", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "bigint-buffer-native-"));
    try {
      const root = join(scratch, "root");
      const external = join(scratch, "external");
      mkdirSync(join(root, "build"), { recursive: true });
      mkdirSync(external);
      writeFileSync(join(external, "bigint_buffer.node"), "");
      symlinkSync(external, join(root, "build", "Release"), "junction");

      vi.stubEnv("BIGINT_BUFFER_DISABLE_NATIVE", "0");
      vi.stubEnv("BIGINT_BUFFER_REQUIRE_NATIVE", "1");
      vi.stubEnv("BIGINT_BUFFER_NATIVE_PATH", root);

      await expect(import("../src/conversion.js")).rejects.toMatchObject({
        cause: { message: expect.stringContaining("resolves outside") },
      });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
