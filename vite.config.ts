import { defineConfig } from "vite";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";

const nodeBuiltins = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];
const externalDeps = new Set(nodeBuiltins);
const require = createRequire(import.meta.url);

// Modes:
//   (default)  dist/            Node entry points with the optional native loader
//   browser    dist/browser/    browser entry points with the bundled Buffer polyfill
//   js         dist/js.js       the `/js` entry: same source as index.ts with the
//                               native loader replaced by a stub, built as one
//                               self-contained file so it never shares state with
//                               the native-enabled entry points
export default defineConfig(({ mode }) => {
  const browser = mode === "browser";
  const jsOnly = mode === "js";
  const alias = [];
  if (browser) alias.push({ find: /^buffer$/, replacement: require.resolve("buffer/") });
  if (jsOnly || browser) {
    alias.push({
      find: /^\.\/converter\.js$/,
      replacement: path.resolve(__dirname, "src/native-disabled.ts"),
    });
  }
  return {
    define: { __BIGINT_BUFFER_BROWSER__: JSON.stringify(browser) },
    resolve: { alias },
    build: {
      license: browser ? { fileName: "THIRD_PARTY_LICENSES.md" } : false,
      lib: {
        entry: jsOnly
          ? { js: path.resolve(__dirname, "src/index.ts") }
          : {
              index: path.resolve(__dirname, "src/index.ts"),
              conversion: path.resolve(__dirname, "src/conversion.ts"),
              ...(!browser && { converter: path.resolve(__dirname, "src/converter.ts") }),
            },
        formats: ["es"],
        fileName: (_format, entryName) => `${entryName}.js`,
      },
      outDir: browser ? "dist/browser" : "dist",
      // The js build adds one file next to the default build's output.
      emptyOutDir: !jsOnly,
      rollupOptions: {
        external: (id) => externalDeps.has(id) && !(browser && id === "buffer"),
        output: {
          // Keep the public entry points and their shared chunks separate.
          preserveModules: false,
          chunkFileNames: "[name].js",
        },
      },
    },
  };
});
