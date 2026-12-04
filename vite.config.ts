import { defineConfig } from "vite";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";

const nodeBuiltins = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];
const externalDeps = new Set(["bindings", "node-gyp-build", ...nodeBuiltins]);
const require = createRequire(import.meta.url);

export default defineConfig(({ mode }) => {
  const browser = mode === "browser";
  return {
    resolve: {
      alias: browser ? [{ find: /^buffer$/, replacement: require.resolve("buffer/") }] : [],
    },
    build: {
      license: browser ? { fileName: "THIRD_PARTY_LICENSES.md" } : false,
      lib: {
        entry: {
          index: path.resolve(__dirname, "src/index.ts"),
          conversion: path.resolve(__dirname, "src/conversion.ts"),
          converter: path.resolve(__dirname, "src/converter.ts"),
        },
        formats: ["es"],
        fileName: (_format, entryName) => `${entryName}.js`,
      },
      outDir: browser ? "dist/browser" : "dist",
      emptyOutDir: true,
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
