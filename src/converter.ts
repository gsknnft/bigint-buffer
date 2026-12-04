import { Buffer } from "buffer";

export type PathModule = typeof import("path");
export type FsModule = typeof import("fs");

export interface ConverterInterface {
  toBigInt: (buf: Buffer, bigEndian?: boolean) => bigint;
  fromBigInt: (num: bigint, buf: Buffer, bigEndian?: boolean) => Buffer;
}

export let isNative = false;

export const IS_BROWSER =
  typeof globalThis !== "undefined" &&
  typeof (globalThis as { document?: unknown }).document !== "undefined";

// Keep Node builtins out of the static import graph for browser consumers.
let __dirname: string | undefined;
let require: NodeJS.Require | undefined;
let path: PathModule | undefined;
let fs: FsModule | undefined;

if (typeof process !== "undefined" && process.versions?.node && !IS_BROWSER) {
  // Synchronous builtin access (Node 22.3+) avoids top-level await and keeps
  // this ESM module require()-able from CJS consumers.
  const getBuiltin = (
    process as unknown as { getBuiltinModule?: (id: string) => unknown }
  ).getBuiltinModule;
  const moduleMod = getBuiltin
    ? (getBuiltin.call(process, "node:module") as typeof import("node:module"))
    : undefined;
  const urlMod = getBuiltin
    ? (getBuiltin.call(process, "node:url") as typeof import("node:url"))
    : undefined;
  if (moduleMod && urlMod) {
    const nodeFilename = urlMod.fileURLToPath(import.meta.url) as string;
    const lastSep = Math.max(
      nodeFilename.lastIndexOf("/"),
      nodeFilename.lastIndexOf("\\")
    );
    const nodeRequire = moduleMod.createRequire(import.meta.url) as NodeJS.Require;
    __dirname = lastSep >= 0 ? nodeFilename.slice(0, lastSep) : nodeFilename;
    require = nodeRequire;
    path = nodeRequire("path") as PathModule;
    fs = nodeRequire("fs") as FsModule;
  }
}

const debug = (...args: unknown[]): void => {
  if (process.env.BIGINT_BUFFER_DEBUG) console.log("bigint-buffer:", ...args);
};

