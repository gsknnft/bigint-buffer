import { defineConfig } from "vite";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import { realpathSync } from "node:fs";

const nodeBuiltins = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];
const externalDeps = new Set(nodeBuiltins);
const require = createRequire(import.meta.url);
// On Windows a shell can report the drive letter in lower case ("c:\..."). If
// the entry paths and the resolved imports disagree on case, Rollup treats one
// file as two modules and duplicates the native loader. Use the on-disk
// spelling for both the project root and the entries.
const root = realpathSync.native(__dirname);
if (process.platform === "win32" && process.cwd().toLowerCase() === root.toLowerCase()) {
  process.chdir(root);
}

// Modes:
//   (default)  dist/            Node entry points with the optional native loader
//   browser    dist/browser/    browser entry points with the bundled Buffer polyfill
//   js         dist/js.js       the `/js` entry: same source as index.ts with the
//                               native loader replaced by a stub, built as one
//                               self-contained file so it never shares state with
//                               the native-enabled entry points
//   cjs        dist/cjs/        CommonJS copies of the Node entry points
//   js-cjs     dist/cjs/js.cjs  CommonJS copy of the `/js` entry
export default defineConfig(({ mode }) => {
  const browser = mode === "browser";
  const jsOnly = mode === "js" || mode === "js-cjs";
  const cjs = mode === "cjs" || mode === "js-cjs";
  const ext = cjs ? "cjs" : "js";
  const alias = [];
  if (browser) alias.push({ find: /^buffer$/, replacement: require.resolve("buffer/") });
  if (jsOnly || browser) {
    alias.push({
      find: /^\.\/converter\.js$/,
      replacement: path.resolve(root, "src/native-disabled.ts"),
    });
  }
  return {
    define: { __BIGINT_BUFFER_BROWSER__: JSON.stringify(browser) },
    resolve: { alias },
    build: {
      license: browser ? { fileName: "THIRD_PARTY_LICENSES.md" } : false,
      lib: {
        entry: jsOnly
          ? { js: path.resolve(root, "src/index.ts") }
          : {
              index: path.resolve(root, "src/index.ts"),
              conversion: path.resolve(root, "src/conversion.ts"),
              ...(!browser && { converter: path.resolve(root, "src/converter.ts") }),
            },
        formats: [cjs ? "cjs" : "es"],
        fileName: (_format, entryName) => `${entryName}.${ext}`,
      },
      outDir: browser ? "dist/browser" : cjs ? "dist/cjs" : "dist",
      // The js builds add one file next to their format's main output.
      emptyOutDir: !jsOnly,
      rollupOptions: {
        external: (id) => externalDeps.has(id) && !(browser && id === "buffer"),
        output: {
          // Keep the public entry points and their shared chunks separate.
          preserveModules: false,
          chunkFileNames: `[name].${ext}`,
          ...(cjs && { exports: "named" as const }),
        },
      },
    },
  };
});
