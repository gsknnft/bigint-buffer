// Refuses to publish unless every release prebuild is present. A local
// `npm publish` would otherwise ship only the host platform's binary (as
// happened with 2.2.0). Releases go through .github/workflows/release.yaml.
import { existsSync, readFileSync, statSync } from "node:fs";

const { name } = JSON.parse(readFileSync("package.json", "utf8"));
const file = name.replace("/", "+");
const expected = [
  ...["darwin-arm64", "darwin-x64", "win32-arm64", "win32-x64"].map(
    (target) => `prebuilds/${target}/${file}.node`,
  ),
  ...["linux-arm64", "linux-x64"].flatMap((target) =>
    ["glibc", "musl"].map((libc) => `prebuilds/${target}/${file}.${libc}.node`),
  ),
];

const missing = expected.filter((path) => !existsSync(path) || statSync(path).size === 0);
if (missing.length > 0) {
  console.error(
    `Refusing to publish: ${missing.length} of ${expected.length} prebuilds are missing:\n` +
      missing.map((path) => `  ${path}`).join("\n") +
      "\nPublish by pushing a v*.*.* tag so the release workflow builds every platform.",
  );
  process.exit(1);
}
console.log(`All ${expected.length} prebuilds present.`);
