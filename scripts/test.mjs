// テストをまとめて変換し，Node標準のテスト機能で実行する．
import { spawnSync } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

const TEST_DIRECTORY = "test";
const OUTPUT_DIRECTORY = ".cache/test";
const IGNORED_DIRECTORIES = new Set(["browser"]);

async function collectTestFiles(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) {
        files.push(...(await collectTestFiles(join(directory, entry.name), join(prefix, entry.name))));
      }
    } else if (entry.name.endsWith(".test.ts")) {
      files.push(join(prefix, entry.name));
    }
  }
  return files;
}

const names = await collectTestFiles(TEST_DIRECTORY);
if (names.length === 0) {
  console.error(`${TEST_DIRECTORY} にテストがありません`);
  process.exit(1);
}
await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
let exitCode = 1;
try {
  await build({
    entryPoints: names.map((name) => join(TEST_DIRECTORY, name)),
    outdir: OUTPUT_DIRECTORY,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    format: "esm",
    platform: "node",
    // React などの外部の部品は，変換せずに node_modules から読み込む．
    packages: "external",
    sourcemap: "inline",
  });
  const outputs = names.map((name) => join(OUTPUT_DIRECTORY, name.replace(/\.ts$/, ".mjs")));
  const result = spawnSync(process.execPath, ["--enable-source-maps", "--test", ...outputs], {
    stdio: "inherit",
  });
  exitCode = result.status ?? 1;
} finally {
  await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
}
process.exit(exitCode);
