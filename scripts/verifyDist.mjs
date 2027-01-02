// 配布物 dist/ が，今のソースから作られていて，package.json の exports 通りに読み込めるかを検証する．
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { ENTRIES, OUTPUT_DIRECTORY, bundleDistribution } from "./build.mjs";

const EXPECTED_EXPORTS = {
  ".": [
    "animate",
    "enableDrag",
    "VelocityTracker",
    "SpringValue",
    "DEFAULT_SPRING",
    "SPRING_PRESETS",
    "fromPhysicalSpring",
    "toPhysicalSpring",
    "startTask",
    "stopTask",
    "isLoopRunning",
    "prefersReducedMotion",
    "onReducedMotionChange",
  ],
  "./fluid": [
    "createFluid",
    "Fluid",
    "FluidSurface",
    "traceContour",
    "sampleField",
    "createStrand",
    "prepareStrand",
  ],
  "./flow": ["createFlow", "Flow"],
  "./ripple": ["createRipple", "Ripple"],
  "./veil": ["createVeil", "Veil"],
  "./tide": ["createTide", "Tide"],
  "./swirl": ["createSwirl", "Swirl"],
  "./bead": ["createBead", "Bead"],
  "./wake": ["createWake", "Wake"],
  "./brim": ["createBrim", "Brim"],
  "./plume": ["createPlume", "Plume"],
  "./bridge": ["createBridge", "Bridge"],
  "./swell": ["createSwell", "Swell"],
  "./splash": ["createSplash", "Splash"],
  "./bleed": ["createBleed", "Bleed"],
  "./blot": ["createBlot", "Blot"],
  "./crest": ["createCrest", "Crest"],
  "./seam": ["createSeam", "Seam"],
  "./well": ["createWell", "Well"],
  "./lens": ["createLens", "Lens"],
  "./weir": ["createWeir", "Weir"],
  "./drip": ["createDrip", "Drip"],
  "./recipes": [
    "LIQUID_DESIGN_COUNT",
    "getLiquidRecipe",
    "hasLiquidRecipe",
    "listLiquidDesigns",
    "attachLiquid",
    "attachLiquidAll",
  ],
  "./react": [
    "useMotion",
    "useDrag",
    "useFluid",
    "useFluidShape",
    "useFlow",
    "useRipple",
    "useVeil",
    "useTide",
    "useSwirl",
    "useBead",
    "useWake",
    "useBrim",
    "usePlume",
    "useBridge",
    "useSwell",
    "useSplash",
    "useBleed",
    "useBlot",
    "useCrest",
    "useSeam",
    "useWell",
    "useLens",
    "useWeir",
    "useDrip",
    "useLiquid",
  ],
};

const TYPE_COMPILER = "node_modules/.bin/tsc";
const TYPES_CONFIG = "tsconfig.build.json";

/** ビルドの入口の名前（例: "fluid/index"）を，公開パス（例: "./fluid"）に直す． */
function toSubpath(entryName) {
  const folder = entryName.replace(/\/index$/, "");
  return folder === "core" ? "." : `./${folder}`;
}

/** package.json，ビルドの入口，この検証の一覧が，同じ公開パスを持つかを確かめる． */
function verifySubpaths(packageExports) {
  const expected = Object.keys(EXPECTED_EXPORTS).sort();
  const message = (place) => `${place}と verifyDist.mjs の公開パスが一致しません`;
  assert.deepEqual(Object.keys(packageExports).sort(), expected, message("package.json の exports "));
  assert.deepEqual(Object.keys(ENTRIES).map(toSubpath).sort(), expected, message("build.mjs の入口"));
  for (const name of Object.keys(ENTRIES)) {
    const subpath = toSubpath(name);
    const paths = {
      types: `./${OUTPUT_DIRECTORY}/${name}.d.ts`,
      import: `./${OUTPUT_DIRECTORY}/${name}.js`,
    };
    assert.deepEqual(packageExports[subpath], paths, `${subpath} の指すファイルが違います`);
  }
}

/** フォルダの中にあるすべてのファイルの内容を，フォルダからの相対パスごとに読む． */
async function readFiles(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile())
    // parentPath は Node.js 20.12 で加わったため，それより前の版では path を使う．
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name));
  const texts = await Promise.all(paths.map((path) => readFile(path, "utf8")));
  return new Map(paths.map((path, index) => [relative(directory, path), texts[index]]));
}

/** 今のソースから作られる型定義を，配布物には触れずに，一時フォルダへ作って読む． */
async function emitTypes() {
  const directory = await mkdtemp(join(tmpdir(), "suminagashi-types-"));
  try {
    await promisify(execFile)(TYPE_COMPILER, ["-p", TYPES_CONFIG, "--outDir", directory]);
    return await readFiles(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** 配布物が，今のソースから作られるものと，過不足なく同じ内容かを確かめる． */
async function verifyFreshness() {
  const [scripts, types, actual] = await Promise.all([
    bundleDistribution({ isWriting: false }),
    emitTypes(),
    readFiles(OUTPUT_DIRECTORY),
  ]);
  const expected = new Map(types);
  for (const { path, text } of scripts) {
    expected.set(relative(OUTPUT_DIRECTORY, path), text);
  }
  const names = [...new Set([...expected.keys(), ...actual.keys()])];
  const different = names.filter((name) => expected.get(name) !== actual.get(name));
  assert.deepEqual(different, [], "配布物が今のソースと違います．npm run build でビルドし直してください");
}

/** 実際に読み込み，公開するはずの名前がすべてあるかを確かめる． */
async function verifySymbols(packageExports) {
  for (const [subpath, entry] of Object.entries(packageExports)) {
    const module = await import(pathToFileURL(resolve(entry.import)).href);
    for (const symbol of EXPECTED_EXPORTS[subpath]) {
      assert.ok(symbol in module, `${subpath} に公開シンボル ${symbol} がありません`);
    }
    console.log(`検証OK: ${subpath} (${EXPECTED_EXPORTS[subpath].length} シンボル)`);
  }
}

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
const { "./package.json": _, ...packageExports } = packageJson.exports;
verifySubpaths(packageExports);
await verifyFreshness();
await verifySymbols(packageExports);
