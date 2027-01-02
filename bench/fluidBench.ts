// 実ブラウザで融合，コア，境界線の負荷を測るページ側の処理．scripts/bench.mjs から呼び出す．
import { animate, isLoopRunning, startTask, type Motion } from "../src/core/index.js";
import { createFluid } from "../src/fluid/index.js";
import { createTide } from "../src/tide/index.js";

interface BenchResult {
  frameCount: number;
  /** 1フレームのJavaScript処理時間（ms）を小さい順に並べたもの． */
  scriptTimes: number[];
  /** フレームの間隔（ms）を小さい順に並べたもの． */
  frameIntervals: number[];
}

interface MovingDrop {
  motion: Motion;
  phase: number;
}

const STAGE_WIDTH = 1200;
const STAGE_HEIGHT = 800;
const INK = "#14181c";
const WARM_UP_FRAMES = 40;
const RETARGET_FRAMES = 20;
const RETARGET_RANGE = 400;
const CARD_SIZE = { width: 300, height: 172, radius: 30 };
const BALL_SIZE = 72;
const CARD_EVERY = 4;
const GOO_BLUR_DEVIATION = 10;
const TIDE_COLORS = ["#c73e2b", "#1f4b73"];
const TIDE_START_VOTES = 1200;
const TIDE_MAX_ADDED_VOTES = 70;
const TIDE_GAP = 20;
const MILLISECONDS_PER_SECOND = 1000;

function createStage(): HTMLElement {
  document.body.replaceChildren();
  const stage = document.createElement("div");
  stage.style.cssText = `position:relative;width:${STAGE_WIDTH}px;height:${STAGE_HEIGHT}px;overflow:hidden`;
  document.body.append(stage);
  return stage;
}

/** 4つに1つをカード，残りを丸いボタンとして並べる． */
function createDrops(
  parent: HTMLElement,
  count: number,
  background: string,
  hasLabel: boolean,
): MovingDrop[] {
  return Array.from({ length: count }, (_, index) => {
    const isCard = index % CARD_EVERY === 0;
    const width = isCard ? CARD_SIZE.width : BALL_SIZE;
    const height = isCard ? CARD_SIZE.height : BALL_SIZE;
    const radius = isCard ? CARD_SIZE.radius : BALL_SIZE / 2;
    const element = document.createElement("div");
    if (hasLabel) {
      element.textContent = isCard ? "カード" : "ボタン";
    }
    element.style.cssText =
      `position:absolute;left:${-width / 2}px;top:${-height / 2}px;width:${width}px;` +
      `height:${height}px;border-radius:${radius}px;color:#fff;will-change:transform;` +
      `background:${background}`;
    parent.append(element);
    return { motion: animate(element), phase: index * 2.4 };
  });
}

/** すべての図形を，近づいたり離れたりする軌道で動かし続ける． */
function moveDrops(drops: MovingDrop[], seconds: number): void {
  for (const { motion, phase } of drops) {
    motion.set({
      x: STAGE_WIDTH / 2 + Math.cos(seconds * 1.1 + phase) * STAGE_WIDTH * 0.3,
      y: STAGE_HEIGHT / 2 + Math.sin(seconds * 1.7 + phase * 1.3) * STAGE_HEIGHT * 0.3,
    });
  }
}

/**
 * update をフレームごとに呼び，1フレーム分の処理全体にかかった時間を記録する．
 * ライブラリのループは1つだけなので，その呼び出しを包めば，更新から描画までがすべて入る．
 */
function runFrames(
  durationSeconds: number,
  update: (seconds: number, frame: number) => void,
): Promise<BenchResult> {
  const requestFrame = window.requestAnimationFrame;
  const scriptTimes: number[] = [];
  const frameIntervals: number[] = [];
  let frame = 0;
  let elapsed = 0;
  let previousStart = performance.now();
  window.requestAnimationFrame = (callback) =>
    requestFrame.call(window, (timestamp) => {
      const startedAt = performance.now();
      callback(timestamp);
      if (++frame > WARM_UP_FRAMES) {
        scriptTimes.push(performance.now() - startedAt);
        frameIntervals.push(startedAt - previousStart);
      }
      previousStart = startedAt;
    });

  return new Promise((resolve) => {
    startTask((deltaSeconds) => {
      elapsed += deltaSeconds;
      if (elapsed < durationSeconds) {
        update(elapsed, frame);
        return true;
      }
      window.requestAnimationFrame = requestFrame;
      const ascending = (a: number, b: number): number => a - b;
      // このフレームの記録はこのあとに加わるため，並べ替える前に写しを取って切り離す．
      resolve({
        frameCount: scriptTimes.length,
        scriptTimes: [...scriptTimes].sort(ascending),
        frameIntervals: [...frameIntervals].sort(ascending),
      });
      return false;
    });
  });
}

