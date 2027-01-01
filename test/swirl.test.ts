import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createSwirl, type Swirl, type SwirlOptions } from "../src/swirl/index.js";
import { advanceFrame, countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";

interface ArcCall {
  x: number;
  y: number;
  radius: number;
  startAngle: number;
  endAngle: number;
  alpha: number;
  lineWidth: number;
}

interface BezierCall {
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  x: number;
  y: number;
}

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  strokeStyle: string | CanvasGradient | CanvasPattern = "";
  globalAlpha = 1;
  lineWidth = 1;
  lineCap = "butt";
  clearCount = 0;
  fillCount = 0;
  strokeCount = 0;
  fillRectCount = 0;
  frameFillCount = 0;
  frameStrokeCount = 0;
  frameFillRectCount = 0;
  arcs: ArcCall[] = [];
  beziers: BezierCall[] = [];

  setTransform(): void {}
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}

  clearRect(): void {
    this.clearCount++;
    this.frameFillCount = 0;
    this.frameStrokeCount = 0;
    this.frameFillRectCount = 0;
    this.arcs = [];
    this.beziers = [];
  }

  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void {
    this.arcs.push({
      x,
      y,
      radius,
      startAngle,
      endAngle,
      alpha: this.globalAlpha,
      lineWidth: this.lineWidth,
    });
  }

  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    this.beziers.push({ c1x, c1y, c2x, c2y, x, y });
  }

  fill(): void {
    this.fillCount++;
    this.frameFillCount++;
  }

  stroke(): void {
    this.strokeCount++;
    this.frameStrokeCount++;
  }

  fillRect(): void {
    this.fillRectCount++;
    this.frameFillRectCount++;
  }

  /** 直近の clearRect 以降に何らかの図形が描かれたかどうか． */
  hasVisibleDrawSinceClear(): boolean {
    return this.frameFillCount > 0 || this.frameStrokeCount > 0 || this.frameFillRectCount > 0;
  }
}

const openSwirls: Swirl[] = [];
const originalMatchMedia = globalThis.matchMedia;
const originalIntersectionObserver = globalThis.IntersectionObserver;

let latestContext = new MockContext();
let latestResize = (): void => {};
let latestVisibility = (_entries: { isIntersecting: boolean }[]): void => {};
let disconnectCount = 0;

