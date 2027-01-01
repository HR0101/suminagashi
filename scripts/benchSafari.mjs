// Safariで融合の負荷を測る．自動操作の許可を使わず，ページ側から結果を送り返してもらう．
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { build } from "esbuild";

const run = promisify(execFile);
const HOST = "127.0.0.1";
const DEFAULT_PORT = 5181;
const PORT = Number(process.env.BENCH_PORT ?? DEFAULT_PORT);
const DURATION_SECONDS = 3;
const ROUND_COUNT = 2;
// タブが表示されるまで計測を始めないため，待ち時間を長めにとる．
const TIMEOUT_MS = 30 * 60_000;
const SECONDS_PER_MINUTE = 60;
const ROUND = [
  { label: "何もしない", method: "idle", shapeCount: 0 },
  { label: "suminagashi 8個", method: "runFluid", shapeCount: 8 },
  { label: "SVGフィルター 8個", method: "runSvgFilter", shapeCount: 8 },
  { label: "suminagashi 24個", method: "runFluid", shapeCount: 24 },
  { label: "SVGフィルター 24個", method: "runSvgFilter", shapeCount: 24 },
];
const SCENARIOS = Array.from({ length: ROUND_COUNT }, () => ROUND)
  .flat()
  .map((scenario) => ({ ...scenario, seconds: DURATION_SECONDS }));

/** WebKitのプロセスごとに，起動からのCPU時間（秒）を読む． */
async function readWebKitProcesses() {
  const { stdout } = await run("ps", ["-axo", "pid=,time=,comm="]);
  const processes = new Map();
  for (const line of stdout.split("\n")) {
    const match = line.match(/^\s*(\d+)\s+([\d:.]+)\s+.*com\.apple\.WebKit\.(WebContent|GPU)/);
    if (match) {
      const seconds = match[2]
        .split(":")
        .reduce((total, part) => total * SECONDS_PER_MINUTE + Number(part), 0);
      processes.set(Number(match[1]), { kind: match[3], seconds });
    }
  }
  return processes;
}

/** 2回の読み取りの間に増えたCPU時間を，プロセスごとに求める． */
function diffCpuSeconds(before, after) {
  const grown = new Map();
  for (const [pid, { kind, seconds }] of after) {
    grown.set(pid, { kind, seconds: seconds - (before.get(pid)?.seconds ?? 0) });
  }
  return grown;
}

/**
 * 計測中に最もCPUを使った描画プロセスを，計測用タブのものとみなす．
 * Safariは既存のプロセスを使い回すことがあるため，新しく現れたかどうかでは判断できない．
 */
function findPagePid(records) {
  const totals = new Map();
  for (const { grown, method } of records) {
    for (const [pid, { kind, seconds }] of grown) {
      if (method !== "idle" && kind === "WebContent") {
        totals.set(pid, (totals.get(pid) ?? 0) + seconds);
      }
    }
  }
  return [...totals].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function pickPercentile(sortedValues, ratio) {
  return sortedValues[Math.min(Math.floor(sortedValues.length * ratio), sortedValues.length - 1)];
}

function summarize(records) {
  const pagePid = findPagePid(records);
  const sumGpu = (grown) =>
    [...grown.values()]
      .filter(({ kind }) => kind === "GPU")
      .reduce((total, { seconds }) => total + seconds, 0);
  return ROUND.map(({ label }) => {
    const matched = records.filter((record) => record.label === label);
    const average = (read) =>
      matched.reduce((total, record) => total + read(record), 0) / matched.length;
    const hasFrames = matched.every((record) => record.result?.frameCount > 0);
    const readTime = (ratio) =>
      hasFrames
        ? average(({ result }) => pickPercentile(result.scriptTimes, ratio)).toFixed(2)
        : "-";
    return {
      条件: label,
      "JS中央値(ms)": readTime(0.5),
      "JS95%(ms)": readTime(0.95),
      "実効fps": hasFrames
        ? average(
            ({ result }) =>
              1000 / (result.frameIntervals.reduce((a, b) => a + b, 0) / result.frameCount),
          ).toFixed(1)
        : "-",
      "描画CPU(%)": average((r) => ((r.grown.get(pagePid)?.seconds ?? 0) / r.wallSeconds) * 100).toFixed(1),
      "GPU側CPU(%)": average((r) => (sumGpu(r.grown) / r.wallSeconds) * 100).toFixed(1),
    };
  });
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  return chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

const bundle = await build({
  entryPoints: ["bench/fluidBench.ts"],
  bundle: true,
  format: "iife",
  minify: true,
  write: false,
});
const page =
  `<!doctype html><meta charset="utf-8"><title>suminagashi 計測</title><body>` +
  `<script>${bundle.outputFiles[0].text}bench.runRemotely();</script>`;
const records = [];
let current;

const finished = new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error("時間内に終わりませんでした．Safariの計測用タブが表示されていたか確認してください．")),
    TIMEOUT_MS,
  );
  const server = createServer(async (request, response) => {
    try {
      if (request.method === "GET") {
        response.writeHead(request.url === "/" ? 200 : 404, {
          "Content-Type": "text/html; charset=utf-8",
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "require-corp",
        });
        response.end(request.url === "/" ? page : "");
        return;
      }
      const body = await readBody(request);
      let reply = {};
      if (request.url === "/start") {
        console.log(body);
        reply = SCENARIOS;
      } else if (request.url === "/begin") {
        current = { cpu: await readWebKitProcesses(), startedAt: performance.now() };
      } else if (request.url === "/end") {
        const wallSeconds = (performance.now() - current.startedAt) / 1000;
        const grown = diffCpuSeconds(current.cpu, await readWebKitProcesses());
        const { label, method } = SCENARIOS[body.index];
        records.push({ label, method, result: body.result, grown, wallSeconds });
        // ほかの作業と重なった回を見分けられるよう，時刻を残す．
        console.log(`${new Date().toLocaleTimeString("ja-JP")} ${label}`);
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(reply));
      if (request.url === "/finish") {
        clearTimeout(timer);
        server.close();
        server.closeIdleConnections();
        resolve();
      }
    } catch (error) {
      response.writeHead(500).end();
      reject(error);
    }
  });
  server.on("error", reject);
  server.listen(PORT, HOST, () => {
    console.log(`待機中: http://${HOST}:${PORT}/`);
    if (process.argv.includes("--no-open")) {
      return;
    }
    // 作業中の画面に割り込まないよう，裏で開く．
    run("open", ["-g", "-a", "Safari", `http://${HOST}:${PORT}/`]).catch(reject);
  });
});

try {
  await finished;
  console.table(summarize(records));
  process.exit(0);
} catch (error) {
  console.error("計測に失敗しました:", error.message);
  process.exit(1);
}
