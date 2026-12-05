// Copy dist/*.d.ts to dist/cjs/*.d.cts for the `require` export condition.
// TypeScript treats a .d.ts in a "type": "module" package as ESM, so CommonJS
// consumers need .d.cts files whose relative imports point at other .cjs files.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = new URL("../dist/", import.meta.url);
const out = new URL("cjs/", dist);
mkdirSync(out, { recursive: true });

const declarations = readdirSync(dist).filter((name) => name.endsWith(".d.ts"));
if (declarations.length === 0) throw new Error("No declarations in dist/; run npm run declare first");

for (const name of declarations) {
  const source = readFileSync(new URL(name, dist), "utf8");
  const rewritten = source.replace(
    /(["'])(\.\.?\/[^"']+)\.js\1/g,
    (_match, quote, specifier) => `${quote}${specifier}.cjs${quote}`,
  );
  writeFileSync(new URL(name.replace(/\.d\.ts$/, ".d.cts"), out), rewritten);
}
console.log(`emit-cjs-types: wrote ${declarations.length} declarations to ${join("dist", "cjs")}`);
