import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  createPlume,
  type Plume,
  type PlumeOptions,
  type PlumeOrigin,
} from "../src/plume/index.js";
import {
  advanceFrame,
  countPendingFrames,
  interruptLastUpdate,
  reducedMotion,
  runUntilIdle,
} from "./fakeBrowser.js";

interface PathPoint {
  x: number;
  y: number;
}

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  transforms: number[][] = [];
  clearCount = 0;
  beginPathCount = 0;
  closePathCount = 0;
  fillCount = 0;
  points: PathPoint[] = [];
  #currentPath: PathPoint[] = [];

  setTransform(...args: number[]): void {
    this.transforms.push(args);
  }

  clearRect(): void {
    this.clearCount++;
  }

  beginPath(): void {
    this.beginPathCount++;
    this.#currentPath = [];
  }

  moveTo(x: number, y: number): void {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `非有限座標 moveTo(${x}, ${y})`);
    this.#currentPath.push({ x, y });
  }

  lineTo(x: number, y: number): void {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `非有限座標 lineTo(${x}, ${y})`);
    this.#currentPath.push({ x, y });
  }

  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void {
    assert.ok(
      Number.isFinite(cp1x) &&
        Number.isFinite(cp1y) &&
        Number.isFinite(cp2x) &&
        Number.isFinite(cp2y) &&
        Number.isFinite(x) &&
        Number.isFinite(y),
      `非有限座標 bezierCurveTo(${cp1x}, ${cp1y}, ${cp2x}, ${cp2y}, ${x}, ${y})`,
    );
    this.#currentPath.push({ x, y });
  }

  closePath(): void {
    this.closePathCount++;
  }

  fill(): void {
    this.fillCount++;
    this.points = [...this.#currentPath];
  }
}

let latestContext = new MockContext();
let latestResize: (() => void) | undefined;
let latestIntersection:
  | ((entries: ReadonlyArray<{ isIntersecting: boolean }>) => void)
  | undefined;
const observedElements = new Set<object>();
const disconnectedObservers: number[] = [];
const openPlumes: Plume[] = [];

function installGlobals(options: { withIntersection?: boolean } = {}): void {
  observedElements.clear();
  disconnectedObservers.length = 0;
  latestResize = undefined;
  latestIntersection = undefined;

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
      observe(target: object): void {
        observedElements.add(target);
      }
      unobserve(target: object): void {
        observedElements.delete(target);
      }
      disconnect(): void {
        observedElements.clear();
        disconnectedObservers.push(1);
      }
    },
    IntersectionObserver: options.withIntersection
      ? class {
          constructor(callback: (entries: ReadonlyArray<{ isIntersecting: boolean }>) => void) {
            latestIntersection = callback;
          }
          observe(): void {}
          disconnect(): void {}
        }
      : undefined,
    getComputedStyle: () => ({
      opacity: "1",
      position: "relative",
      borderTopLeftRadius: "14px",
    }),
  });
}

function mockElement(
  left: number,
  top: number,
  width: number,
  height: number,
): HTMLElement {
  return {
    clientWidth: width,
    clientHeight: height,
    clientLeft: 0,
    clientTop: 0,
    scrollLeft: 0,
    scrollTop: 0,
    style: { position: "", isolation: "" },
    append() {},
    getBoundingClientRect: () => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    }),
  } as unknown as HTMLElement;
}

function createStage(
  options: PlumeOptions = {},
  envOptions: { withIntersection?: boolean } = {},
): {
  plume: Plume;
  container: HTMLElement;
  context: MockContext;
} {
  installGlobals(envOptions);
  const container = mockElement(0, 0, 400, 300);
  const plume = createPlume(container, options);
  openPlumes.push(plume);
  return { plume, container, context: latestContext };
}

