// 入口ごとの配信サイズ（圧縮後）を調べ，上限に収まっていれば，配布用のファイルを作る．
// 入口の一覧とビルドの内容は，配布物の検証（verifyDist.mjs）でも使う．
import { gzipSync } from "node:zlib";
import { realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

/** 配布物の中での名前と，元になるファイル． */
export const ENTRIES = {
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
export const OUTPUT_DIRECTORY = "dist";
const TARGET = "es2022";
const BYTES_PER_KILOBYTE = 1024;
const MAX_CORE_GZIP_BYTES = 7 * BYTES_PER_KILOBYTE;
const MAX_TOTAL_GZIP_BYTES = 68 * BYTES_PER_KILOBYTE;

/** 配布用のファイルの内容を作る．isWriting が false なら，書き込まずに内容だけを返す． */
export async function bundleDistribution({ isWriting }) {
  const { outputFiles } = await build({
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
    write: isWriting,
  });
  return outputFiles ?? [];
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

function toKilobytes(bytes) {
  return (bytes / BYTES_PER_KILOBYTE).toFixed(2);
}

/**
 * 入口を1つずつ増やしたときの大きさを表示し，上限を超えたものの説明を返す．
 * 後の入口は前の入口の処理を使い回すため，それぞれで増える分も示す．
 */
async function findOversizedEntries() {
  const names = Object.keys(ENTRIES);
  const sources = Object.values(ENTRIES);
  const totals = await Promise.all(
    names.map((_, index) => measureGzipBytes(sources.slice(0, index + 1))),
  );
  names.forEach((name, index) => {
    const added = toKilobytes(totals[index] - (totals[index - 1] ?? 0));
    const total = toKilobytes(totals[index]);
    console.log(`${name}: +${added} KB（ここまでの合計 ${total} KB，minify + gzip）`);
  });
  return [
    { label: "core/index", bytes: totals[names.indexOf("core/index")], limit: MAX_CORE_GZIP_BYTES },
    { label: "合計", bytes: totals.at(-1), limit: MAX_TOTAL_GZIP_BYTES },
  ]
    .filter(({ bytes, limit }) => bytes > limit)
    .map(({ label, bytes, limit }) => `${label}が ${toKilobytes(bytes)} KB で，上限の ${toKilobytes(limit)} KB を超えています`);
}

async function main() {
  // 先に大きさを調べ，上限を超えたときに，型定義のない作りかけの配布物を残さないようにする．
  const problems = await findOversizedEntries();
  if (problems.length > 0) {
    console.error(`サイズ予算超過: ${problems.join("，")}（${OUTPUT_DIRECTORY}/ は変えていません）`);
    process.exitCode = 1;
    return;
  }
  await rm(OUTPUT_DIRECTORY, { recursive: true, force: true });
  await bundleDistribution({ isWriting: true });
}

// 検証のために読み込まれたときは，ビルドを始めない．
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
