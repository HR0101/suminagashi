import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createWake, type Wake, type WakeOptions } from "../src/wake/index.js";
import {
  advanceFrame,
  countPendingFrames,
  reducedMotion,
  runUntilIdle,
} from "./fakeBrowser.js";

interface ArcCall {
  x: number;
  y: number;
  radius: number;
}

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  globalAlpha = 1;
  fillCount = 0;
  clearCount = 0;
  arcCalls: ArcCall[] = [];
  bezierPoints: Array<{ x: number; y: number }> = [];
  hasNonFinite = false;
  setTransform(): void {}
  clearRect(): void {
    this.clearCount++;
  }
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  moveTo(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.hasNonFinite = true;
    }
  }
  bezierCurveTo(
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    x: number,
    y: number,
  ): void {
    if (
      !Number.isFinite(c1x) ||
      !Number.isFinite(c1y) ||
      !Number.isFinite(c2x) ||
      !Number.isFinite(c2y) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      this.hasNonFinite = true;
    }
    this.bezierPoints.push({ x, y });
  }
  arc(x: number, y: number, radius: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) {
      this.hasNonFinite = true;
    }
    this.arcCalls.push({ x, y, radius });
  }
  closePath(): void {}
  fill(): void {
    this.fillCount++;
  }
}

let latestContext = new MockContext();
let latestCanvas: { style: Record<string, string>; removeCount: number } | undefined;
let latestResize: (() => void) | undefined;
let disconnectedObservers = 0;
const originalMatchMedia = globalThis.matchMedia;
const openWakes: Wake[] = [];

function installGlobals(options: { nullContext?: boolean } = {}): void {
  Object.assign(globalThis, {
    devicePixelRatio: 1,
    document: {
      createElement: () => {
        latestContext = new MockContext();
        const canvas = {
          width: 0,
          height: 0,
          removeCount: 0,
          style: {} as Record<string, string>,
          setAttribute() {},
          remove() {
            canvas.removeCount++;
          },
          getContext: () => (options.nullContext ? null : latestContext),
        };
        latestCanvas = canvas;
        return canvas;
      },
    },
    ResizeObserver: class {
      constructor(callback: () => void) {
        latestResize = callback;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {
        disconnectedObservers++;
      }
    },
    getComputedStyle: () => ({ opacity: "1", position: "static" }),
  });
}

function createStage(
  options: WakeOptions = {},
  rect = { left: 10, top: 20, width: 320, height: 120, right: 330, bottom: 140 },
): {
  wake: Wake;
  container: EventTarget & {
    clientWidth: number;
    clientHeight: number;
    clientLeft: number;
    clientTop: number;
    style: Record<string, string>;
  };
  context: MockContext;
} {
  installGlobals();
  const base = new EventTarget();
  const container = Object.assign(base, {
    clientWidth: rect.width,
    clientHeight: rect.height,
    clientLeft: 0,
    clientTop: 0,
    style: { position: "", isolation: "" },
    append() {},
    getBoundingClientRect: () => rect,
  });
  const wake = createWake(container as unknown as HTMLElement, options);
  openWakes.push(wake);
  return { wake, container, context: latestContext };
}

function dispatchPointer(
  target: EventTarget,
  type: string,
  clientX: number,
  clientY: number,
): void {
  const event = new Event(type);
  Object.defineProperty(event, "clientX", { value: clientX });
  Object.defineProperty(event, "clientY", { value: clientY });
  target.dispatchEvent(event);
}

afterEach(() => {
  while (openWakes.length > 0) {
    openWakes.pop()!.dispose();
  }
  globalThis.matchMedia = originalMatchMedia;
  reducedMotion.matches = false;
  disconnectedObservers = 0;
  runUntilIdle();
});

test("trail スタイルで追従リボンが描かれ，静止で丸い墨溜まりに収束し，leave で消滅してループが止まる", () => {
  const { wake, context } = createStage({
    trigger: "manual",
    style: "trail",
    radius: 20,
    fill: "#112233",
  });
  assert.equal(wake.isActive, false);
  assert.equal(latestCanvas?.style.borderRadius, "inherit");

  wake.move(40, 60);
  assert.equal(wake.isActive, true);
  assert.ok(countPendingFrames() > 0);
  advanceFrame();

  wake.move(220, 60);
  for (let i = 0; i < 4; i++) {
    advanceFrame();
  }
  assert.ok(context.bezierPoints.length > 0, "移動中は先細りの閉じた曲線を描く");
  const movingYs = context.bezierPoints.map((point) => point.y);
  const movingHalfWidth = (Math.max(...movingYs) - Math.min(...movingYs)) / 2;
  assert.ok(movingHalfWidth < 20, "速く動かすと基準半径より細く伸びる");

  runUntilIdle();
  assert.equal(countPendingFrames(), 0, "静止後は描画ループが完全停止する");
  assert.equal(wake.isActive, true, "ホバー静止中もスポットは表示中のまま");
  const lastArc = context.arcCalls.at(-1);
  assert.ok(lastArc, "静止すると丸い墨溜まりに収束する");
  assert.ok(Math.abs(lastArc.x - 220) < 0.1 && Math.abs(lastArc.y - 60) < 0.1);
  assert.ok(Math.abs(lastArc.radius - 20) < 0.1);
  assert.equal(context.fillStyle, "#112233");

  const clearsBeforeLeave = context.clearCount;
  wake.leave();
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0, "leave 収束後はループが完全停止する");
  assert.equal(wake.isActive, false);
  assert.ok(context.clearCount > clearsBeforeLeave);
  assert.equal(context.hasNonFinite, false);
});