afterEach(() => {
  while (openPlumes.length > 0) {
    openPlumes.pop()!.dispose();
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("callout スタイルで開いた後も吹き出し首が単一閉パスで描かれ，静止後にループが停止する", () => {
  const { plume, context } = createStage({
    style: "callout",
    fill: "rgba(20, 24, 28, 0.5)",
    panel: { x: 80, y: 40, width: 200, height: 64, radius: 16 },
    anchor: { x: 180, y: 140 },
  });
  const updates: number[] = [];
  plume.onUpdate((value) => updates.push(value));

  assert.equal(plume.isOpen, false);
  assert.equal(plume.progress, 0);
  assert.equal(countPendingFrames(), 0);

  plume.open();
  assert.equal(plume.isOpen, true);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();

  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);
  assert.ok(updates.length > 0);
  assert.equal(updates.at(-1), 1);

  // 単一閉パス描画のため，最後のフレームは beginPath/closePath/fill が 1 回ずつ対応する．
  assert.equal(context.fillStyle, "rgba(20, 24, 28, 0.5)");
  assert.equal(context.beginPathCount, context.fillCount);
  assert.equal(context.closePathCount, context.fillCount);

  // callout は静止後もアンカー座標 y = 140 まで首が届いている．
  const maxY = Math.max(...context.points.map((point) => point.y));
  assert.ok(maxY >= 139, `callout の先端がアンカーに届いていません: maxY=${maxY}`);

  plume.close();
  assert.equal(plume.isOpen, false);
  runUntilIdle();
  assert.equal(plume.progress, 0);
  assert.equal(countPendingFrames(), 0);
});

test("bud スタイルは展開途中でブリッジを形成し，progress >= 0.58 でピンチオフ分離して静止する", () => {
  const { plume, context } = createStage({
    style: "bud",
    panel: { x: 100, y: 40, width: 160, height: 56, radius: 14 },
    anchor: { x: 180, y: 140 },
  });

  plume.open();
  let sawBridgeBeforePinch = false;
  for (let frame = 0; frame < 40 && countPendingFrames() > 0; frame++) {
    advanceFrame();
    if (plume.progress > 0.12 && plume.progress < 0.55) {
      const maxY = Math.max(...context.points.map((point) => point.y));
      if (maxY > 110) {
        sawBridgeBeforePinch = true;
      }
    }
  }
  assert.ok(sawBridgeBeforePinch, "bud の展開前半でアンカー方向へのブリッジが確認できません");

  runUntilIdle();
  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);

  // ピンチオフ完了後はパネル下端 y = 96 付近で独立し，アンカー y = 140 には達しない．
  const settledMaxY = Math.max(...context.points.map((point) => point.y));
  assert.ok(settledMaxY <= 97.5, `ピンチオフ後に首が残っています: settledMaxY=${settledMaxY}`);
});

test("toggle / set / immediate: true が仕様通りに動作する", () => {
  const { plume, context } = createStage({
    panel: { x: 60, y: 60, width: 180, height: 80 },
    anchor: "bottom",
  });

  plume.open({ immediate: true });
  assert.equal(plume.isOpen, true);
  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.fillCount, 1);

  plume.close({ immediate: true });
  assert.equal(plume.isOpen, false);
  assert.equal(plume.progress, 0);
  assert.equal(countPendingFrames(), 0);

  plume.set(true);
  assert.equal(plume.isOpen, true);
  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);

  plume.toggle();
  assert.equal(plume.isOpen, false);
  runUntilIdle();
  assert.equal(plume.progress, 0);
  assert.equal(countPendingFrames(), 0);

  plume.toggle();
  assert.equal(plume.isOpen, true);
  runUntilIdle();
  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);
});

