import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  createSwell,
  type Swell,
  type SwellEdge,
  type SwellOptions,
  type SwellState,
} from "../src/swell/index.js";
import {
  advanceFrame,
  countPendingFrames,
  interruptLastUpdate,
  reducedMotion,
  runUntilIdle,
} from "./fakeBrowser.js";

type BezierCall = readonly [number, number, number, number, number, number];

class RecordingContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  globalAlpha = 1;
  transforms: number[][] = [];
  bezierCalls: BezierCall[] = [];
  fillAlphas: number[] = [];
  fillStyles: Array<string | CanvasGradient | CanvasPattern> = [];
  fillCount = 0;
  fillRectCount = 0;
  clearCount = 0;
  #alphaStack: number[] = [];

  save(): void {
    this.#alphaStack.push(this.globalAlpha);
  }
  restore(): void {
    this.globalAlpha = this.#alphaStack.pop() ?? 1;
  }
  setTransform(...args: number[]): void {
    this.transforms.push(args);
  }
  clearRect(): void {
    this.clearCount++;
    this.bezierCalls = [];
    this.fillAlphas = [];
    this.fillStyles = [];
  }
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(...args: BezierCall): void {
    this.bezierCalls.push(args);
  }
  closePath(): void {}
  fill(): void {
    this.fillCount++;
    this.fillAlphas.push(this.globalAlpha);
    this.fillStyles.push(this.fillStyle);
  }
  fillRect(): void {
    this.fillRectCount++;
    this.fillAlphas.push(this.globalAlpha);
    this.fillStyles.push(this.fillStyle);
  }
}

class MockScrollContainer extends EventTarget {
  clientWidth: number;
  clientHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  scrollTop = 0;
  scrollLeft = 0;
  readonly style: Record<string, string> = { position: "", isolation: "" };

  constructor(width = 320, height = 200, scrollHeight = 800, scrollWidth = 800) {
    super();
    this.clientWidth = width;
    this.clientHeight = height;
    this.scrollHeight = scrollHeight;
    this.scrollWidth = scrollWidth;
  }

  append(): void {}
}

let latestContext = new RecordingContext();
let latestResize = (): void => {};
let latestVisibility = (_entries: { isIntersecting: boolean }[]): void => {};
let latestCanvasStyle: Record<string, string> = {};
let mediaListeners: Array<(event: { matches: boolean }) => void> = [];
const openSwells: Swell[] = [];

function installGlobals(): void {
  mediaListeners = [];
  Object.assign(globalThis, {
    devicePixelRatio: 1,
    document: {
      documentElement: {
        scrollTop: 0,
        scrollLeft: 0,
        scrollHeight: 1000,
        scrollWidth: 1000,
        clientHeight: 200,
        clientWidth: 320,
      },
      createElement: () => {
        latestContext = new RecordingContext();
        latestCanvasStyle = {};
        return {
          style: latestCanvasStyle,
          setAttribute() {},
          remove() {},
          getContext: () => latestContext,
        };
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
    IntersectionObserver: class {
      constructor(callback: typeof latestVisibility) {
        latestVisibility = callback;
      }
      observe(): void {}
      disconnect(): void {}
    },
    getComputedStyle: () => ({ opacity: "1", position: "static" }),
    matchMedia: () => ({
      get matches(): boolean {
        return reducedMotion.matches;
      },
      addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
        mediaListeners.push(listener);
      },
      removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
        mediaListeners = mediaListeners.filter((entry) => entry !== listener);
      },
    }),
  });
}

function createStage(
  options: SwellOptions = {},
  size: readonly [number, number] = [320, 200],
): {
  swell: Swell;
  container: MockScrollContainer;
  context: RecordingContext;
  canvasStyle: Record<string, string>;
  notifyResize: () => void;
  notifyVisible: (isIntersecting: boolean) => void;
} {
  installGlobals();
  const container = new MockScrollContainer(size[0], size[1]);
  const swell = createSwell(container as unknown as HTMLElement, options);
  openSwells.push(swell);
  const notifyVisible = latestVisibility;
  return {
    swell,
    container,
    context: latestContext,
    canvasStyle: latestCanvasStyle,
    notifyResize: latestResize,
    notifyVisible: (isIntersecting) => notifyVisible([{ isIntersecting }]),
  };
}