test("magnet スタイルで速度ベクトル方向へ伸び歪み，静止と離脱でループが完全停止する", () => {
  const { wake, context } = createStage({
    trigger: "manual",
    style: "magnet",
    radius: 18,
    viscosity: 0.7,
  });
  wake.move(30, 50);
  advanceFrame();
  wake.move(240, 50);
  for (let i = 0; i < 3; i++) {
    advanceFrame();
  }
  assert.ok(context.bezierPoints.length > 0, "移動中は有機的に伸び歪む液滴を描く");
  const xs = context.bezierPoints.map((point) => point.x);
  const ys = context.bezierPoints.map((point) => point.y);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  assert.ok(spanX > spanY, "横方向への移動時は横方向により大きく伸びる");

  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  const restingArc = context.arcCalls.at(-1);
  assert.ok(restingArc);
  assert.ok(Math.abs(restingArc.x - 240) < 0.1);

  wake.leave();
  runUntilIdle();
  assert.equal(wake.isActive, false);
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.hasNonFinite, false);
});

test("trigger: pointer で pointermove と pointerleave に自動応答し，configure と clear が反映される", () => {
  const { wake, container, context } = createStage({
    trigger: "pointer",
    length: 30,
    radius: 16,
  });
  dispatchPointer(container, "pointermove", 70, 80);
  assert.equal(wake.isActive, true);
  runUntilIdle();
  const arc = context.arcCalls.at(-1);
  assert.ok(arc);
  assert.ok(Math.abs(arc.x - 60) < 0.1 && Math.abs(arc.y - 60) < 0.1, "rect オフセットを引いた座標を使う");

  wake.configure({ fill: "#445566", style: "magnet", trigger: "manual", length: 16 });
  assert.equal(context.fillStyle, "#445566");

  dispatchPointer(container, "pointermove", 150, 80);
  runUntilIdle();
  const afterManual = context.arcCalls.at(-1);
  assert.ok(afterManual && Math.abs(afterManual.x - 60) < 0.1, "manual へ切り替えると pointermove を無視する");

  wake.configure({ trigger: "pointer" });
  dispatchPointer(container, "pointerleave", 150, 80);
  runUntilIdle();
  assert.equal(wake.isActive, false);
  assert.equal(countPendingFrames(), 0);

  dispatchPointer(container, "pointermove", 90, 90);
  assert.equal(wake.isActive, true);
  dispatchPointer(container, "pointercancel", 90, 90);
  runUntilIdle();
  assert.equal(wake.isActive, false);

  dispatchPointer(container, "pointermove", 90, 90);
  wake.configure({ length: 16 });
  wake.move(140, 90);
  advanceFrame();
  wake.configure({ length: 4 });
  runUntilIdle();
  assert.equal(wake.isActive, true);
  wake.clear();
  assert.equal(wake.isActive, false);
  assert.equal(countPendingFrames(), 0);
});