test("setAnchor（HTMLElement / PlumePoint / PlumeOrigin）と内包時の首省略および setPanel / pulse / refresh が動作する", () => {
  const { plume, context } = createStage({
    open: true,
    panel: { x: 100, y: 80, width: 160, height: 60, radius: 12 },
    anchor: "center",
  });

  assert.equal(plume.isOpen, true);
  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);

  // center（パネル内包）では首を省略し，パネル境界内に収まる．
  const minXCenter = Math.min(...context.points.map((point) => point.x));
  const maxXCenter = Math.max(...context.points.map((point) => point.x));
  const minYCenter = Math.min(...context.points.map((point) => point.y));
  const maxYCenter = Math.max(...context.points.map((point) => point.y));
  assert.ok(minXCenter >= 99.5 && maxXCenter <= 260.5);
  assert.ok(minYCenter >= 79.5 && maxYCenter <= 140.5);

  const origins: PlumeOrigin[] = ["top", "bottom", "left", "right", "center"];
  for (const origin of origins) {
    plume.setAnchor(origin);
    runUntilIdle();
    assert.equal(countPendingFrames(), 0);
  }

  // HTMLElement アンカー・パネルを観察し，座標変化に追従できる．
  const anchorButton = mockElement(160, 200, 80, 32);
  const panelBox = mockElement(80, 40, 200, 60);
  plume.setPanel(panelBox);
  plume.setAnchor(anchorButton);
  assert.ok(observedElements.has(panelBox));
  assert.ok(observedElements.has(anchorButton));
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  const buttonTopMaxY = Math.max(...context.points.map((point) => point.y));
  assert.ok(buttonTopMaxY >= 199, `HTMLElement アンカー上端へ首が伸びていません: ${buttonTopMaxY}`);

  // PlumePoint 指定と refresh による再計測．
  plume.setAnchor({ x: 320, y: 70 });
  runUntilIdle();
  const rightMaxX = Math.max(...context.points.map((point) => point.x));
  assert.ok(rightMaxX >= 319, `PlumePoint へ首が伸びていません: ${rightMaxX}`);

  plume.setPanel(undefined);
  latestResize?.();
  runUntilIdle();

  // pulse による表面張力ゆらぎ後にループが停止する．
  plume.pulse(1.2);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("renderPath カスタム描画フックが標準 fill の代わりに呼ばれる", () => {
  let customCalls = 0;
  let tracedPoints = 0;
  const { plume, context } = createStage({
    panel: { x: 80, y: 80, width: 160, height: 60 },
    anchor: { x: 160, y: 180 },
    renderPath: (ctx, trace) => {
      customCalls++;
      trace();
      ctx.fillStyle = "#c73e2b";
      ctx.fill();
      tracedPoints = (ctx as unknown as MockContext).points.length;
    },
  });

  plume.open({ immediate: true });
  assert.equal(customCalls, 1);
  assert.equal(context.fillStyle, "#c73e2b");
  assert.ok(tracedPoints > 0);

  // renderPath を解除すると既定の fill に戻る．
  plume.configure({ renderPath: undefined, fill: "#1f4b73" });
  assert.equal(customCalls, 1);
  assert.equal(context.fillStyle, "#1f4b73");
  assert.equal(countPendingFrames(), 0);
});

test("prefersReducedMotion 有効時はアニメーションと pulse を省き静的描画で即停止する", () => {
  reducedMotion.matches = true;
  const { plume, context } = createStage({
    style: "callout",
    panel: { x: 80, y: 40, width: 160, height: 60 },
    anchor: { x: 160, y: 150 },
  });

  plume.open();
  assert.equal(plume.isOpen, true);
  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);
  // callout は reduced-motion でも静的ネック付きで描かれる．
  const maxY = Math.max(...context.points.map((point) => point.y));
  assert.ok(maxY >= 149, `reduced-motion callout の静的ネックが欠けています: ${maxY}`);

  plume.pulse(1.5);
  assert.equal(countPendingFrames(), 0);

  plume.close();
  assert.equal(plume.isOpen, false);
  assert.equal(plume.progress, 0);
  assert.equal(countPendingFrames(), 0);

  // 閉じた状態の pulse や重複 close もループを起こさない．
  reducedMotion.matches = false;
  plume.pulse(1);
  plume.close();
  assert.equal(countPendingFrames(), 0);
});

