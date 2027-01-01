// テストをまとめて変換し，Node標準のテスト機能で実行する．
import { spawnSync } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

const TEST_DIRECTORY = "test";
const OUTPUT_DIRECTORY = ".cache/test";

const names = (await readdir(TEST_DIRECTORY)).filter((name) => name.endsWith(".test.ts"));
if (names.length === 0) {
  console.error(`${TEST_DIRECTORY} にテストがありません`);
  process.exit(1);
}
await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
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
process.exit(result.status ?? 1);