test("prefersReducedMotion と onReducedMotionChange に対応し，尾ひれ・歪みを省く", () => {
  reducedMotion.matches = true;
  const { wake, context } = createStage({ trigger: "manual", style: "trail", radius: 22 });
  wake.move(40, 50);
  advanceFrame();
  wake.move(200, 70);
  runUntilIdle();

  assert.equal(context.bezierPoints.length, 0, "省モーション時は尾ひれ曲線を描かない");
  assert.ok(context.arcCalls.length > 0, "静かなフェードスポットとして円を描く");
  const lastArc = context.arcCalls.at(-1);
  assert.ok(lastArc && Math.abs(lastArc.x - 200) < 0.1 && Math.abs(lastArc.y - 70) < 0.1);
  assert.equal(countPendingFrames(), 0);

  wake.leave();
  runUntilIdle();
  assert.equal(wake.isActive, false);
  assert.equal(countPendingFrames(), 0);

  // respectReducedMotion: false なら OS 設定が有効でも尾ひれを描く．
  const { wake: fullWake, context: fullContext } = createStage({
    trigger: "manual",
    respectReducedMotion: false,
  });
  fullWake.move(20, 40);
  advanceFrame();
  fullWake.move(180, 40);
  advanceFrame();
  assert.ok(fullContext.bezierPoints.length > 0);
});

test("onReducedMotionChange による動的切り替えと非有限座標・不正オプションへの耐性", () => {
  const queryTarget = new EventTarget();
  let matches = false;
  Object.defineProperty(queryTarget, "matches", {
    get: () => matches,
  });
  globalThis.matchMedia = (() => queryTarget) as unknown as typeof matchMedia;

  const { wake, container, context } = createStage({
    trigger: "pointer",
    radius: -5,
    length: Number.NaN,
    response: 0,
    viscosity: 9,
  });

  // 非有限座標は無視され，ループも始まらない．
  wake.move(Number.NaN, 40);
  wake.move(40, Infinity);
  wake.move(-Infinity, -Infinity);
  dispatchPointer(container, "pointermove", Number.NaN, 50);
  assert.equal(wake.isActive, false);
  assert.equal(countPendingFrames(), 0);

  // 非アクティブ時は OS 設定変化で不要にループを起動しない．
  matches = true;
  queryTarget.dispatchEvent(new Event("change"));
  assert.equal(countPendingFrames(), 0);
  matches = false;
  queryTarget.dispatchEvent(new Event("change"));
  assert.equal(countPendingFrames(), 0);

  wake.move(30, 40);
  advanceFrame();
  wake.move(190, 40);
  advanceFrame();
  const bezierBefore = context.bezierPoints.length;
  assert.ok(bezierBefore > 0);

  matches = true;
  queryTarget.dispatchEvent(new Event("change"));
  runUntilIdle();
  assert.equal(context.bezierPoints.length, bezierBefore, "切り替え後は尾ひれを描かない");
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.hasNonFinite, false);
});

test("dispose でイベント・ループ・Backdrop を解放し，以後の操作を無害化する", () => {
  const { wake, container } = createStage({ trigger: "pointer" });
  assert.equal(container.style.position, "relative");
  assert.equal(container.style.isolation, "isolate");

  dispatchPointer(container, "pointermove", 80, 60);
  assert.equal(wake.isActive, true);
  assert.ok(countPendingFrames() > 0);

  const canvas = latestCanvas!;
  wake.dispose();
  assert.equal(wake.isActive, false);
  assert.equal(countPendingFrames(), 0);
  assert.equal(canvas.removeCount, 1);
  assert.ok(disconnectedObservers >= 1);
  assert.equal(container.style.position, "");
  assert.equal(container.style.isolation, "");

  // 破棄後のイベント・API 呼び出しはすべて無害．
  dispatchPointer(container, "pointermove", 120, 70);
  dispatchPointer(container, "pointerleave", 120, 70);
  wake.move(100, 50);
  wake.leave();
  wake.clear();
  wake.configure({ radius: 30, trigger: "pointer" });
  wake.dispose();
  assert.equal(wake.isActive, false);
  assert.equal(countPendingFrames(), 0);

  installGlobals({ nullContext: true });
  assert.throws(() => createWake(container as unknown as HTMLElement), Error);
});

test("サイズ 0 からの ResizeObserver 通知と明示的な undefined オプションを安全に扱う", () => {
  const { wake, container, context } = createStage(
    {
      fill: undefined,
      style: undefined,
      trigger: undefined,
      radius: undefined,
      length: undefined,
      response: undefined,
      dampingRatio: undefined,
      fadeResponse: undefined,
      viscosity: undefined,
      respectReducedMotion: undefined,
    },
    { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 },
  );
  wake.move(50, 30);
  runUntilIdle();
  assert.equal(context.fillCount, 0);

  container.clientWidth = 240;
  container.clientHeight = 80;
  latestResize?.();
  assert.ok(context.fillCount > 0, "リサイズ後に現在のスポットを描画する");
  assert.equal(wake.isActive, true);
});