/* c8 ignore start */
const resolvePackageRoot = (): string | undefined => {
  if (!path || !fs || !__dirname) return undefined;

  let searchDir: string = __dirname;
  while (true) {
    const nmCandidate = path.join(
      searchDir,
      "node_modules",
      "@gsknnft",
      "bigint-buffer",
      "package.json"
    );
    if (fs.existsSync(nmCandidate)) {
      return path.dirname(nmCandidate);
    }
    const parent = path.dirname(searchDir);
    if (parent === searchDir) break;
    searchDir = parent;
  }

  const canResolve =
    typeof require === "function" &&
    typeof (require as unknown as { resolve?: unknown }).resolve === "function";

  const tryResolve = (id: string): string | undefined => {
    if (!canResolve) return undefined;
    try {
      return (require as unknown as { resolve: (id: string) => string }).resolve(id);
    } catch {
      return undefined;
    }
  };

  const entry =
    tryResolve("@gsknnft/bigint-buffer") ??
    tryResolve("@gsknnft/bigint-buffer/dist/index.js");

  let dir: string = entry ? path.dirname(entry) : __dirname;
  while (true) {
    const pkgPath = path.join(dir, "package.json");
    if (fs.existsSync(pkgPath)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return undefined;
};

const candidateRoots = (): string[] => {
  if (!path || !__dirname) return [];
  const p = path;
  const d: string = __dirname;

  const seen = new Set<string>();
  const add = (candidate: string | undefined | null) => {
    if (!candidate) return;
    seen.add(p.resolve(candidate));
  };

  const pkgRoot = resolvePackageRoot();
  const resourcesPath =
    typeof process !== "undefined" &&
    (process as { resourcesPath?: string }).resourcesPath;

  // installed package root and its dist output
  add(pkgRoot);
  add(pkgRoot ? p.join(pkgRoot, "dist") : undefined);

  // electron packaged path (asar unpacked)
  add(
    resourcesPath
      ? p.join(
          resourcesPath,
          "app.asar.unpacked",
          "node_modules",
          "@gsknnft",
          "bigint-buffer"
        )
      : undefined
  );

  // relative to compiled artifacts or source
  add(p.resolve(d, ".."));
  add(p.resolve(d, "../.."));
  add(p.resolve(d, "../../.."));
  add(p.resolve(d, "../../../.."));
  add(p.resolve(d, "../../../../.."));

  const roots = Array.from(seen);
  debug("candidateRoots:", roots);
  return roots;
};
/* c8 ignore stop */

// ---------------------------------------------------------------------------
// Native binary resolution.
//
// Replaces `node-gyp-build` and `bindings` with an exact-name lookup:
//   1. <root>/build/Release/bigint_buffer.node        (npm run rebuild)
//   2. <root>/dist/build/Release/bigint_buffer.node   (rebuild synced into dist)
//   3. <root>/prebuilds/<platform>-<arch>/@gsknnft+bigint-buffer[.<libc>].node
// On Linux the libc-tagged prebuild is required to match the running libc, so
// a glibc binary is never loaded on musl (or vice versa). An untagged prebuild
// is accepted as a fallback for locally built `npm run prebuilds` output.
// No directory listing, no globbing: only these fixed names are ever loaded.
// ---------------------------------------------------------------------------

const PREBUILD_NAME = "@gsknnft+bigint-buffer";
const BUILD_NAME = "bigint_buffer.node";

export type Libc = "glibc" | "musl";

/**
 * Detect the C library on Linux. Reads the `ldd` script, which names its libc,
 * and falls back to Alpine's marker file. Returns undefined off Linux.
 * @internal
 */
export const detectLibc = (
  platform: string = process.platform,
  readText: (file: string) => string | undefined = (file) => {
    try {
      return fs?.readFileSync(file, "utf8");
    } catch {
      return undefined;
    }
  },
  exists: (file: string) => boolean = (file) => fs?.existsSync(file) ?? false,
): Libc | undefined => {
  if (platform !== "linux") return undefined;
  const ldd = readText("/usr/bin/ldd");
  if (ldd !== undefined) {
    if (ldd.includes("musl")) return "musl";
    if (/GNU C Library|GLIBC|glibc/.test(ldd)) return "glibc";
  }
  return exists("/etc/alpine-release") ? "musl" : "glibc";
};

/**
 * Candidate binary paths inside one root, in load-preference order.
 * @internal
 */
export const nativeBinaryCandidates = (
  root: string,
  platform: string = process.platform,
  arch: string = process.arch,
  libc: Libc | undefined = detectLibc(platform),
): string[] => {
  if (!path) return [];
  const prebuildDir = path.join(root, "prebuilds", `${platform}-${arch}`);
  return [
    path.join(root, "build", "Release", BUILD_NAME),
    path.join(root, "dist", "build", "Release", BUILD_NAME),
    ...(libc ? [path.join(prebuildDir, `${PREBUILD_NAME}.${libc}.node`)] : []),
    path.join(prebuildDir, `${PREBUILD_NAME}.node`),
  ];
};

/** First existing native binary inside `root`, or undefined. @internal */
export const resolveNativeBinary = (root: string): string | undefined => {
  if (!fs) return undefined;
  for (const candidate of nativeBinaryCandidates(root)) {
    debug("checking for native at", candidate);
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
};

/**
 * Root directory that contains a loadable native binary, or undefined.
 * Kept for compatibility; prefer resolveNativeBinary.
 */
export const findModuleRoot = (): string | undefined => {
  if (!path || !fs) return undefined;
  for (const root of candidateRoots()) {
    if (resolveNativeBinary(root)) return root;
  }
  debug("native binary not found in any candidate root");
  return undefined;
};

/**
 * Apply the native-addon fallback policy. Native acceleration is optional, so
 * an absent platform prebuild is quiet by default. Operators can request a
 * concise diagnostic or make the addon mandatory explicitly.
 * @internal
 */
export const handleNativeLoadFailure = (
  error: unknown,
  env: NodeJS.ProcessEnv = process.env,
  warn: (message: string) => void = console.warn
): undefined => {
  if (env.BIGINT_BUFFER_REQUIRE_NATIVE === "1") {
    throw new Error(
      "bigint-buffer: native bindings are required but unavailable",
      { cause: error }
    );
  }
  if (
    env.BIGINT_BUFFER_DEBUG === "1" &&
    env.BIGINT_BUFFER_SILENT_NATIVE_FAIL !== "1"
  ) {
    const detail = error instanceof Error ? ` (${error.message})` : "";
    warn(`bigint-buffer: native bindings unavailable; using pure JS fallback${detail}`);
  }
  return undefined;
};

let loadedBinary: string | undefined;

/**
 * Absolute path of the native binary that was loaded, or undefined when the
 * JS fallback is in use. Diagnostic only.
 * @internal
 */
export const nativeBinaryPath = (): string | undefined => loadedBinary;

function loadBinary(binary: string): ConverterInterface {
  const mod = require!(binary) as Partial<ConverterInterface>;
  if (typeof mod?.toBigInt !== "function" || typeof mod?.fromBigInt !== "function") {
    throw new Error(`${binary} is not a bigint-buffer native addon`);
  }
  loadedBinary = binary;
  isNative = true;
  debug("loaded native binary", binary);
  return mod as ConverterInterface;
}

function loadNativeOverride(root: string): ConverterInterface {
  if (!path || !fs || !require) {
    throw new Error("Native loading is unavailable");
  }
  const rootPrefix = path.parse(root).root;
  if (
    !path.isAbsolute(root) ||
    (process.platform === "win32" && (
      rootPrefix.length === 1 || /^[\\/]{2}[?.][\\/]/.test(root)
    )) ||
    root.split(process.platform === "win32" ? /[\\/]/ : "/").includes("..") ||
    root.includes("\0")
  ) {
    throw new Error("BIGINT_BUFFER_NATIVE_PATH must be an absolute directory without '..' segments");
  }

  const directory = fs.realpathSync(root);
  const resolved =
    resolveNativeBinary(directory) ??
    path.join(directory, "dist", "build", "Release", BUILD_NAME);
  const binary = fs.realpathSync(resolved);
  const relative = path.relative(directory, binary);
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    throw new Error("Native binding resolves outside BIGINT_BUFFER_NATIVE_PATH");
  }
  if (path.extname(binary) !== ".node" || !fs.statSync(binary).isFile()) {
    throw new Error("BIGINT_BUFFER_NATIVE_PATH must contain a native binary");
  }
  return loadBinary(binary);
}

/* c8 ignore start */
export function loadNative(): ConverterInterface | undefined {
  loadedBinary = undefined;
  isNative = false;
  if (!require || !path || !fs) return undefined;
  if (process.env.BIGINT_BUFFER_DISABLE_NATIVE === "1") return undefined;

  const override = process.env.BIGINT_BUFFER_NATIVE_PATH;
  if (override !== undefined) {
    try {
      return loadNativeOverride(override);
    } catch (err) {
      return handleNativeLoadFailure(err);
    }
  }

  let lastError: unknown;
  for (const root of candidateRoots()) {
    const binary = resolveNativeBinary(root);
    if (!binary) continue;
    try {
      return loadBinary(binary);
    } catch (err) {
      // A binary that exists but cannot load (wrong ABI/libc, corrupt file):
      // remember the error and keep looking in the remaining roots.
      debug("failed to load", binary, err instanceof Error ? err.message : err);
      lastError = err;
    }
  }
  return handleNativeLoadFailure(
    lastError ??
      new Error(
        `no native binary for ${process.platform}-${process.arch}` +
          (detectLibc() ? ` (${detectLibc()})` : "")
      )
  );
}
/* c8 ignore stop */
