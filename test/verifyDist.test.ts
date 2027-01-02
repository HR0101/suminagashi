// 配布物の検証（scripts/verifyDist.mjs）が，食い違いを見逃さないことを確かめる．
// 手元の dist/ やソースを書き換えないよう，一時フォルダに写しを作り，その中でわざと壊す．
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, cp, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const COPIED_PATHS = ["src", "scripts", "package.json", "tsconfig.json", "tsconfig.build.json"];
const TYPE_COMPILER = "node_modules/.bin/tsc";

interface RunResult {
  isSuccess: boolean;
  output: string;
}

/** フォルダの中で Node.js のスクリプトを実行し，成否と表示された内容を返す． */
function runScript(directory: string, ...args: string[]): Promise<RunResult> {
  return new Promise((resolveRun) => {
    execFile(process.execPath, args, { cwd: directory }, (error, stdout, stderr) => {
      resolveRun({ isSuccess: error === null, output: `${stdout}${stderr}` });
    });
  });
}

/** ファイルの一部を書き換える．書き換える場所が見つからなければ，テストの前提が崩れたとみなす． */
async function replaceInFile(path: string, pattern: string | RegExp, replacement: string): Promise<void> {
  const text = await readFile(path, "utf8");
  const replaced = text.replace(pattern, replacement);
  assert.notEqual(replaced, text, `${path} に ${pattern} がありません`);
  await writeFile(path, replaced);
}

/** 配布物のすべてのファイルの名前と内容を読む． */
async function readDistribution(directory: string): Promise<Record<string, string>> {
  const root = join(directory, "dist");
  const names = (await readdir(root, { recursive: true })).filter((name) => /\.\w+$/.test(name)).sort();
  const texts = await Promise.all(names.map((name) => readFile(join(root, name), "utf8")));
  return Object.fromEntries(names.map((name, index) => [name, texts[index]!]));
}

/** ソースの写しを作り，配布物までビルドする． */
async function createBuiltCopy(directory: string): Promise<void> {
  await Promise.all(COPIED_PATHS.map((path) => cp(path, join(directory, path), { recursive: true })));
  await symlink(resolve("node_modules"), join(directory, "node_modules"));
  for (const args of [["scripts/build.mjs"], [TYPE_COMPILER, "-p", "tsconfig.build.json"]]) {
    const { isSuccess, output } = await runScript(directory, ...args);
    assert.ok(isSuccess, output);
  }
}

const BROKEN_CASES = [
  {
    name: "ソースを変えたあとに，ビルドし直していない",
    message: /配布物が今のソースと違います[^]*core\/index\.js/,
    breakCopy: (directory: string) =>
      appendFile(join(directory, "src/core/index.ts"), "export const added = 1;\n"),
  },
  {
    name: "型定義の公開名が，今のソースと違う",
    message: /配布物が今のソースと違います[^]*fluid\/index\.d\.ts/,
    breakCopy: (directory: string) =>
      replaceInFile(join(directory, "dist/fluid/index.d.ts"), "createFluid", "createOldFluid"),
  },
  {
    name: "使われない古いファイルが残っている",
    message: /配布物が今のソースと違います[^]*old\.js/,
    breakCopy: (directory: string) => writeFile(join(directory, "dist/old.js"), "export {};\n"),
  },
  {
    name: "package.json だけに公開パスを加えた",
    message: /package\.json の exports と verifyDist\.mjs の公開パスが一致しません/,
    breakCopy: (directory: string) =>
      replaceInFile(
        join(directory, "package.json"),
        '"exports": {',
        '"exports": { "./added": { "types": "./dist/added/index.d.ts", "import": "./dist/added/index.js" },',
      ),
  },
  {
    name: "ビルドの入口が足りない",
    message: /build\.mjs の入口と verifyDist\.mjs の公開パスが一致しません/,
    breakCopy: (directory: string) =>
      replaceInFile(join(directory, "scripts/build.mjs"), /^.*"drip\/index":.*\n/m, ""),
  },
  {
    name: "公開するはずの名前がない",
    message: /\.\/fluid に公開シンボル createMissing がありません/,
    breakCopy: (directory: string) =>
      replaceInFile(join(directory, "scripts/verifyDist.mjs"), '"createFluid"', '"createMissing"'),
  },
];

test("配布物の検証とビルド", { concurrency: 3 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "suminagashi-verify-"));
  try {
    const original = join(root, "original");
    await createBuiltCopy(original);
    /** ビルド済みの写しを，ほかの確認と混ざらないよう，もう1つ作る． */
    const copyOriginal = async (name: string): Promise<string> => {
      const directory = join(root, name);
      await cp(original, directory, { recursive: true });
      return directory;
    };

    const checks = BROKEN_CASES.map(({ name, message, breakCopy }, index) =>
      t.test(`検証: ${name}ときは失敗する`, async () => {
        const directory = await copyOriginal(`broken-${index}`);
        await breakCopy(directory);
        const { isSuccess, output } = await runScript(directory, "scripts/verifyDist.mjs");
        assert.ok(!isSuccess, "検証が通ってしまいました");
        assert.match(output, message);
      }),
    );
    await Promise.all([
      t.test("検証: ビルドした直後の配布物は通る", async () => {
        const { isSuccess, output } = await runScript(original, "scripts/verifyDist.mjs");
        assert.ok(isSuccess, output);
      }),
      t.test("ビルド: サイズの上限を超えたときは，前の配布物を変えずに失敗する", async () => {
        const directory = await copyOriginal("oversized");
        const before = await readDistribution(directory);
        await replaceInFile(
          join(directory, "scripts/build.mjs"),
          /MAX_TOTAL_GZIP_BYTES = \d+/,
          "MAX_TOTAL_GZIP_BYTES = 1",
        );
        const { isSuccess, output } = await runScript(directory, "scripts/build.mjs");
        assert.ok(!isSuccess, "ビルドが通ってしまいました");
        assert.match(output, /サイズ予算超過/);
        assert.deepEqual(await readDistribution(directory), before);
      }),
      ...checks,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
