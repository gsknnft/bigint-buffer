import { Buffer } from "buffer";

export type PathModule = typeof import("path");
export type FsModule = typeof import("fs");
export type BindingsLoader = ((name: string) => unknown) &
  ((options: { bindings: string; module_root?: string }) => unknown);

export interface ConverterInterface {
  toBigInt: (buf: Buffer, bigEndian?: boolean) => bigint;
  fromBigInt: (num: bigint, buf: Buffer, bigEndian?: boolean) => Buffer;
}

export let isNative = false;
let nativeLoadError: unknown;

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
    tryResolve("@gsknnft/bigint-buffer/dist/index.cjs") ??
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
/* c8 ignore stop */

/* c8 ignore start */
const candidateRoots = (): string[] => {
  if (!path || !__dirname) return [];
  const p = path;
  const d: string = __dirname;

  const seen = new Set<string>();
  const add = (candidate: string | undefined | null) => {
    if (!candidate) return;
    const normalized = p.resolve(candidate);
    if (!seen.has(normalized)) {
      seen.add(normalized);
    }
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
  if (process.env.BIGINT_BUFFER_DEBUG) {
    console.log("bigint-buffer: candidateRoots:", roots);
  }
  return roots;
};

export const findModuleRoot = (): string | undefined => {
  if (!path || !fs) return undefined;
  for (const root of candidateRoots()) {
    const candidate = path.join(root, "build", "Release", "bigint_buffer.node");
    if (process.env.BIGINT_BUFFER_DEBUG) {
      console.log("bigint-buffer: checking for native at", candidate);
    }
    if (fs.existsSync(candidate)) {
      if (process.env.BIGINT_BUFFER_DEBUG) {
        console.log("bigint-buffer: found native at", candidate);
      }
      return root;
    }
    const distCandidate = path.join(
      root,
      "dist",
      "build",
      "Release",
      "bigint_buffer.node"
    );
    if (process.env.BIGINT_BUFFER_DEBUG) {
      console.log("bigint-buffer: checking for native at", distCandidate);
    }
    if (fs.existsSync(distCandidate)) {
      if (process.env.BIGINT_BUFFER_DEBUG) {
        console.log("bigint-buffer: found native at", distCandidate);
      }
      return path.join(root, "dist");
    }
  }
  if (process.env.BIGINT_BUFFER_DEBUG) {
    console.warn(
      "bigint-buffer: native binary not found in any candidate root"
    );
  }
  return undefined;
};
/* c8 ignore stop */

/**
 * Resolve the various shapes that `require("bindings")` can take across the
 * CJS/ESM interop landscape. Exported only so unit tests can exercise each
 * shape branch — not part of the public API surface.
 * @internal
 */
export const resolveBindings = (candidate: unknown): BindingsLoader => {
  if (typeof candidate === "function") {
    return candidate as BindingsLoader;
  }
  if (candidate && typeof candidate === "object") {
    const maybeDefault = (candidate as { default?: unknown }).default;
    if (typeof maybeDefault === "function") {
      return maybeDefault as BindingsLoader;
    }
    if (
      maybeDefault &&
      typeof maybeDefault === "object" &&
      typeof (maybeDefault as { default?: unknown }).default === "function"
    ) {
      return (maybeDefault as { default: unknown }).default as BindingsLoader;
    }
  }
  throw new TypeError("bindings is not a function");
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

// Prefer a local build, then the platform prebuild that node-gyp-build would
// pick (prebuilds/<platform>-<arch>/, including glibc/musl tags). The caller
// still verifies the result stays inside the override directory.
function resolveOverrideBinary(
  directory: string,
  candidate: string,
  distCandidate: string,
): string {
  if (fs!.existsSync(candidate)) return candidate;
  if (fs!.existsSync(distCandidate)) return distCandidate;
  try {
    const nodeGypBuild = require!("node-gyp-build") as { resolve?: (dir: string) => string };
    if (typeof nodeGypBuild.resolve === "function") return nodeGypBuild.resolve(directory);
  } catch {
    // No prebuild for this platform, or node-gyp-build is not installed.
  }
  return distCandidate;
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
  const candidate = path.join(directory, "build", "Release", "bigint_buffer.node");
  const distCandidate = path.join(directory, "dist", "build", "Release", "bigint_buffer.node");
  const binary = fs.realpathSync(resolveOverrideBinary(directory, candidate, distCandidate));
  const relative = path.relative(directory, binary);
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    throw new Error("Native binding resolves outside BIGINT_BUFFER_NATIVE_PATH");
  }
  if (path.extname(binary) !== ".node" || !fs.statSync(binary).isFile()) {
    throw new Error("BIGINT_BUFFER_NATIVE_PATH must contain a native binary");
  }
  return require(binary) as ConverterInterface;
}

/* c8 ignore start */
const loadWithNodeGypBuild = (): ConverterInterface | undefined => {
  if (!path || !require) return undefined;
  const req = require;
  try {
    const load = req("node-gyp-build") as (
      dir: string
    ) => ConverterInterface;
    const pkgRoot = resolvePackageRoot();
    if (!pkgRoot) return undefined;
    return load(pkgRoot);
  } catch (err) {
    nativeLoadError = err;
    return undefined;
  }
};

export function loadNative(): ConverterInterface | undefined {
  nativeLoadError = undefined;
  if (!require) return undefined;
  if (process.env.BIGINT_BUFFER_DISABLE_NATIVE === "1") return undefined;
  const override = process.env.BIGINT_BUFFER_NATIVE_PATH;
  if (override !== undefined) {
    try {
      return loadNativeOverride(override);
    } catch (err) {
      return handleNativeLoadFailure(err);
    }
  }

  const req = require;
  // Prefer node-gyp-build (supports prebuilds) and fall back to bindings.
  const fromNodeGypBuild = loadWithNodeGypBuild();
  if (fromNodeGypBuild) return fromNodeGypBuild;

  try {
    const rawBindings = req("bindings");
    const bindings = resolveBindings(rawBindings);
    const pkgRoot = resolvePackageRoot();
    const moduleRoot = findModuleRoot() ?? pkgRoot;
    if (moduleRoot) {
      return bindings({
        bindings: "bigint_buffer",
        module_root: moduleRoot,
      }) as ConverterInterface;
    }

    return bindings("bigint_buffer") as ConverterInterface;
  } catch (err) {
    nativeLoadError = err;
    isNative = false;
    return handleNativeLoadFailure(nativeLoadError);
  }
}
/* c8 ignore stop */
