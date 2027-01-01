import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createSplash, type Splash, type SplashOptions } from "../src/splash/index.js";
import { advanceFrame, countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";

function assertFiniteCoords(...values: number[]): void {
  for (const value of values) {
    assert.ok(Number.isFinite(value), `非有限値が描画命令に渡されました: ${value}`);
  }
}

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  globalAlpha = 1;
  transforms: number[][] = [];
  clearRects: number[][] = [];
  fillCount = 0;
  bezierCount = 0;
  quadraticCount = 0;
  minDrawX = Infinity;
  maxDrawX = -Infinity;
  minDrawY = Infinity;
  maxDrawY = -Infinity;

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    assertFiniteCoords(a, b, c, d, e, f);
    this.transforms.push([a, b, c, d, e, f]);
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    assertFiniteCoords(x, y, w, h);
    this.clearRects.push([x, y, w, h]);
  }

  save(): void {}
  restore(): void {}
  beginPath(): void {}
  closePath(): void {}

  moveTo(x: number, y: number): void {
    assertFiniteCoords(x, y);
    this.#trackPoint(x, y);
  }

  lineTo(x: number, y: number): void {
    assertFiniteCoords(x, y);
    this.#trackPoint(x, y);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    assertFiniteCoords(cpx, cpy, x, y);
    this.quadraticCount++;
    this.#trackPoint(x, y);
  }

  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void {
    assertFiniteCoords(cp1x, cp1y, cp2x, cp2y, x, y);
    this.bezierCount++;
    this.#trackPoint(x, y);
  }

  fill(): void {
    this.fillCount++;
  }

  #trackPoint(x: number, y: number): void {
    this.minDrawX = Math.min(this.minDrawX, x);
    this.maxDrawX = Math.max(this.maxDrawX, x);
    this.minDrawY = Math.min(this.minDrawY, y);
    this.maxDrawY = Math.max(this.maxDrawY, y);
  }
}

interface MockCanvas {
  width: number;
  height: number;
  style: Record<string, string>;
  setAttribute(): void;
  remove(): void;
  getContext(): MockContext;
}

const openSplashes: Splash[] = [];
let latestContext = new MockContext();
let latestCanvas: MockCanvas | undefined;
let latestResize: (() => void) | undefined;
let latestMatchMediaListener: (() => void) | undefined;

