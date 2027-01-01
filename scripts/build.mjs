// 配布用のファイルを作り，入口ごとの配信サイズ（圧縮後）を表示する．
import { gzipSync } from "node:zlib";
import { rm } from "node:fs/promises";
import { build } from "esbuild";

const ENTRIES = {
  "core/index": "src/core/index.ts",
  "fluid/index": "src/fluid/index.ts",
  "tide/index": "src/tide/index.ts",
  "react/index": "src/react/index.ts",
};
// 利用者側が用意するもの．配布物には含めない．
const EXTERNAL = ["react"];
const OUTPUT_DIRECTORY = "dist";
const TARGET = "es2022";
const BYTES_PER_KILOBYTE = 1024;

async function buildDistribution() {
  await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
  await build({
    entryPoints: ENTRIES,
    outdir: OUTPUT_DIRECTORY,
    bundle: true,
    // 共有ループが入口ごとに複製されないよう，共通部分を1つのファイルに分ける．
    splitting: true,
    format: "esm",
    target: TARGET,
    external: EXTERNAL,
    sourcemap: true,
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
  previousBytes = totalBytes;
}