/** このライブラリの方式．公開しているAPIだけを使い，要素の移動も含めて測る． */
async function runFluid(shapeCount: number, durationSeconds: number): Promise<BenchResult> {
  const stage = createStage();
  const drops = createDrops(stage, shapeCount, "none", true);
  const fluid = createFluid(stage, { fill: INK });
  for (const { motion } of drops) {
    fluid.add(motion.element);
  }
  const result = await runFrames(durationSeconds, (seconds) => moveDrops(drops, seconds));
  fluid.dispose();
  return result;
}

/**
 * 比較用：ぼかしてから濃淡を強める，SVGフィルターの定番の方式．
 * 文字までぼけないよう，背景だけにフィルターをかけ，文字は上の層に重ねて動かす．
 */
function runSvgFilter(shapeCount: number, durationSeconds: number): Promise<BenchResult> {
  const stage = createStage();
  stage.insertAdjacentHTML(
    "beforeend",
    `<svg width="0" height="0" style="position:absolute"><filter id="goo">
      <feGaussianBlur in="SourceGraphic" stdDeviation="${GOO_BLUR_DEVIATION}" />
      <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" />
    </filter></svg>`,
  );
  const layer = document.createElement("div");
  layer.style.cssText = "position:absolute;inset:0;filter:url(#goo)";
  stage.append(layer);
  const backgrounds = createDrops(layer, shapeCount, INK, false);
  const labels = createDrops(stage, shapeCount, "none", true);
  return runFrames(durationSeconds, (seconds) => {
    moveDrops(backgrounds, seconds);
    moveDrops(labels, seconds);
  });
}

/** コアの方式．指定した数の要素を，止まらないように目標を変えながら同時に動かす． */
async function runMotion(elementCount: number, durationSeconds: number): Promise<BenchResult> {
  const stage = createStage();
  const motions = Array.from({ length: elementCount }, (_, index) => {
    const element = document.createElement("div");
    element.style.cssText =
      `position:absolute;left:${(index * 37) % STAGE_WIDTH}px;` +
      `top:${(index * 53) % STAGE_HEIGHT}px;width:24px;height:24px;background:${INK}`;
    stage.append(element);
    return animate(element, { response: 0.5 + (index % 7) * 0.05, dampingRatio: 0.6 });
  });
  const result = await runFrames(durationSeconds, (_, frame) => {
    if (frame % RETARGET_FRAMES === 0) {
      for (const motion of motions) {
        motion.to({
          x: (Math.random() - 0.5) * RETARGET_RANGE,
          y: (Math.random() - 0.5) * RETARGET_RANGE,
          scale: 0.6 + Math.random(),
          rotate: Math.random() * 180,
        });
      }
    }
  });
  const isStillMoving = motions.every((motion) => motion.getTarget("x") !== motion.get("x"));
  for (const motion of motions) {
    motion.dispose();
  }
  if (!isStillMoving) {
    throw new Error("計測の途中で静止した要素があります");
  }
  return result;
}

