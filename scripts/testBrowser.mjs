// 画面の描画や本物の入力が必要なテストを，手元のChromeで実行する．
// 引数を渡すと，その文字を名前に含むファイルだけを実行する（例：npm run test:browser react）．
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const TEST_DIRECTORY = "test/browser";
const VIEWPORT = { width: 900, height: 700 };
const PIXEL_RATIO = 2;

async function bundle(name) {
  const result = await build({
    entryPoints: [join(TEST_DIRECTORY, name)],
    bundle: true,
    format: "iife",
    jsx: "automatic",
    // StrictMode が準備と後始末を2回繰り返すのは，開発用のReactだけ．
    define: { "process.env.NODE_ENV": '"development"' },
    write: false,
  });
  return result.outputFiles[0].text;
}

/** 1ファイル分のテストを，まっさらなページで順に実行する． */
async function runFile(browser, name) {
  const code = await bundle(name);
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: PIXEL_RATIO });
  const unexpected = [];
  page.on("pageerror", (error) => unexpected.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      unexpected.push(message.text());
    }
  });
  await page.exposeFunction("sendMouse", (action, ...values) => page.mouse[action](...values));
  await page.exposeFunction("sendKey", (key) => page.keyboard.press(key));
  await page.exposeFunction("setReducedMotion", (isReduced) =>
    page.emulateMedia({ reducedMotion: isReduced ? "reduce" : "no-preference" }),
  );
  await page.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:0"></body>`);
  await page.addScriptTag({ content: code });
  const results = await page.evaluate(() => window.runTests());
  await page.close();
  if (unexpected.length > 0) {
    results.push({ name: "ページ内のエラーや警告がない", error: unexpected.join("\n") });
  }
  return results;
}

const filter = process.argv[2] ?? "";
const names = (await readdir(TEST_DIRECTORY)).filter(
  (name) => /\.test\.tsx?$/.test(name) && name.includes(filter),
);
if (names.length === 0) {
  console.error(`${TEST_DIRECTORY} に，実行するテストがありません`);
  process.exit(1);
}
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  let failureCount = 0;
  for (const name of names) {
    console.log(name);
    for (const { name: testName, error } of await runFile(browser, name)) {
      console.log(`  ${error ? "失敗" : "成功"} ${testName}${error ? `\n    ${error}` : ""}`);
      failureCount += error ? 1 : 0;
    }
  }
  console.log(failureCount === 0 ? "すべて成功しました" : `${failureCount}件失敗しました`);
  process.exitCode = failureCount === 0 ? 0 : 1;
} finally {
  await browser.close();
}
