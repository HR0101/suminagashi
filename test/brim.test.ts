import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createBrim, type Brim, type BrimOptions } from "../src/brim/index.js";
import { countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  strokeStyle: string | CanvasGradient | CanvasPattern = "";
  globalAlpha = 1;
  lineWidth = 1;
  fillCount = 0;
  strokeCount = 0;
  clearCount = 0;
  points: { x: number; y: number }[] = [];

  setTransform(): void {}
  clearRect(): void {
    this.clearCount++;
  }
  save(): void {}
  restore(): void {}
  beginPath(): void {
    this.points.length = 0;
  }
  moveTo(x: number, y: number): void {
    this.#recordPoint(x, y);
  }
  lineTo(x: number, y: number): void {
    this.#recordPoint(x, y);
  }
  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void {
    this.#recordPoint(cp1x, cp1y);
    this.#recordPoint(cp2x, cp2y);
    this.#recordPoint(x, y);
  }
  closePath(): void {}
  fill(): void {
    this.fillCount++;
  }
  stroke(): void {
    assert.ok(Number.isFinite(this.lineWidth), "lineWidth が非有限です");
    this.strokeCount++;
  }

  #recordPoint(x: number, y: number): void {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `非有限座標を検出: (${x}, ${y})`);
    this.points.push({ x, y });
  }
}

let latestContext = new MockContext();
let motionChangeListener: (() => void) | undefined;
let resizeCallback: (() => void) | undefined;
const openBrims: Brim[] = [];

function installGlobals(borderRadius = "12px"): void {
  motionChangeListener = undefined;
  Object.assign(globalThis, {
    devicePixelRatio: 1,
    document: {
      createElement: () => {
        latestContext = new MockContext();
        return {
          style: {},
          width: 0,
          height: 0,
          setAttribute() {},
          remove() {},
          getContext: () => latestContext,
        };
      },
    },
    ResizeObserver: class {
      constructor(callback: () => void) {
        resizeCallback = callback;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
    matchMedia: () => ({
      get matches(): boolean {
        return reducedMotion.matches;
      },
      addEventListener(_type: string, listener: () => void): void {
        motionChangeListener = listener;
      },
      removeEventListener(_type: string, listener: () => void): void {
        if (motionChangeListener === listener) {
          motionChangeListener = undefined;
        }
      },
    }),
    getComputedStyle: () => ({
      opacity: "1",
      position: "relative",
      borderTopLeftRadius: borderRadius,
    }),
  });
}

function createStage(
  options: BrimOptions = {},
  dimensions: { width?: number; height?: number; borderRadius?: string } = {},
): {
  brim: Brim;
  container: EventTarget & {
    clientWidth: number;
    clientHeight: number;
    style: Record<string, string>;
    contains: (node: Node | null) => boolean;
    containedNodes: Set<unknown>;
  };
  context: MockContext;
} {
  installGlobals(dimensions.borderRadius ?? "12px");
  const width = dimensions.width ?? 240;
  const height = dimensions.height ?? 60;
  const containedNodes = new Set<unknown>();
  const base = new EventTarget();
  const container = Object.assign(base, {
    clientWidth: width,
    clientHeight: height,
    style: { position: "", isolation: "" },
    containedNodes,
    contains(node: Node | null): boolean {
      return containedNodes.has(node);
    },
    append() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height, right: width, bottom: height }),
  });
  const brim = createBrim(container as unknown as HTMLElement, options);
  openBrims.push(brim);
  return { brim, container, context: latestContext };
}

function dispatchPointer(target: EventTarget, type: string, clientX: number, clientY: number): void {
  const event = new Event(type);
  Object.defineProperty(event, "clientX", { value: clientX });
  Object.defineProperty(event, "clientY", { value: clientY });
  target.dispatchEvent(event);
}