function installGlobals(): void {
  latestMatchMediaListener = undefined;
  Object.assign(globalThis, {
    devicePixelRatio: 2,
    document: {
      createElement: () => {
        latestContext = new MockContext();
        latestCanvas = {
          width: 0,
          height: 0,
          style: {},
          setAttribute() {},
          remove() {},
          getContext: () => latestContext,
        };
        return latestCanvas;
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
    matchMedia: () => ({
      get matches() {
        return reducedMotion.matches;
      },
      addEventListener(_type: string, listener: () => void) {
        latestMatchMediaListener = listener;
      },
      removeEventListener(_type: string, listener: () => void) {
        if (latestMatchMediaListener === listener) {
          latestMatchMediaListener = undefined;
        }
      },
    }),
    getComputedStyle: () => ({ opacity: "1", position: "static" }),
  });
}

function createStage(
  options: SplashOptions = {},
  size: readonly [number, number] = [200, 120],
): {
  splash: Splash;
  container: EventTarget & {
    clientWidth: number;
    clientHeight: number;
    style: Record<string, string>;
  };
  context: MockContext;
  canvas: MockCanvas;
  triggerResize: () => void;
} {
  installGlobals();
  const base = new EventTarget();
  const container = Object.assign(base, {
    clientWidth: size[0],
    clientHeight: size[1],
    style: { position: "", isolation: "" },
    append() {},
    getBoundingClientRect: () => ({
      left: 10,
      top: 20,
      width: container.clientWidth,
      height: container.clientHeight,
      right: 10 + container.clientWidth,
      bottom: 20 + container.clientHeight,
    }),
  });
  const splash = createSplash(container as unknown as HTMLElement, options);
  openSplashes.push(splash);
  return {
    splash,
    container,
    context: latestContext,
    canvas: latestCanvas!,
    triggerResize: () => latestResize?.(),
  };
}

function createEventWithProps(type: string, props: Record<string, unknown> = {}): Event {
  const event = new Event(type, { cancelable: true });
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(event, key, { value });
  }
  return event;
}

afterEach(() => {
  while (openSplashes.length > 0) {
    openSplashes.pop()!.dispose();
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("burst と bloom の両スタイルがブリッジと涙滴を描き，静止後にループを完全停止する", () => {
  const { splash, context } = createStage({ trigger: "manual", style: "burst", count: 8 });
  splash.burst(100, 60);
  assert.equal(splash.activeCount, 1);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(splash.activeCount, 0);
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > 0);
  assert.ok(context.quadraticCount > 0, "分離前の粘性ブリッジが描かれる");
  assert.ok(context.bezierCount > 0, "中心核・サテライトの涙滴が描かれる");

  const fillsBeforeBloom = context.fillCount;
  const quadsBeforeBloom = context.quadraticCount;
  splash.configure({ style: "bloom" });
  splash.burst(100, 60, { count: 6, radius: 50, angle: 0, spread: Math.PI / 2, strength: 1.2 });
  assert.equal(splash.activeCount, 1);
  // bloom は開ききった後にわずかに中心側へ戻るため，中盤までの最大到達点より後段で内向きへ戻る．
  let peakMaxX = -Infinity;
  for (let i = 0; i < 16; i++) {
    advanceFrame();
    peakMaxX = Math.max(peakMaxX, context.maxDrawX);
  }
  runUntilIdle();
  assert.equal(splash.activeCount, 0);
  assert.equal(countPendingFrames(), 0);
  assert.ok(peakMaxX > 130);
  assert.ok(context.fillCount > fillsBeforeBloom);
  assert.ok(context.quadraticCount > quadsBeforeBloom);
});

test("bleed > 0 の拡張配置・座標変換・クリアと，bleed: 0 への原状復帰が正しく行われる", () => {
  const { splash, canvas, context } = createStage({ trigger: "manual", bleed: 24 }, [80, 40]);

  assert.equal(canvas.style.borderRadius, "");
  assert.equal(canvas.style.inset, "-24px");
  assert.equal(canvas.style.width, "calc(100% + 48px)");
  assert.equal(canvas.style.height, "calc(100% + 48px)");
  // clientWidth=80，bleed=24，dpr=2 のため (80 + 48) * 2 = 256 になる．
  assert.equal(canvas.width, 256);
  assert.equal(canvas.height, 176);
  assert.deepEqual(context.transforms.at(-1), [2, 0, 0, 2, 48, 48]);

  splash.burst(40, 20, { radius: 50 });
  for (let i = 0; i < 10; i++) {
    advanceFrame();
  }
  assert.deepEqual(context.clearRects.at(-1), [-24, -24, 128, 88]);
  assert.ok(context.minDrawX < 0 || context.maxDrawX > 80, "コンテナ外側の余白まで描画される");

  splash.configure({ bleed: 0 });
  assert.equal(canvas.style.borderRadius, "inherit");
  assert.equal(canvas.style.inset, "0");
  assert.equal(canvas.style.width, "100%");
  assert.equal(canvas.style.height, "100%");
  assert.equal(canvas.width, 160);
  assert.equal(canvas.height, 80);
  assert.deepEqual(context.transforms.at(-1), [2, 0, 0, 2, 0, 0]);

  advanceFrame();
  assert.deepEqual(context.clearRects.at(-1), [0, 0, 80, 40]);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("attract → release と attract → absorb が連携し，保持静止後もループを止める", () => {
  const { splash, context } = createStage({ trigger: "manual" });
  splash.attract(160, 80);
  assert.equal(splash.isAttracting, true);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(splash.isAttracting, true, "静止後も吸引状態は維持される");
  assert.equal(countPendingFrames(), 0, "吸引位置が静止すればループも停止する");
  assert.ok(context.quadraticCount > 0, "中央アンカーから吸引先への液柱ブリッジが描かれる");

  splash.release();
  assert.equal(splash.isAttracting, false);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  splash.attract(170, 90);
  runUntilIdle();
  assert.equal(splash.isAttracting, true);

  splash.absorb(150, 70);
  assert.equal(splash.isAttracting, false);
  assert.equal(splash.activeCount, 1);
  runUntilIdle();
  assert.equal(splash.activeCount, 0);
  assert.equal(countPendingFrames(), 0);

  splash.burst(100, 60);
  splash.attract(120, 60);
  splash.clear();
  assert.equal(splash.activeCount, 0);
  assert.equal(splash.isAttracting, false);
  assert.equal(countPendingFrames(), 0);
});

test("Canvas 2D を取得できない場合は例外を投げる", () => {
  installGlobals();
  Object.assign(globalThis, {
    document: {
      createElement: () => ({ style: {}, setAttribute() {}, remove() {}, getContext: () => null }),
    },
  });
  const container = {
    clientWidth: 100,
    clientHeight: 100,
    style: { position: "", isolation: "" },
    append() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }),
  };
  assert.throws(() => createSplash(container as unknown as HTMLElement), /Canvas 2D/);
});

test("trigger: click（detail === 0 含む）と pointerdown が正しく発火する", () => {
  const { splash: clickSplash, container: clickContainer } = createStage({ trigger: "click" });
  clickContainer.dispatchEvent(createEventWithProps("click", { detail: 0 }));
  assert.equal(clickSplash.activeCount, 1);

  clickContainer.dispatchEvent(
    createEventWithProps("click", { detail: 1, clientX: 50, clientY: 60 }),
  );
  assert.equal(clickSplash.activeCount, 2);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  const { splash: pointerSplash, container: pointerContainer } = createStage({
    trigger: "pointerdown",
  });
  pointerContainer.dispatchEvent(createEventWithProps("pointerdown", { clientX: 40, clientY: 50 }));
  assert.equal(pointerSplash.activeCount, 1);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("trigger: drop はネストした dragenter/dragleave を正しく数え，preventDefault を呼ばない", () => {
  const { splash, container } = createStage({ trigger: "drop" });

  const enterOuter = createEventWithProps("dragenter", { clientX: 120, clientY: 80 });
  container.dispatchEvent(enterOuter);
  assert.equal(enterOuter.defaultPrevented, false);
  assert.equal(splash.isAttracting, true);

  // 子要素への進入と親からの離脱が連続しても吸引が切れないこと．
  container.dispatchEvent(createEventWithProps("dragenter", { clientX: 130, clientY: 85 }));
  container.dispatchEvent(createEventWithProps("dragleave"));
  assert.equal(splash.isAttracting, true);

  const dragOver = createEventWithProps("dragover", { clientX: 150, clientY: 90 });
  container.dispatchEvent(dragOver);
  assert.equal(dragOver.defaultPrevented, false);
  assert.equal(splash.isAttracting, true);

  // さらに深い要素へ移ってから抜けても，最後にコンテナから出た時点で release される．
  container.dispatchEvent(createEventWithProps("dragenter", { clientX: 155, clientY: 92 }));
  container.dispatchEvent(createEventWithProps("dragleave"));
  assert.equal(splash.isAttracting, true);
  container.dispatchEvent(createEventWithProps("dragleave"));
  assert.equal(splash.isAttracting, false);
  runUntilIdle();

  container.dispatchEvent(createEventWithProps("dragenter", { clientX: 110, clientY: 70 }));
  const dropEvent = createEventWithProps("drop", { clientX: 115, clientY: 75 });
  container.dispatchEvent(dropEvent);
  assert.equal(dropEvent.defaultPrevented, false);
  assert.equal(splash.isAttracting, false);
  assert.equal(splash.activeCount, 1);
  runUntilIdle();
  assert.equal(splash.activeCount, 0);
  assert.equal(countPendingFrames(), 0);
});

test("連打しても MAX_EVENTS = 8 を超えない", () => {
  const { splash } = createStage({ trigger: "manual" });
  for (let i = 0; i < 15; i++) {
    splash.burst(80, 50);
  }
  assert.equal(splash.activeCount, 8);
  runUntilIdle();
  assert.equal(splash.activeCount, 0);
  assert.equal(countPendingFrames(), 0);
});

test("prefersReducedMotion と onReducedMotionChange 動的切替に対応する", () => {
  reducedMotion.matches = true;
  const { splash, context } = createStage({ trigger: "manual" });

  splash.attract(140, 70);
  assert.equal(splash.isAttracting, true);
  assert.equal(countPendingFrames(), 0, "reduced-motion 中は静的ハイライトのみでループを回さない");
  assert.ok(context.fillCount > 0);
  assert.equal(context.quadraticCount, 0);

  splash.burst(90, 50);
  assert.equal(splash.activeCount, 1);
  runUntilIdle();
  assert.equal(context.quadraticCount, 0, "reduced-motion 中はブリッジを描かない");
  assert.equal(splash.activeCount, 0);

  // 動的切替：有効 -> 無効へ切り替えるとブリッジ付きの通常描画が復活する．
  reducedMotion.matches = false;
  latestMatchMediaListener?.();
  runUntilIdle();
  assert.ok(context.quadraticCount > 0);
  assert.equal(countPendingFrames(), 0);

  // 無効 -> 有効へ切り替えると再び静止・簡略化される．
  reducedMotion.matches = true;
  latestMatchMediaListener?.();
  assert.equal(countPendingFrames(), 0);

  // respectReducedMotion: false 指定時は OS 設定が有効でも通常通り飛散する．
  splash.configure({ respectReducedMotion: false });
  const fillsBeforeOverride = context.fillCount;
  const quadsBeforeOverride = context.quadraticCount;
  splash.burst(90, 50);
  runUntilIdle();
  assert.ok(context.fillCount > fillsBeforeOverride);
  assert.ok(context.quadraticCount > quadsBeforeOverride);
  assert.equal(countPendingFrames(), 0);

  // bleed と respectReducedMotion を同時更新しても静的ハイライトへ正しく切り替わる．
  splash.configure({ bleed: 12, respectReducedMotion: true });
  assert.equal(countPendingFrames(), 0);
});

test("非有限値・範囲外オプションに耐え，dispose() で原状回復・完全無害化する", () => {
  const { splash, container, context } = createStage({ trigger: "click" });
  assert.equal(container.style.position, "relative");
  assert.equal(container.style.isolation, "isolate");

  // attract は非有限座標を安全に無視する．
  splash.attract(Number.NaN, 50);
  assert.equal(splash.isAttracting, false);
  splash.attract(50, Infinity);
  assert.equal(splash.isAttracting, false);

  // burst / absorb の非有限座標は中央フォールバックで安全に動作する．
  splash.burst(Number.NaN, -Infinity, {
    count: Number.NaN,
    radius: -20,
    angle: Infinity,
    spread: Number.NaN,
    strength: Number.NaN,
  });
  assert.equal(splash.activeCount, 1);
  runUntilIdle();

  splash.attract(160, 80);
  splash.absorb(Infinity, Number.NaN);
  assert.equal(splash.isAttracting, false);
  assert.equal(splash.activeCount, 1);
  runUntilIdle();

  splash.configure({
    count: Number.NaN,
    radius: -10,
    viscosity: Infinity,
    bleed: -5,
    response: 0,
    fadeResponse: Number.NaN,
  });
  assert.ok(context.fillCount > 0);

  // dispose 冪等性・スタイル復帰・購読解除・破棄後無害化．
  splash.dispose();
  splash.dispose();
  assert.equal(container.style.position, "");
  assert.equal(container.style.isolation, "");
  assert.equal(latestMatchMediaListener, undefined);

  splash.burst(50, 50);
  splash.attract(60, 60);
  splash.absorb(70, 70);
  splash.release();
  splash.clear();
  splash.configure({ trigger: "drop", bleed: 20 });
  container.dispatchEvent(createEventWithProps("click", { detail: 0 }));

  assert.equal(splash.activeCount, 0);
  assert.equal(splash.isAttracting, false);
  assert.equal(countPendingFrames(), 0);
});

test("Canvas 2D を取得できない場合は例外を投げる", () => {
  installGlobals();
  Object.assign(globalThis, {
    document: {
      createElement: () => ({ style: {}, setAttribute() {}, remove() {}, getContext: () => null }),
    },
  });
  const container = {
    clientWidth: 100,
    clientHeight: 100,
    style: { position: "", isolation: "" },
    append() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }),
  };
  assert.throws(() => createSplash(container as unknown as HTMLElement), /Canvas 2D/);
});
