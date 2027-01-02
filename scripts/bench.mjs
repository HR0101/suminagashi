// 手元のChromeで融合，コア，境界線の負荷を測る．終了まで20秒ほどかかる．
import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE_URL = "https://bench.test/";
const DURATION_SECONDS = 3;
const IDLE_SECONDS = 1;
const VIEWPORT = { width: 1280, height: 860 };
const PIXEL_RATIO = 2;
const TARGET_SCRIPT_MS = 2;
const TARGET_SHAPE_COUNT = 8;
const LATE_FRAME_RATIO = 1.5;
const TARGET_LABELS = ["suminagashi 8個", "コア 500要素", "境界線 3面"];

const SCENARIOS = [
  { label: "suminagashi 8個", method: "runFluid", shapeCount: TARGET_SHAPE_COUNT },
  { label: "SVGフィルター 8個", method: "runSvgFilter", shapeCount: TARGET_SHAPE_COUNT },
  { label: "suminagashi 24個", method: "runFluid", shapeCount: 24 },
  { label: "SVGフィルター 24個", method: "runSvgFilter", shapeCount: 24 },
  { label: "コア 500要素", method: "runMotion", shapeCount: 500 },
  { label: "境界線 3面", method: "runTide", shapeCount: 3 },
];

function pickPercentile(sortedValues, ratio) {
  return sortedValues[Math.min(Math.floor(sortedValues.length * ratio), sortedValues.length - 1)];
}

/** ブラウザ全体のCPU時間（秒）を，描画とGPUの担当プロセスに分けて読む． */
async function readCpuSeconds(browserSession) {
  const { processInfo } = await browserSession.send("SystemInfo.getProcessInfo");
  const total = { renderer: 0, GPU: 0 };
  for (const { type, cpuTime } of processInfo) {
    if (type in total) {
      total[type] += cpuTime;
    }
  }
  return total;
}

async function runScenario(page, browserSession, scenario) {
  const before = await readCpuSeconds(browserSession);
  const startedAt = performance.now();
  const result = await page.evaluate(
    ({ method, shapeCount, seconds }) => window.bench[method](shapeCount, seconds),
    { method: scenario.method, shapeCount: scenario.shapeCount, seconds: DURATION_SECONDS },
  );
  const wallSeconds = (performance.now() - startedAt) / 1000;
  const after = await readCpuSeconds(browserSession);

  const typicalInterval = pickPercentile(result.frameIntervals, 0.5);
  const lateCount = result.frameIntervals.filter(
    (interval) => interval > typicalInterval * LATE_FRAME_RATIO,
  ).length;
  return {
    条件: scenario.label,
    "JS中央値(ms)": Number(pickPercentile(result.scriptTimes, 0.5).toFixed(3)),
    "JS95%(ms)": Number(pickPercentile(result.scriptTimes, 0.95).toFixed(3)),
    "JS最大(ms)": Number(result.scriptTimes.at(-1).toFixed(3)),
    "fps": Number((1000 / typicalInterval).toFixed(1)),
    "遅れたフレーム": `${lateCount}/${result.frameCount}`,
    "描画CPU(%)": Number((((after.renderer - before.renderer) / wallSeconds) * 100).toFixed(1)),
    "GPU側CPU(%)": Number((((after.GPU - before.GPU) / wallSeconds) * 100).toFixed(1)),
  };
}

const bundle = await build({
  entryPoints: ["bench/fluidBench.ts"],
  bundle: true,
  format: "iife",
  minify: true,
  write: false,
});
const browser = await chromium.launch({
  channel: "chrome",
  headless: !process.argv.includes("--headed"),
});
try {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: PIXEL_RATIO });
  page.on("pageerror", (error) => console.error("ページ内のエラー:", error.message));
  // 細かい時間を測れるよう，ほかのサイトから隔離されたページとして配信する．
  await page.route(`${PAGE_URL}**`, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
      body: `<!doctype html><meta charset="utf-8"><body><script>${bundle.outputFiles[0].text}</script>`,
    }),
  );
  await page.goto(PAGE_URL);
  const browserSession = await browser.newBrowserCDPSession();
  console.log(`Chrome ${browser.version()} / GPU: ${await page.evaluate(() => window.bench.getGpuName())}`);
  console.log(`高精度の時計: ${await page.evaluate(() => crossOriginIsolated)}`);

  const rows = [];
  for (const scenario of SCENARIOS) {
    rows.push(await runScenario(page, browserSession, scenario));
  }
  console.table(rows);
  const idleFrames = await page.evaluate((s) => window.bench.countIdleFrames(s), IDLE_SECONDS);
  console.log(`停止後に予約されたフレーム: ${idleFrames}`);

  const targetRows = rows.filter(({ 条件 }) => TARGET_LABELS.includes(条件));
  const isWithinTarget =
    targetRows.every((row) => row["JS95%(ms)"] <= TARGET_SCRIPT_MS) && idleFrames === 0;
  console.log(
    `目標（${TARGET_LABELS.join("，")}で95%が${TARGET_SCRIPT_MS}ms以下，停止後0）: ` +
      (isWithinTarget ? "達成" : "未達"),
  );
  process.exitCode = isWithinTarget ? 0 : 1;
} finally {
  await browser.close();
}