afterEach(() => {
  while (openBrims.length > 0) {
    openBrims.pop()!.dispose();
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("focus() で左右から合流描画され，blur() で滑らかに退いてループが完全停止する", () => {
  const { brim, context } = createStage({ trigger: "manual", fill: "#224466" });
  assert.equal(brim.isFocused, false);

  brim.focus(0.25);
  assert.equal(brim.isFocused, true);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > 0, "展開・合流の過程で液体リボンが描かれる");
  assert.ok(context.strokeCount > 0, "静止後は均一リングとして描かれる");
  assert.equal(context.strokeStyle, "#224466");

  const fillsBeforeBlur = context.fillCount;
  brim.blur();
  assert.equal(brim.isFocused, false);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > fillsBeforeBlur, "blur 中に退くリボンが描かれる");
});

test("hover() は最短周期経路で外周上を追従し，leave() で収束する", () => {
  const { brim, context } = createStage({ trigger: "manual", swell: 5 });
  // 上辺中央（s = 0）の少し右から少し左へ跨いで移動する．
  brim.hover(132, 2);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > 0);

  brim.hover(108, 2);
  assert.ok(countPendingFrames() > 0);
  let visitedBottomEdge = false;
  const origFill = context.fill.bind(context);
  context.fill = () => {
    origFill();
    if (context.points.some((point) => point.y > 52)) {
      visitedBottomEdge = true;
    }
  };
  runUntilIdle();
  assert.equal(visitedBottomEdge, false, "s=0 を跨いでも下辺側へ大回りしない");
  assert.equal(countPendingFrames(), 0);

  brim.leave();
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("pulse() で外周全体へ波紋パルスが広がり，収束後にループが止まる", () => {
  const { brim, context } = createStage({ trigger: "manual" });
  brim.pulse(1.4, 0.75);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > 0);

  brim.focus();
  runUntilIdle();
  const fillsBeforePulse = context.fillCount;
  brim.pulse(1, 0.1);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > fillsBeforePulse);
});

test("focusin / focusout / pointermove / pointerleave に自動応答し，trigger 変更も反映される", () => {
  const { brim, container } = createStage({ trigger: "both" });

  container.dispatchEvent(new Event("focusin"));
  assert.equal(brim.isFocused, true);
  runUntilIdle();

  // 子要素間のフォーカス移動（relatedTarget がコンテナ内）では blur しない．
  const child = {};
  container.containedNodes.add(child);
  const innerMove = new Event("focusout");
  Object.defineProperty(innerMove, "relatedTarget", { value: child });
  container.dispatchEvent(innerMove);
  assert.equal(brim.isFocused, true);

  container.dispatchEvent(new Event("focusout"));
  assert.equal(brim.isFocused, false);
  runUntilIdle();

  dispatchPointer(container, "pointermove", 200, 12);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();

  container.dispatchEvent(new Event("pointerleave"));
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();

  brim.configure({ trigger: "focus" });
  dispatchPointer(container, "pointermove", 40, 10);
  assert.equal(countPendingFrames(), 0, "trigger: focus では pointermove に反応しない");
  container.dispatchEvent(new Event("focusin"));
  assert.equal(brim.isFocused, true);
  runUntilIdle();
  container.dispatchEvent(new Event("focusout"));
  assert.equal(brim.isFocused, false);
  runUntilIdle();

  brim.configure({ trigger: "hover" });
  container.dispatchEvent(new Event("focusin"));
  assert.equal(brim.isFocused, false, "trigger: hover では focusin に反応しない");

  brim.configure({ trigger: "manual", lineWidth: 4, radius: 0, fill: "#ff3366" });
  container.dispatchEvent(new Event("focusin"));
  assert.equal(brim.isFocused, false);
  dispatchPointer(container, "pointermove", 80, 20);
  assert.equal(countPendingFrames(), 0);
});

