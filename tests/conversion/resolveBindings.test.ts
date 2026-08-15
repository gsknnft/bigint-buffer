import { describe, expect, it } from "vitest";
import { handleNativeLoadFailure, resolveBindings } from "../../src/converter.js";

describe("resolveBindings shape detection", () => {
  it("returns a function as-is", () => {
    const fn = () => undefined;
    expect(resolveBindings(fn)).toBe(fn);
  });

  it("unwraps a `{ default: fn }` ESM-interop shape", () => {
    const fn = () => undefined;
    expect(resolveBindings({ default: fn })).toBe(fn);
  });

  it("unwraps a `{ default: { default: fn } }` double-interop shape", () => {
    const fn = () => undefined;
    expect(resolveBindings({ default: { default: fn } })).toBe(fn);
  });

  it("throws TypeError on an unrecognized shape", () => {
    expect(() => resolveBindings(undefined)).toThrow(TypeError);
    expect(() => resolveBindings(null)).toThrow(TypeError);
    expect(() => resolveBindings({})).toThrow(TypeError);
    expect(() => resolveBindings({ default: 42 })).toThrow(TypeError);
    expect(() => resolveBindings({ default: { default: 42 } })).toThrow(TypeError);
    expect(() => resolveBindings(42)).toThrow(TypeError);
  });
});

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
