// 配布用のファイルを作り，入口ごとの配信サイズ（圧縮後）を表示する．
import { gzipSync } from "node:zlib";
import { rm } from "node:fs/promises";
import { build } from "esbuild";

const ENTRIES = {
  "core/index": "src/core/index.ts",
  "fluid/index": "src/fluid/index.ts",
  "flow/index": "src/flow/index.ts",
  "ripple/index": "src/ripple/index.ts",
  "veil/index": "src/veil/index.ts",
  "tide/index": "src/tide/index.ts",
  "swirl/index": "src/swirl/index.ts",
  "bead/index": "src/bead/index.ts",
  "wake/index": "src/wake/index.ts",
  "brim/index": "src/brim/index.ts",
  "plume/index": "src/plume/index.ts",
  "bridge/index": "src/bridge/index.ts",
  "swell/index": "src/swell/index.ts",
  "splash/index": "src/splash/index.ts",
  "bleed/index": "src/bleed/index.ts",
  "blot/index": "src/blot/index.ts",
  "crest/index": "src/crest/index.ts",
  "seam/index": "src/seam/index.ts",
  "well/index": "src/well/index.ts",
  "lens/index": "src/lens/index.ts",
  "weir/index": "src/weir/index.ts",
  "drip/index": "src/drip/index.ts",
  "recipes/index": "src/recipes/index.ts",
  "react/index": "src/react/index.ts",
};
// 利用者側が用意するもの．配布物には含めない．
const EXTERNAL = ["react"];
const OUTPUT_DIRECTORY = "dist";
const TARGET = "es2022";
const BYTES_PER_KILOBYTE = 1024;
const MAX_CORE_GZIP_BYTES = 7 * BYTES_PER_KILOBYTE;
const MAX_TOTAL_GZIP_BYTES = 65 * BYTES_PER_KILOBYTE;

async function buildDistribution() {
  await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
  await build({
    entryPoints: ENTRIES,
    outdir: OUTPUT_DIRECTORY,
    bundle: true,
    // 共有の描画ループやばね計算が入口ごとに複製されないよう，共通部分を分離する．
    splitting: true,
    format: "esm",
    target: TARGET,
    external: EXTERNAL,
    sourcemap: true,
    sourcesContent: false,
  });
}

/** 指定した入口をすべて読み込んだときの，圧縮後の大きさを求める． */
async function measureGzipBytes(entries) {
  const result = await build({
    stdin: {
      contents: entries.map((entry) => `export * from "./${entry}";`).join("\n"),
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: "esm",
    target: TARGET,
    external: EXTERNAL,
    minify: true,
    write: false,
  });
  return gzipSync(result.outputFiles[0].contents).length;
}

await buildDistribution();
// 入口を1つずつ増やし，それぞれで増える分も示す．後の入口は前の入口の処理を使い回す．
let loaded = [];
let previousBytes = 0;
for (const [name, entry] of Object.entries(ENTRIES)) {
  loaded = [...loaded, entry];
  const totalBytes = await measureGzipBytes(loaded);
  const added = ((totalBytes - previousBytes) / BYTES_PER_KILOBYTE).toFixed(2);
  const total = (totalBytes / BYTES_PER_KILOBYTE).toFixed(2);
  console.log(`${name}: +${added} KB（ここまでの合計 ${total} KB，minify + gzip）`);
  if (name === "core/index" && totalBytes > MAX_CORE_GZIP_BYTES) {
    console.error(`サイズ予算超過: ${name} が ${MAX_CORE_GZIP_BYTES / BYTES_PER_KILOBYTE} KB を超えています`);
    process.exit(1);
  }
  previousBytes = totalBytes;
}
if (previousBytes > MAX_TOTAL_GZIP_BYTES) {
  console.error(`サイズ予算超過: 合計が ${MAX_TOTAL_GZIP_BYTES / BYTES_PER_KILOBYTE} KB を超えています`);
  process.exit(1);
}