test("非有限値の座標・矩形・設定値・pulse を安全に処理し例外や無限ループを起こさない", () => {
  const { plume } = createStage({
    padding: Number.NaN,
    radius: Number.POSITIVE_INFINITY,
    neckWidth: Number.NEGATIVE_INFINITY,
    tipRadius: Number.NaN,
    tension: Number.NaN,
    wobble: Number.POSITIVE_INFINITY,
    response: -1,
    dampingRatio: 0,
    panel: { x: Number.NaN, y: 20, width: Number.POSITIVE_INFINITY, height: 60 },
    anchor: { x: Number.NaN, y: Number.NEGATIVE_INFINITY },
  });

  plume.open({ immediate: true });
  assert.equal(plume.progress, 1);
  plume.setPanel({ x: 40, y: 40, width: 160, height: 60, radius: Number.NaN });
  plume.setAnchor({ x: Number.POSITIVE_INFINITY, y: 140 });
  plume.configure({
    tension: Number.NaN,
    wobble: Number.NaN,
    response: Number.NaN,
    dampingRatio: Number.POSITIVE_INFINITY,
    padding: -10,
  });
  plume.pulse(Number.NaN);
  plume.pulse(Number.POSITIVE_INFINITY);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("IntersectionObserver で非表示時の描画を抑え，dispose 後は原状回復して操作を無害化する", () => {
  const { plume, container, context } = createStage(
    {
      open: true,
      panel: { x: 80, y: 40, width: 160, height: 60 },
      anchor: { x: 160, y: 140 },
    },
    { withIntersection: true },
  );

  const initialFills = context.fillCount;
  latestIntersection?.([{ isIntersecting: false }]);
  plume.refresh();
  assert.equal(context.fillCount, initialFills);

  latestIntersection?.([{ isIntersecting: true }]);
  assert.ok(context.fillCount > initialFills);

  plume.dispose();
  assert.equal(container.style.isolation, "");
  assert.ok(disconnectedObservers.length > 0);

  // 二重 dispose と破棄後の操作は無害．
  const fillsAfterDispose = context.fillCount;
  plume.dispose();
  plume.open();
  plume.close();
  plume.toggle();
  plume.set(false);
  plume.setAnchor("top");
  plume.setPanel(undefined);
  plume.pulse();
  plume.refresh();
  plume.configure({ fill: "#000000" });
  assert.equal(plume.isOpen, true);
  assert.equal(context.fillCount, fillsAfterDispose);
  assert.equal(countPendingFrames(), 0);
});

test("斜め角アンカー・radius=0・動作中の reduced-motion 切替でも破綻せず静止する", () => {
  const { plume, context } = createStage({
    style: "callout",
    radius: 0,
    panel: { x: 80, y: 80, width: 120, height: 60 },
    anchor: { x: 240, y: 180 },
    respectReducedMotion: false,
  });

  plume.open();
  advanceFrame();
  advanceFrame();
  assert.ok(plume.progress > 0 && plume.progress < 1);

  const updates: number[] = [];
  plume.onUpdate((value) => updates.push(value));

  reducedMotion.matches = true;
  plume.configure({ respectReducedMotion: true });
  assert.equal(plume.progress, 1);
  assert.equal(updates.at(-1), 1);
  assert.equal(countPendingFrames(), 0);

  const maxX = Math.max(...context.points.map((point) => point.x));
  const maxY = Math.max(...context.points.map((point) => point.y));
  assert.ok(maxX >= 239 && maxY >= 179, "斜め角の callout 先端がアンカーに届いていません");
});

test("OS の reduced-motion 変更通知（onReducedMotionChange）で動作中アニメーションが即停止する", () => {
  const originalMatchMedia = globalThis.matchMedia;
  const mediaTarget = new EventTarget();
  Object.defineProperty(mediaTarget, "matches", {
    get: () => reducedMotion.matches,
  });
  Object.assign(globalThis, { matchMedia: () => mediaTarget });

  try {
    const { plume } = createStage({
      panel: { x: 80, y: 40, width: 160, height: 60 },
      anchor: { x: 160, y: 140 },
    });
    plume.open();
    advanceFrame();
    assert.ok(plume.progress > 0 && plume.progress < 1);
    assert.ok(countPendingFrames() > 0);

    reducedMotion.matches = true;
    mediaTarget.dispatchEvent(new Event("change"));
    assert.equal(plume.progress, 1);
    assert.equal(countPendingFrames(), 0);
  } finally {
    Object.assign(globalThis, { matchMedia: originalMatchMedia });
  }
});

test("アニメーション途中の immediate: true / set() でループが即停止し onUpdate が重複発火しない", () => {
  const { plume } = createStage({
    panel: { x: 80, y: 40, width: 160, height: 60 },
    anchor: { x: 160, y: 140 },
  });
  const updates: number[] = [];
  plume.onUpdate((value) => updates.push(value));

  plume.open();
  advanceFrame();
  assert.ok(countPendingFrames() > 0);
  const countBeforeClose = updates.length;

  plume.close({ immediate: true });
  assert.equal(plume.progress, 0);
  assert.equal(countPendingFrames(), 0);
  assert.equal(updates.length, countBeforeClose + 1);
  assert.equal(updates.at(-1), 0);

  // 追加フレームを進めても余分な #advance や重複通知は起きない．
  advanceFrame();
  assert.equal(updates.length, countBeforeClose + 1);

  plume.open();
  advanceFrame();
  const countBeforeSet = updates.length;
  plume.set(true);
  assert.equal(plume.progress, 1);
  assert.equal(countPendingFrames(), 0);
  assert.equal(updates.length, countBeforeSet + 1);
  assert.equal(updates.at(-1), 1);

  advanceFrame();
  assert.equal(updates.length, countBeforeSet + 1);

  // set(false) でも同様に即時停止し重複通知しない．
  plume.close();
  advanceFrame();
  const countBeforeSetFalse = updates.length;
  plume.set(false);
  assert.equal(plume.progress, 0);
  assert.equal(countPendingFrames(), 0);
  assert.equal(updates.length, countBeforeSetFalse + 1);
  assert.equal(updates.at(-1), 0);
});

test("最後の通知の中で閉じ始めても，最後まで閉じる", () => {
  let plume!: Plume;
  interruptLastUpdate(
    (onUpdate) => {
      ({ plume } = createStage());
      plume.onUpdate(onUpdate);
      plume.open();
    },
    () => plume.close(),
  );
  assert.equal(plume.isOpen, false);
  assert.equal(plume.progress, 0);
});

test("通知の中で開き続けるように伝えても，静止すれば止まる", () => {
  const { plume } = createStage();
  plume.onUpdate(() => plume.open());
  plume.open();
  runUntilIdle();
  assert.equal(plume.progress, 1);
});