beforeEach(() => {
  reducedMotion.matches = false;
});

afterEach(() => {
  while (openSwells.length > 0) {
    openSwells.pop()!.dispose();
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("4 スタイル（divider / meniscus / marble / overscroll）が描画でき，静止後はループが止まる", () => {
  for (const style of ["divider", "meniscus", "marble", "overscroll"] as const) {
    const { swell, context, canvasStyle } = createStage({
      style,
      progress: style === "overscroll" ? 0 : 0.45,
      source: null,
    });
    assert.equal(canvasStyle.borderRadius, "inherit");

    if (style === "overscroll") {
      swell.pull(64, 0.5);
      assert.ok(context.fillCount > 0);
      assert.ok(context.bezierCalls.length > 0);
      swell.release();
      runUntilIdle();
      assert.equal(swell.overscroll, 0);
    } else {
      assert.ok(context.fillCount > 0);
      assert.ok(context.bezierCalls.length > 0);
      swell.scroll(120, style === "meniscus" ? 0.75 : undefined);
      assert.ok(countPendingFrames() > 0);
      runUntilIdle();
    }
    assert.equal(countPendingFrames(), 0);
  }
});

test("marble の既定 3 層と単色複数層での段階的 globalAlpha が適用される", () => {
  const { context } = createStage({ style: "marble", fill: "#14181c", source: null });
  assert.equal(context.fillCount, 3);
  assert.equal(context.fillAlphas.length, 3);
  assert.ok(context.fillAlphas[0]! < context.fillAlphas[1]!);
  assert.ok(context.fillAlphas[1]! < context.fillAlphas[2]!);

  const multi = createStage({
    style: "divider",
    fill: ["rgba(10, 20, 30, 0.3)", "rgba(10, 20, 30, 0.7)"],
    progress: 0.5,
    source: null,
  });
  assert.equal(multi.context.fillCount, 2);
  assert.deepEqual(multi.context.fillAlphas, [1, 1]);
  assert.deepEqual(multi.context.fillStyles, [
    "rgba(10, 20, 30, 0.3)",
    "rgba(10, 20, 30, 0.7)",
  ]);
});

test("4 辺（top / bottom / left / right）と both（axis: x / y）で適切な座標変換が行われる", () => {
  const expected: Record<Exclude<SwellEdge, "both">, number[]> = {
    left: [1, 0, 0, 1, 0, 0],
    right: [-1, 0, 0, 1, 320, 0],
    top: [0, 1, 1, 0, 0, 0],
    bottom: [0, -1, 1, 0, 0, 200],
  };

  for (const edge of ["top", "bottom", "left", "right"] as const) {
    const { context } = createStage({ edge, progress: 0.3, source: null });
    assert.deepEqual(context.transforms.at(-1), expected[edge]);
    assert.ok(context.fillCount > 0);
  }

  const bothY = createStage({ style: "overscroll", edge: "both", axis: "y", source: null });
  bothY.swell.pull(50, 0.5);
  assert.deepEqual(bothY.context.transforms.at(-1), expected.top);
  bothY.swell.pull(-50, 0.5);
  assert.deepEqual(bothY.context.transforms.at(-1), expected.bottom);
  bothY.swell.release();
  runUntilIdle();
  assert.equal(bothY.swell.overscroll, 0);

  const bothX = createStage({ style: "overscroll", edge: "both", axis: "x", source: null });
  bothX.swell.pull(45, 0.5);
  assert.deepEqual(bothX.context.transforms.at(-1), expected.left);
  bothX.swell.pull(-45, 0.5);
  assert.deepEqual(bothX.context.transforms.at(-1), expected.right);
  bothX.swell.release();
  runUntilIdle();
});

test("to / set / scroll / pull / release / push / onUpdate が正しく連動し，静止後停止する", () => {
  const { swell } = createStage({ style: "meniscus", progress: 0.1, source: null });
  const states: SwellState[] = [];
  const unsubscribe = swell.onUpdate((state) => states.push(state));

  swell.to(0.8);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(swell.progress, 0.8);
  assert.ok(states.length > 5);
  assert.equal(states.at(-1)!.progress, 0.8);
  assert.equal(states.at(-1)!.velocity, 0);
  assert.equal(countPendingFrames(), 0);

  swell.set(0.25);
  assert.equal(swell.progress, 0.25);
  assert.equal(countPendingFrames(), 0);

  swell.scroll(180, 0.6);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(swell.progress, 0.6);
  assert.equal(countPendingFrames(), 0);

  swell.push(1.4, 0.3);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  swell.pull(70, 0.4);
  assert.equal(swell.overscroll, 70);
  swell.release();
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(swell.overscroll, 0);
  assert.equal(countPendingFrames(), 0);

  const countBeforeUnsubscribe = states.length;
  unsubscribe();
  swell.to(0.9);
  runUntilIdle();
  assert.equal(states.length, countBeforeUnsubscribe);
});

test("scroll / wheel イベント自動応答と overscroll の境界衝突・反対側非反転が正しく動く", () => {
  // meniscus は source の scrollTop に追従する．
  const { swell: reading, container: article } = createStage({
    style: "meniscus",
    source: "self",
  });
  article.scrollTop = 300;
  article.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  assert.equal(reading.progress, 0.5);

  // overscroll は中間スクロールでは発火せず，始端／終端 wheel と境界衝突に反応する．
  const { swell: list, container: scroller, context: listContext } = createStage({
    style: "overscroll",
    edge: "both",
    axis: "y",
    source: "self",
  });

  // スクロール中央（DOM scroll と手動 scroll）では波・傾き・progress・フレーム予約が発生しない．
  const fillsBeforeMid = listContext.fillCount;
  scroller.scrollTop = 300;
  scroller.dispatchEvent(new Event("scroll"));
  scroller.scrollTop = 200;
  scroller.dispatchEvent(new Event("scroll"));
  assert.equal(list.progress, 0);
  assert.equal(list.overscroll, 0);
  assert.equal(listContext.fillCount, fillsBeforeMid);
  assert.equal(countPendingFrames(), 0);

  list.scroll(120, 0.5);
  assert.equal(list.progress, 0);
  assert.equal(list.overscroll, 0);
  assert.equal(listContext.fillCount, fillsBeforeMid);
  assert.equal(countPendingFrames(), 0);

  // 中間から始端へ衝突するとトップ側インパルスが立ち，静止して 0 へ戻る．
  scroller.scrollTop = 0;
  scroller.dispatchEvent(new Event("scroll"));
  advanceFrame();
  assert.ok(list.overscroll > 0);
  runUntilIdle();
  assert.equal(list.overscroll, 0);
  assert.equal(countPendingFrames(), 0);

  // 始端で上向き wheel すると正方向（top）にせり出し，反対側（負）へ飛び出さず 0 へ戻る．
  const wheelUp = new Event("wheel");
  Object.defineProperty(wheelUp, "deltaY", { value: -120 });
  scroller.dispatchEvent(wheelUp);
  advanceFrame();
  assert.ok(list.overscroll > 0, `期待 > 0, 実際 ${list.overscroll}`);
  for (let frame = 0; frame < 60; frame++) {
    advanceFrame();
    assert.ok(list.overscroll >= 0, `反対側へ反転した: ${list.overscroll}`);
  }
  runUntilIdle();
  assert.equal(list.overscroll, 0);

  // 終端へ移動後に下向き wheel すると負方向（bottom）にせり出し，0 へ収束する．
  scroller.scrollTop = 600;
  scroller.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  const wheelDown = new Event("wheel");
  Object.defineProperty(wheelDown, "deltaY", { value: 120 });
  scroller.dispatchEvent(wheelDown);
  advanceFrame();
  assert.ok(list.overscroll < 0, `期待 < 0, 実際 ${list.overscroll}`);
  runUntilIdle();
  assert.equal(list.overscroll, 0);
  assert.equal(countPendingFrames(), 0);
});

test("ラバーバンド超過（pos < 0 / > maxScroll）の片辺フィルタと復帰，終端 release 時の辺維持が保たれる", () => {
  // 両端ラバーバンド超過後に通常範囲へ戻すと target = 0 により必ず 0 へ収束する．
  const { swell: both, container: bothBox } = createStage({
    style: "overscroll",
    edge: "both",
    axis: "y",
    source: "self",
  });
  bothBox.scrollTop = -32;
  bothBox.dispatchEvent(new Event("scroll"));
  assert.equal(both.overscroll, 32);
  bothBox.scrollTop = 0;
  bothBox.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  assert.equal(both.overscroll, 0);
  assert.equal(countPendingFrames(), 0);

  bothBox.scrollTop = 628;
  bothBox.dispatchEvent(new Event("scroll"));
  assert.equal(both.overscroll, -28);
  bothBox.scrollTop = 600;
  bothBox.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  assert.equal(both.overscroll, 0);
  assert.equal(countPendingFrames(), 0);

  // 片辺指定では反対側のラバーバンド超過を無視する．
  const bottomOnly = createStage({ style: "overscroll", edge: "bottom", source: "self" });
  bottomOnly.container.scrollTop = -30;
  bottomOnly.container.dispatchEvent(new Event("scroll"));
  assert.equal(bottomOnly.swell.overscroll, 0);
  assert.equal(bottomOnly.context.fillCount, 0);
  assert.equal(countPendingFrames(), 0);
  bottomOnly.container.scrollTop = 625;
  bottomOnly.container.dispatchEvent(new Event("scroll"));
  assert.equal(bottomOnly.swell.overscroll, 25);
  bottomOnly.container.scrollTop = 600;
  bottomOnly.container.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  assert.equal(bottomOnly.swell.overscroll, 0);

  const topOnly = createStage({ style: "overscroll", edge: "top", source: "self" });
  topOnly.container.scrollTop = 630;
  topOnly.container.dispatchEvent(new Event("scroll"));
  assert.equal(topOnly.swell.overscroll, 0);
  assert.equal(topOnly.context.fillCount, 0);
  assert.equal(countPendingFrames(), 0);

  // edge: "both" で負の pull 後に release() すると，overscroll が 0 に到達した後の残留波も終端辺を保つ．
  const releaseY = createStage({ style: "overscroll", edge: "both", axis: "y", source: null });
  releaseY.swell.pull(-60, 0.5);
  releaseY.context.transforms = [];
  releaseY.swell.release();
  runUntilIdle();
  assert.ok(releaseY.context.transforms.length > 0);
  for (const transform of releaseY.context.transforms) {
    assert.deepEqual(transform, [0, -1, 1, 0, 0, 200]);
  }

  const releaseX = createStage({ style: "overscroll", edge: "both", axis: "x", source: null });
  releaseX.swell.pull(-55, 0.5);
  releaseX.context.transforms = [];
  releaseX.swell.release();
  runUntilIdle();
  assert.ok(releaseX.context.transforms.length > 0);
  for (const transform of releaseX.context.transforms) {
    assert.deepEqual(transform, [-1, 0, 0, 1, 320, 0]);
  }
});

test("sway > 0 は画面内で動き続け，画面外または sway = 0 で静止停止する", () => {
  const { swell, notifyVisible } = createStage({
    style: "divider",
    sway: 0.5,
    progress: 0.5,
    source: null,
  });

  for (let frame = 0; frame < 180; frame++) {
    advanceFrame();
  }
  assert.ok(countPendingFrames() > 0);

  notifyVisible(false);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  notifyVisible(true);
  for (let frame = 0; frame < 120; frame++) {
    advanceFrame();
  }
  assert.ok(countPendingFrames() > 0);

  swell.configure({ sway: 0 });
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("prefersReducedMotion と設定変更時に波・傾き・sway が停止し静的描画のみ行う", () => {
  const { swell, context } = createStage({
    style: "meniscus",
    sway: 0.6,
    progress: 0.2,
    source: null,
  });
  advanceFrame();
  assert.ok(countPendingFrames() > 0);

  reducedMotion.matches = true;
  for (const listener of mediaListeners) {
    listener({ matches: true });
  }
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillRectCount > 0);

  swell.to(0.75);
  assert.equal(swell.progress, 0.75);
  assert.ok(context.fillRectCount > 0);
  assert.equal(countPendingFrames(), 0);

  swell.push(1, 0.5);
  assert.equal(countPendingFrames(), 0);

  // 非 reduced-motion へ戻すと sway が再開する．
  reducedMotion.matches = false;
  for (const listener of mediaListeners) {
    listener({ matches: false });
  }
  assert.ok(countPendingFrames() > 0);

  // configure({ respectReducedMotion: true }) でも即時スナップ・通知・ループ停止する．
  swell.configure({ respectReducedMotion: false });
  reducedMotion.matches = true;
  const snapped: SwellState[] = [];
  swell.onUpdate((state) => snapped.push(state));
  swell.to(0.9);
  advanceFrame();
  assert.ok(countPendingFrames() > 0);
  swell.configure({ respectReducedMotion: true });
  assert.equal(swell.progress, 0.9);
  assert.equal(countPendingFrames(), 0);
  assert.equal(snapped.at(-1)?.progress, 0.9);
});

test("非有限値に対して to/set/pull/push/configure は RangeError，scroll は安全無視する", () => {
  const { swell } = createStage({ style: "divider", progress: 0.4, source: null });

  assert.throws(() => swell.to(Number.NaN), RangeError);
  assert.throws(() => swell.set(Infinity), RangeError);
  assert.throws(() => swell.pull(Number.NaN), RangeError);
  assert.throws(() => swell.pull(10, -Infinity), RangeError);
  assert.throws(() => swell.push(Infinity), RangeError);
  assert.throws(() => swell.push(1, Number.NaN), RangeError);
  assert.throws(() => swell.configure({ sway: Number.NaN }), RangeError);
  assert.throws(() => swell.configure({ amplitude: Infinity }), RangeError);

  // scroll の非有限値は例外を投げず安全無視する．
  swell.scroll(Number.NaN);
  swell.scroll(Infinity, 0.5);
  swell.scroll(50, Number.NaN);
  assert.equal(swell.progress, 0.4);
  assert.equal(countPendingFrames(), 0);
});

test("サイズ 0 からの復帰・refresh・dispose の冪等性と破棄後無害化が保たれる", () => {
  const { swell, container, context, notifyResize } = createStage(
    { style: "divider", progress: 0.5, source: "self" },
    [0, 0],
  );
  assert.equal(context.fillCount, 0);

  container.clientWidth = 320;
  container.clientHeight = 200;
  notifyResize();
  assert.ok(context.fillCount > 0);

  swell.refresh();
  assert.equal(container.style.isolation, "isolate");
  assert.equal(container.style.position, "relative");

  swell.dispose();
  swell.dispose();
  assert.equal(container.style.isolation, "");
  assert.equal(container.style.position, "");

  // 破棄後の操作・非有限値入力・スクロールイベントは無害．
  swell.to(0.9);
  swell.to(Number.NaN);
  swell.set(0.1);
  swell.set(Infinity);
  swell.scroll(200, 0.9);
  swell.pull(60, 0.5);
  swell.pull(Number.NaN, Infinity);
  swell.release();
  swell.push(1, 0.5);
  swell.push(Infinity, Number.NaN);
  swell.configure({ sway: 1 });
  swell.refresh();
  container.scrollTop = 400;
  container.dispatchEvent(new Event("scroll"));
  const wheelEvent = new Event("wheel");
  Object.defineProperty(wheelEvent, "deltaY", { value: -100 });
  container.dispatchEvent(wheelEvent);
  assert.equal(swell.progress, 0.5);
  assert.equal(countPendingFrames(), 0);
});

test("横軸 overscroll（axis: x）と端衝突・window ソース・IntersectionObserver 不在環境に対応する", () => {
  const { swell: hScroll, container: hContainer } = createStage({
    style: "overscroll",
    edge: "both",
    axis: "x",
    source: "self",
  });
  // 横端衝突（scrollLeft が途中から 0 に達する）と wheel.deltaX に応答する．
  hContainer.scrollLeft = 200;
  hContainer.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  hContainer.scrollLeft = 0;
  hContainer.dispatchEvent(new Event("scroll"));
  advanceFrame();
  assert.ok(hScroll.overscroll > 0);
  runUntilIdle();
  assert.equal(hScroll.overscroll, 0);

  hContainer.scrollLeft = 480;
  hContainer.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  const wheelRight = new Event("wheel");
  Object.defineProperty(wheelRight, "deltaX", { value: 90 });
  hContainer.dispatchEvent(wheelRight);
  advanceFrame();
  assert.ok(hScroll.overscroll < 0);
  runUntilIdle();
  assert.equal(hScroll.overscroll, 0);

  // window ソースでも scroll イベントを購読して解放できる．
  const winStage = createStage({ style: "meniscus", source: "window" });
  Object.assign(window, { scrollY: 400 });
  window.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  assert.equal(winStage.swell.progress, 0.5);
  winStage.swell.dispose();

  // IntersectionObserver 不在でも sway > 0 が動作し，respectReducedMotion: false は reduced-motion でも動く．
  const savedIO = globalThis.IntersectionObserver;
  try {
    // @ts-expect-error 環境差異の検証として未定義状態を再現する．
    globalThis.IntersectionObserver = undefined;
    reducedMotion.matches = true;
    const noIo = createStage({
      style: "divider",
      sway: 0.4,
      layers: 2,
      respectReducedMotion: false,
      source: null,
    });
    assert.ok(countPendingFrames() > 0);
    advanceFrame();
    noIo.swell.configure({ sway: 0, fill: "#223344", tension: 0.8, meniscus: 0.3, warp: 0.5 });
    runUntilIdle();
    assert.equal(countPendingFrames(), 0);
  } finally {
    globalThis.IntersectionObserver = savedIO;
  }
});

test("Canvas 2D コンテキスト取得不可時に明示的な Error を投げる", () => {
  installGlobals();
  Object.assign(document, {
    createElement: () => ({
      style: {},
      setAttribute() {},
      remove() {},
      getContext: () => null,
    }),
  });
  const container = new MockScrollContainer();
  assert.throws(() => createSwell(container as unknown as HTMLElement), Error);
});

test("画面の外ではスクロールしても描かず，戻ると続きから描く", () => {
  const { swell, container, context, notifyVisible } = createStage({
    style: "meniscus",
    source: "self",
  });
  runUntilIdle();
  notifyVisible(false);
  runUntilIdle();
  const drawn = context.fillCount + context.fillRectCount;
  container.scrollTop = 120;
  container.dispatchEvent(new Event("scroll"));
  runUntilIdle();
  assert.equal(context.fillCount + context.fillRectCount, drawn);
  notifyVisible(true);
  assert.ok(context.fillCount + context.fillRectCount > drawn);
  assert.ok(Math.abs(swell.progress - 0.2) < 0.001, `${swell.progress}`);
});

test("自分自身がスクロールする端の膨らみは，描く間だけ見えている範囲に合わせる", () => {
  const { swell, container, canvasStyle } = createStage({ style: "overscroll" });
  container.scrollTop = 600;
  swell.pull(-40);
  assert.equal(canvasStyle["transform"], "translate(0px, 600px)");
  // 端を越えて引かれた分まで動かすと，スクロールできる長さが伸びてしまう．
  container.scrollTop = 640;
  swell.pull(-60);
  assert.equal(canvasStyle["transform"], "translate(0px, 600px)");
  swell.release();
  runUntilIdle();
  assert.equal(canvasStyle["transform"], "");
});

test("最後の通知の中で次の割合を渡しても，そこまで動く", () => {
  let swell!: Swell;
  interruptLastUpdate(
    (onUpdate) => {
      ({ swell } = createStage({ source: null }));
      swell.onUpdate(onUpdate);
      swell.to(0.8);
    },
    () => swell.to(0.2),
  );
  assert.equal(swell.progress, 0.2);
});

test("通知の中で同じ割合を渡し続けても，静止すれば止まる", () => {
  const { swell } = createStage({ source: null });
  swell.onUpdate(() => swell.to(0.6));
  swell.to(0.6);
  runUntilIdle();
  assert.equal(swell.progress, 0.6);
});

test("sway がなくても，動きを減らす設定を戻すとすぐに液面の形で描き直す", () => {
  const { context } = createStage({ style: "meniscus", progress: 0.4, source: null });
  const changeTo = (isReduced: boolean): void => {
    reducedMotion.matches = isReduced;
    for (const listener of mediaListeners) {
      listener({ matches: isReduced });
    }
  };
  changeTo(true);
  context.fillCount = 0;
  changeTo(false);
  assert.ok(context.fillCount > 0, "平らな形のまま残っています");
  assert.equal(countPendingFrames(), 0);
});

test("静止している間は，画面に出入りしてもループを起こさず，通知もしない", () => {
  const { swell, context, notifyVisible } = createStage({ progress: 0.4, source: null });
  runUntilIdle();
  let updateCount = 0;
  swell.onUpdate(() => updateCount++);
  notifyVisible(false);
  const clearCount = context.clearCount;
  notifyVisible(true);
  assert.equal(countPendingFrames(), 0);
  assert.equal(updateCount, 0);
  assert.ok(context.clearCount > clearCount, "戻ったときに描き直していません");
});