function installGlobals(withIntersectionObserver = true): void {
  disconnectCount = 0;
  Object.assign(globalThis, {
    devicePixelRatio: 1,
    document: {
      createElement: () => {
        latestContext = new MockContext();
        return { style: {}, setAttribute() {}, remove() {}, getContext: () => latestContext };
      },
    },
    ResizeObserver: class {
      constructor(callback: () => void) {
        latestResize = callback;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
    getComputedStyle: () => ({ opacity: "1", position: "relative" }),
  });
  if (withIntersectionObserver) {
    Object.assign(globalThis, {
      IntersectionObserver: class {
        constructor(callback: typeof latestVisibility) {
          latestVisibility = callback;
        }
        observe(): void {}
        disconnect(): void {
          disconnectCount++;
        }
      },
    });
  } else {
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
  }
}

function createStage(
  options: SwirlOptions = {},
  size: readonly [number, number] = [160, 80],
  withIntersectionObserver = true,
): {
  swirl: Swirl;
  container: { clientWidth: number; clientHeight: number; style: Record<string, string> };
  context: MockContext;
  notifyResize: () => void;
  notifyVisible: (isIntersecting: boolean) => void;
} {
  installGlobals(withIntersectionObserver);
  const container = {
    clientWidth: size[0],
    clientHeight: size[1],
    style: { position: "", isolation: "" },
    append() {},
  };
  const swirl = createSwirl(container as unknown as HTMLElement, options);
  openSwirls.push(swirl);
  const notifyVisibility = latestVisibility;
  return {
    swirl,
    container,
    context: latestContext,
    notifyResize: latestResize,
    notifyVisible: (isIntersecting) => notifyVisibility([{ isIntersecting }]),
  };
}

beforeEach(() => {
  reducedMotion.matches = false;
});

afterEach(() => {
  while (openSwirls.length > 0) {
    openSwirls.pop()!.dispose();
  }
  globalThis.matchMedia = originalMatchMedia;
  if (originalIntersectionObserver !== undefined) {
    globalThis.IntersectionObserver = originalIntersectionObserver;
  } else {
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("ring スタイルで不確定回転し，start / stop 後にループが完全停止する", () => {
  const { swirl, context } = createStage({ style: "ring", fill: "#112233" });
  assert.equal(swirl.active, true);
  assert.equal(swirl.progress, null);
  assert.ok(countPendingFrames() > 0, "不確定回転中はループが動く");

  const startAngles: number[] = [];
  const sweeps: number[] = [];
  for (let frame = 0; frame < 30; frame++) {
    advanceFrame();
    const mainArc = context.arcs.at(-1);
    assert.ok(mainArc, "主弧が描画されている");
    startAngles.push(mainArc.startAngle);
    sweeps.push(mainArc.endAngle - mainArc.startAngle);
  }
  assert.ok(startAngles.at(-1)! > startAngles[0]!, "周回角が進んでいる");
  assert.ok(Math.max(...sweeps) - Math.min(...sweeps) > 0.2, "弧長が粘性で伸縮している");

  swirl.stop();
  assert.equal(swirl.active, false);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0, "stop() 収束後はループが完全停止する");
  assert.equal(context.hasVisibleDrawSinceClear(), false, "最終描画でクリアされる");

  swirl.start();
  assert.equal(swirl.active, true);
  assert.ok(countPendingFrames() > 0, "start() でループが再開する");
});

test("active: false で生成すると初期状態でループが回らない", () => {
  const { swirl, context } = createStage({ active: false });
  assert.equal(swirl.active, false);
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.hasVisibleDrawSinceClear(), false);

  swirl.setProgress(0.6);
  assert.equal(swirl.progress, 0.6);
  assert.equal(countPendingFrames(), 0, "停止中の進捗更新ではループを起こさない");

  swirl.start();
  assert.equal(swirl.active, true);
  runUntilIdle();
  const progressArc = context.arcs.at(-1);
  assert.ok(progressArc);
  assert.ok(Math.abs(progressArc.endAngle - progressArc.startAngle - 0.6 * Math.PI * 2) < 0.02);
});

test("ring の setProgress(0..1) で確定リングへシームレス移行し，null で不確定回転へ戻る", () => {
  const { swirl, context } = createStage({ style: "ring" });
  for (let frame = 0; frame < 15; frame++) {
    advanceFrame();
  }
  const beforeAngle = context.arcs.at(-1)!.startAngle;

  swirl.setProgress(0.75);
  assert.equal(swirl.progress, 0.75);
  advanceFrame();
  const firstStepAngle = context.arcs.at(-1)!.startAngle;
  assert.ok(Math.abs(firstStepAngle - beforeAngle) < 0.35, "切り替え直後に角度が大きく飛ばない");

  runUntilIdle();
  assert.equal(countPendingFrames(), 0, "確定リング到達後は静止してループ停止する");
  const settledArc = context.arcs.at(-1)!;
  const normalizedStart = (((settledArc.startAngle + Math.PI / 2) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  assert.ok(
    normalizedStart < 0.02 || Math.abs(normalizedStart - Math.PI * 2) < 0.02,
    `12時方向に整列する（誤差: ${normalizedStart}）`,
  );
  assert.ok(
    Math.abs(settledArc.endAngle - settledArc.startAngle - 0.75 * Math.PI * 2) < 0.02,
    "指定割合の弧長になる",
  );

  swirl.setProgress(0);
  runUntilIdle();
  assert.equal(context.arcs.length, 1, "progress: 0 では背景トラックのみ描く");

  swirl.setProgress(null);
  assert.equal(swirl.progress, null);
  assert.ok(countPendingFrames() > 0, "null 切替で不確定回転へ戻る");
  for (let frame = 0; frame < 10; frame++) {
    advanceFrame();
  }
  assert.ok(context.arcs.length >= 1);
});

test("orb スタイルは Catmull-Rom 閉曲線で呼吸・脈動し，stop() で停止する", () => {
  const { swirl, context } = createStage({ style: "orb", wobble: 0.6 }, [120, 120]);
  assert.ok(countPendingFrames() > 0);
  advanceFrame();
  assert.ok(context.fillCount >= 2, "外周ハローと本体の墨滴が描かれる");
  assert.equal(context.beziers.length, 48, "24 点の閉曲線 × 2 層が描かれる");

  const firstXs = context.beziers.slice(0, 24).map((b) => b.x);
  for (let frame = 0; frame < 20; frame++) {
    advanceFrame();
  }
  const laterXs = context.beziers.slice(0, 24).map((b) => b.x);
  const maxShift = Math.max(...firstXs.map((x, i) => Math.abs(x - laterXs[i]!)));
  assert.ok(maxShift > 0.2, "呼吸と調和振動で輪郭が動く");

  swirl.stop();
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("shimmer スタイルは波打つ墨の帯がコンテナを横切り，stop() で停止する", () => {
  const { swirl, context } = createStage({ style: "shimmer", wobble: 0.5 }, [240, 60]);
  assert.ok(countPendingFrames() > 0);
  advanceFrame();
  assert.equal(context.frameFillRectCount, 1, "スケルトン下地が塗られる");
  assert.equal(context.frameFillCount, 2, "外帯と芯帯の 2 層が描かれる");
  assert.ok(context.beziers.length > 0, "波打つ帯がベジェ曲線で描かれる");
  const initialX = context.beziers[0]!.x;

  for (let frame = 0; frame < 25; frame++) {
    advanceFrame();
  }
  const movedX = context.beziers[0]!.x;
  assert.ok(Math.abs(movedX - initialX) > 10, "時間経過で帯が横切る");

  swirl.stop();
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.hasVisibleDrawSinceClear(), false);
});

test("configure() によるスタイル動的切替と active 切替が正しく機能する", () => {
  const { swirl, context } = createStage({ style: "ring", progress: 0.5 });
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  swirl.configure({ style: "orb", fill: "#224466" });
  assert.ok(countPendingFrames() > 0, "orb 切替で呼吸ループが始まる");
  advanceFrame();
  assert.equal(context.frameFillCount, 2);

  swirl.configure({ style: "shimmer" });
  advanceFrame();
  assert.equal(context.frameFillRectCount, 1);

  swirl.configure({ style: "ring", progress: 0.8 });
  runUntilIdle();
  assert.equal(countPendingFrames(), 0, "確定 ring 切替後は静止してループ停止する");

  swirl.configure({ active: false });
  assert.equal(swirl.active, false);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  swirl.configure({ active: true });
  assert.equal(swirl.active, true);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("pulse() で確定リングが一時脈動したあと再び完全停止する", () => {
  const { swirl, context } = createStage({ style: "ring", progress: 0.5, lineWidth: 4 });
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  const restArc = context.arcs.at(-1)!;

  swirl.pulse(1.5);
  assert.ok(countPendingFrames() > 0, "pulse() でループが再開する");
  let maxRadius = restArc.radius;
  for (let frame = 0; frame < 10; frame++) {
    advanceFrame();
    maxRadius = Math.max(maxRadius, context.arcs.at(-1)!.radius);
  }
  assert.ok(maxRadius > restArc.radius + 0.5, "脈動により半径が膨らむ");

  runUntilIdle();
  assert.equal(countPendingFrames(), 0, "脈動が収まると再びループが停止する");
});

test("IntersectionObserver で画面外に出るとループ停止し，戻ると再開する", () => {
  const { context, notifyVisible } = createStage({ style: "orb" });
  advanceFrame();
  assert.ok(countPendingFrames() > 0);
  const drawsWhileVisible = context.fillCount;

  notifyVisible(false);
  assert.equal(countPendingFrames(), 0, "画面外に出たら即座にループが止まる");
  advanceFrame();
  assert.equal(context.fillCount, drawsWhileVisible);

  notifyVisible(true);
  assert.ok(countPendingFrames() > 0, "画面内に戻ったらループが再開する");
  advanceFrame();
  assert.ok(context.fillCount > drawsWhileVisible);
});

test("IntersectionObserver が未定義の環境でも安全に動作する", () => {
  const { swirl } = createStage({ style: "ring" }, [100, 100], false);
  assert.ok(countPendingFrames() > 0);
  swirl.stop();
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("prefersReducedMotion と onReducedMotionChange に対応し，静的表現へ切り替わる", () => {
  const mediaTarget = new EventTarget();
  const dynamicMedia = Object.assign(mediaTarget, { matches: true });
  installGlobals();
  globalThis.matchMedia = (() => dynamicMedia) as unknown as typeof matchMedia;

  const container = {
    clientWidth: 160,
    clientHeight: 80,
    style: { position: "", isolation: "" },
    append() {},
  };
  const swirl = createSwirl(container as unknown as HTMLElement, { style: "shimmer" });
  openSwirls.push(swirl);
  const context = latestContext;

  assert.equal(countPendingFrames(), 0, "reduced-motion 有効時はループを回さない");
  assert.equal(context.fillRectCount, 1, "shimmer は淡い静的塗りになる");
  assert.equal(context.beziers.length, 0);

  swirl.configure({ style: "orb" });
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.beziers.length, 0, "orb の reduced-motion は真円の静的塗りになる");
  assert.equal(context.arcs.length, 1);

  swirl.configure({ style: "ring", progress: null });
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.arcs.length, 1, "不確定 ring の reduced-motion は静的弧になる");

  swirl.configure({ style: "ring", progress: 0.4 });
  assert.equal(countPendingFrames(), 0);
  const reducedArc = context.arcs.at(-1)!;
  assert.ok(Math.abs(reducedArc.endAngle - reducedArc.startAngle - 0.4 * Math.PI * 2) < 1e-6);

  // OS 設定が通常モーションへ切り替わったら不確定モードは再開できる．
  swirl.setProgress(null);
  dynamicMedia.matches = false;
  mediaTarget.dispatchEvent(new Event("change"));
  assert.ok(countPendingFrames() > 0, "設定解除で動的ループが再開する");

  // 再び reduced-motion が有効になったら即座に停止する．
  dynamicMedia.matches = true;
  mediaTarget.dispatchEvent(new Event("change"));
  assert.equal(countPendingFrames(), 0);

  // respectReducedMotion: false なら reduced-motion でも通常通り動く．
  swirl.configure({ respectReducedMotion: false });
  assert.ok(countPendingFrames() > 0);

  // 動作中に respectReducedMotion: true へ戻すと即座に静的表示となりループも停止する．
  swirl.configure({ respectReducedMotion: true });
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.arcs.length, 1);
});

test("非有限値（NaN / Infinity）や範囲外入力を安全に防御する", () => {
  const { swirl } = createStage({
    style: "ring",
    progress: Number.NaN,
    speed: Number.POSITIVE_INFINITY,
    lineWidth: -4,
    radius: Number.NaN,
    wobble: Number.NaN,
    response: 0,
  });
  assert.equal(swirl.progress, null);
  advanceFrame();

  swirl.setProgress(0.45);
  assert.equal(swirl.progress, 0.45);
  swirl.setProgress(Number.NaN);
  swirl.setProgress(Number.POSITIVE_INFINITY);
  swirl.setProgress(Number.NEGATIVE_INFINITY);
  assert.equal(swirl.progress, 0.45, "非有限値では現在の進捗を壊さない");

  swirl.setProgress(-0.3);
  assert.equal(swirl.progress, 0);
  swirl.setProgress(1.8);
  assert.equal(swirl.progress, 1);

  swirl.pulse(Number.NaN);
  swirl.pulse(Number.POSITIVE_INFINITY);
  swirl.configure({
    speed: Number.NaN,
    lineWidth: Number.POSITIVE_INFINITY,
    wobble: Number.NaN,
    response: Number.NEGATIVE_INFINITY,
    radius: -10,
  });
  runUntilIdle();
  assert.equal(countPendingFrames(), 0, "非有限値入力後も静止・停止できる");
});

test("dispose() でスタイル・Observer・ループを解放し，以後の操作を無害化する", () => {
  const mediaTarget = new EventTarget();
  let listenerCount = 0;
  const media = Object.assign(mediaTarget, {
    matches: false,
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      listenerCount++;
      EventTarget.prototype.addEventListener.call(this, type, listener);
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      listenerCount = Math.max(listenerCount - 1, 0);
      EventTarget.prototype.removeEventListener.call(this, type, listener);
    },
  });
  installGlobals();
  globalThis.matchMedia = (() => media) as unknown as typeof matchMedia;

  const container = {
    clientWidth: 120,
    clientHeight: 120,
    style: { position: "", isolation: "" },
    append() {},
  };
  const swirl = createSwirl(container as unknown as HTMLElement, { style: "ring" });
  const notifyVisibility = latestVisibility;
  const notifyResize = latestResize;
  const context = latestContext;

  assert.equal(container.style.isolation, "isolate");
  assert.ok(countPendingFrames() > 0);
  assert.ok(listenerCount > 0);

  swirl.dispose();
  swirl.dispose();

  assert.equal(container.style.isolation, "");
  assert.equal(disconnectCount, 1);
  assert.equal(listenerCount, 0);
  assert.equal(countPendingFrames(), 0);

  const drawsBefore = context.strokeCount + context.fillCount;
  swirl.start();
  swirl.stop();
  swirl.setProgress(0.8);
  swirl.setProgress(Number.NaN);
  swirl.pulse();
  swirl.pulse(Number.NaN);
  swirl.configure({ style: "orb", fill: "#ff0000" });
  notifyVisibility([{ isIntersecting: true }]);
  notifyResize();
  mediaTarget.dispatchEvent(new Event("change"));

  assert.equal(countPendingFrames(), 0);
  assert.equal(context.strokeCount + context.fillCount, drawsBefore);
});