test("pointerdown の位置を起点に focusin が開始され，% 角丸や Canvas 2D 非対応も安全に扱う", () => {
  const { brim, container, context } = createStage(
    { trigger: "focus" },
    { width: 200, height: 80, borderRadius: "50%" },
  );
  dispatchPointer(container, "pointerdown", 196, 40);
  container.dispatchEvent(new Event("focusin"));
  assert.equal(brim.isFocused, true);
  runUntilIdle();
  assert.ok(context.strokeCount > 0);

  // getComputedStyle が borderTopLeftRadius を返さない環境および getContext null 時の防御．
  Object.assign(globalThis, {
    getComputedStyle: () => ({ opacity: "1", position: "relative" }),
  });
  brim.configure({ radius: undefined });
  assert.equal(brim.isFocused, true);

  Object.assign(globalThis, {
    document: {
      createElement: () => ({ style: {}, setAttribute() {}, remove() {}, getContext: () => null }),
    },
  });
  assert.throws(() => createBrim(container as unknown as HTMLElement), Error);
});

test("prefersReducedMotion と onReducedMotionChange に対応し，静的ボーダーへ即座に切り替わる", () => {
  reducedMotion.matches = true;
  const { brim, context } = createStage({ trigger: "manual" });

  brim.focus();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.strokeCount > 0);
  assert.equal(context.fillCount, 0);

  brim.pulse(1.5, 0.5);
  assert.equal(countPendingFrames(), 0);

  brim.blur();
  assert.equal(countPendingFrames(), 0);

  brim.hover(40, 10);
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.strokeCount >= 2);
  brim.leave();
  assert.equal(countPendingFrames(), 0);

  // 動的変更で reduced-motion が有効になったら即座に静止へ切り替える．
  reducedMotion.matches = false;
  brim.focus();
  assert.ok(countPendingFrames() > 0);
  reducedMotion.matches = true;
  motionChangeListener?.();
  assert.equal(countPendingFrames(), 0);

  // respectReducedMotion: false なら reduced-motion でも通常アニメーションする．
  brim.blur();
  brim.configure({ respectReducedMotion: false });
  brim.focus();
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
});

test("非有限値・負値・ゼロサイズ・角丸0や極大角丸でも安全に動作する", () => {
  const { brim, container } = createStage({ trigger: "manual" });
  brim.focus(Number.NaN);
  brim.hover(Number.NaN, 10);
  brim.hover(10, Infinity);
  brim.pulse(Number.NaN, Infinity);
  brim.pulse(-2);
  brim.configure({
    lineWidth: Number.NaN,
    swell: -10,
    radius: Number.NEGATIVE_INFINITY,
    response: 0,
    dampingRatio: Number.NaN,
  });
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  // サイズ 0 および角丸境界（0px / 999px）での耐性．
  container.clientWidth = 0;
  container.clientHeight = 0;
  resizeCallback?.();
  brim.hover(10, 10);
  brim.pulse(1, 0.5);
  runUntilIdle();

  container.clientWidth = 120;
  container.clientHeight = 40;
  brim.configure({ radius: 999 });
  resizeCallback?.();
  brim.hover(60, 20);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("dispose() でスタイル・イベント・ループが解放され，以後の操作が無害化される", () => {
  const { brim, container } = createStage({ trigger: "both" });
  brim.focus();
  assert.ok(countPendingFrames() > 0);

  brim.dispose();
  assert.equal(brim.isFocused, false);
  assert.equal(container.style.position, "");
  assert.equal(container.style.isolation, "");
  assert.equal(countPendingFrames(), 0);

  // 破棄後のイベントおよび API 呼び出しはすべて無害に無視される．
  container.dispatchEvent(new Event("focusin"));
  dispatchPointer(container, "pointermove", 50, 20);
  brim.focus();
  brim.hover(50, 20);
  brim.pulse(1, 0.5);
  brim.configure({ lineWidth: 5 });
  brim.blur();
  brim.leave();
  brim.dispose();
  assert.equal(brim.isFocused, false);
  assert.equal(countPendingFrames(), 0);
});
