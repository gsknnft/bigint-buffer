import { describe, expect, it } from "vitest";
import { detectLibc, handleNativeLoadFailure, nativeBinaryCandidates } from "../../src/converter.js";

describe("native fallback policy", () => {
  it("is silent by default because native acceleration is optional", () => {
    const warnings: string[] = [];
    expect(handleNativeLoadFailure(new Error("missing"), {}, (message) => warnings.push(message))).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it("emits one concise diagnostic only when debug is enabled", () => {
    const warnings: string[] = [];
    handleNativeLoadFailure(
      new Error("no linux-arm64 prebuild"),
      { BIGINT_BUFFER_DEBUG: "1" },
      (message) => warnings.push(message)
    );
    expect(warnings).toEqual([
      "bigint-buffer: native bindings unavailable; using pure JS fallback (no linux-arm64 prebuild)",
    ]);
  });

  it("honors the legacy silence override in debug mode", () => {
    const warnings: string[] = [];
    handleNativeLoadFailure(
      new Error("missing"),
      { BIGINT_BUFFER_DEBUG: "1", BIGINT_BUFFER_SILENT_NATIVE_FAIL: "1" },
      (message) => warnings.push(message)
    );
    expect(warnings).toEqual([]);
  });

  it("fails closed when native acceleration is explicitly required", () => {
    const cause = new Error("missing");
    expect(() => handleNativeLoadFailure(cause, { BIGINT_BUFFER_REQUIRE_NATIVE: "1" }))
      .toThrow("native bindings are required but unavailable");
  });
});

describe("libc detection", () => {
  const files = (map: Record<string, string>) => (file: string) => map[file];
  const none = () => false;

  it("is undefined off Linux", () => {
    expect(detectLibc("darwin", files({}), none)).toBeUndefined();
    expect(detectLibc("win32", files({}), none)).toBeUndefined();
  });

  it("reads the libc name from the ldd script", () => {
    expect(detectLibc("linux", files({ "/usr/bin/ldd": "exec /lib/ld-musl-x86_64.so.1 --list" }), none)).toBe("musl");
    expect(detectLibc("linux", files({ "/usr/bin/ldd": "# ldd for the GNU C Library" }), none)).toBe("glibc");
  });

  it("uses the running libc before distribution markers and leaves unknown libc untagged", () => {
    expect(detectLibc("linux", files({
      "/proc/self/maps": "7fa000 r-xp 0 08:01 123 /lib/ld-musl-aarch64.so.1\n",
      "/usr/bin/ldd": "# ldd for the GNU C Library",
    }), none)).toBe("musl");
    expect(detectLibc("linux", files({
      "/proc/self/maps": "7fb000 r-xp 0 08:01 124 /lib64/ld-linux-x86-64.so.2\n",
      "/usr/bin/ldd": "# musl",
    }), none)).toBe("glibc");
    expect(detectLibc("linux", files({}), (f) => f === "/etc/alpine-release")).toBe("musl");
    expect(detectLibc("linux", files({}), none)).toBeUndefined();
    expect(detectLibc("linux", files({ "/usr/bin/ldd": "unrecognised" }), none)).toBeUndefined();
  });
});

describe("native binary candidates", () => {
  const rel = (paths: string[]) =>
    paths.map((p) => p.split("\\").join("/").replace(/^.*?\/root\//, ""));

  it("prefers local builds, then the libc-matched prebuild, then an untagged prebuild", () => {
    expect(rel(nativeBinaryCandidates("/x/root", "linux", "arm64", "musl"))).toEqual([
      "build/Release/bigint_buffer.node",
      "dist/build/Release/bigint_buffer.node",
      "prebuilds/linux-arm64/@gsknnft+bigint-buffer.musl.node",
      "prebuilds/linux-arm64/@gsknnft+bigint-buffer.node",
    ]);
  });

  it("never offers the other libc's prebuild", () => {
    const glibc = nativeBinaryCandidates("/x/root", "linux", "x64", "glibc").join("\n");
    expect(glibc).not.toContain(".musl.node");
    const musl = nativeBinaryCandidates("/x/root", "linux", "x64", "musl").join("\n");
    expect(musl).not.toContain(".glibc.node");
  });

  it("uses untagged prebuilds on macOS and Windows", () => {
    expect(rel(nativeBinaryCandidates("/x/root", "darwin", "arm64", undefined)).slice(2)).toEqual([
      "prebuilds/darwin-arm64/@gsknnft+bigint-buffer.node",
    ]);
    expect(rel(nativeBinaryCandidates("/x/root", "win32", "arm64", undefined)).slice(2)).toEqual([
      "prebuilds/win32-arm64/@gsknnft+bigint-buffer.node",
    ]);
  });
});