/** 境界線の方式．2択の投票を縦に並べ，揺らし続けながら，短い間隔で票を入れる． */
async function runTide(tideCount: number, durationSeconds: number): Promise<BenchResult> {
  const stage = createStage();
  const height = (STAGE_HEIGHT - TIDE_GAP * (tideCount - 1)) / tideCount;
  const duels = Array.from({ length: tideCount }, (_, index) => {
    const element = document.createElement("div");
    element.style.cssText =
      `position:absolute;left:0;top:${index * (height + TIDE_GAP)}px;` +
      `width:${STAGE_WIDTH}px;height:${height}px`;
    stage.append(element);
    const votes = [TIDE_START_VOTES, TIDE_START_VOTES];
    return { votes, tide: createTide(element, { colors: TIDE_COLORS, values: votes, sway: 1 }) };
  });
  let updateCount = 0;
  const stopCounting = duels[0]!.tide.onUpdate(() => updateCount++);
  const result = await runFrames(durationSeconds, (_, frame) => {
    if (frame % RETARGET_FRAMES === 0) {
      for (const { votes, tide } of duels) {
        const side = Math.random() < 0.5 ? 0 : 1;
        votes[side]! += Math.ceil(Math.random() * TIDE_MAX_ADDED_VOTES);
        tide.to(votes);
        tide.push(side);
      }
    }
  });
  stopCounting();
  for (const { tide } of duels) {
    tide.dispose();
  }
  if (updateCount < result.frameCount) {
    throw new Error("計測の途中で境界線が静止しました");
  }
  return result;
}

/** 止まったあとに，描画ループの予約が残っていないかを数える． */
async function countIdleFrames(durationSeconds: number): Promise<number> {
  const original = window.requestAnimationFrame;
  let requestCount = 0;
  window.requestAnimationFrame = (callback) => {
    requestCount++;
    return original.call(window, callback);
  };
  await new Promise((resolve) => setTimeout(resolve, durationSeconds * MILLISECONDS_PER_SECOND));
  window.requestAnimationFrame = original;
  return isLoopRunning() ? Infinity : requestCount;
}

function getGpuName(): string {
  const gl = document.createElement("canvas").getContext("webgl");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "不明";
}

const METHODS = { runFluid, runSvgFilter, runMotion, runTide };

/** 隠れたタブでは描画が止まるため，表示されるまで待つ． */
function waitUntilVisible(): Promise<void> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (document.visibilityState === "visible") {
        document.removeEventListener("visibilitychange", check);
        resolve();
      }
    };
    document.addEventListener("visibilitychange", check);
    check();
  });
}

/** 処理を行い，その間ずっと表示されていたかどうかも返す． */
async function runWhileVisible<T>(work: () => Promise<T>): Promise<{ result: T; isValid: boolean }> {
  let isValid = true;
  const markHidden = (): void => {
    isValid = false;
  };
  document.addEventListener("visibilitychange", markHidden);
  try {
    return { result: await work(), isValid };
  } finally {
    document.removeEventListener("visibilitychange", markHidden);
  }
}

/**
 * 外から操作できないブラウザ（Safariなど）向けに，手元のサーバーの指示どおりに計測して結果を返す．
 * 各条件の前後に通知するため，サーバー側で同じ区間のCPU時間を読める．
 */
async function runRemotely(): Promise<void> {
  const post = async (path: string, body: unknown): Promise<Response> => {
    const response = await fetch(path, { method: "POST", body: JSON.stringify(body) });
    if (!response.ok) {
      throw new Error(`計測サーバーが失敗を返しました（${response.status}）`);
    }
    return response;
  };
  try {
    document.body.textContent = "このタブを表示すると，計測が始まります（約35秒）．";
    await waitUntilVisible();
    const scenarios = await (
      await post("/start", {
        userAgent: navigator.userAgent,
        viewport: [window.innerWidth, window.innerHeight],
        pixelRatio: window.devicePixelRatio,
        isIsolated: window.crossOriginIsolated,
        visibility: document.visibilityState,
      })
    ).json();
    for (const [index, { method, shapeCount, seconds }] of scenarios.entries()) {
      let isComplete = false;
      // 途中で隠れた回は捨て，再び表示されてからやり直す．
      while (!isComplete) {
        await waitUntilVisible();
        await post("/begin", { index });
        const { result, isValid } = await runWhileVisible<unknown>(() =>
          method in METHODS
            ? METHODS[method as keyof typeof METHODS](shapeCount, seconds)
            : new Promise((resolve) =>
                setTimeout(() => resolve(null), seconds * MILLISECONDS_PER_SECOND),
              ),
        );
        if (isValid) {
          await post("/end", { index, result });
        }
        isComplete = isValid;
      }
    }
    await post("/finish", {});
    document.body.textContent = "計測が終わりました．このタブは閉じてかまいません．";
  } catch (error) {
    document.body.textContent = `計測に失敗しました：${String(error)}`;
  }
}

Object.assign(window, {
  bench: { ...METHODS, countIdleFrames, getGpuName, runRemotely },
});
