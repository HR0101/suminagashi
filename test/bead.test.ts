import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isLoopRunning } from "../src/core/index.js";
import {
  createBead,
  type Bead,
  type BeadAxis,
  type BeadOptions,
} from "../src/bead/index.js";
import {
  advanceFrame,
  countPendingFrames,
  interruptLastUpdate,
  reducedMotion,
  runUntilIdle,
} from "./fakeBrowser.js";

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  transforms: number[][] = [];
  fillCount = 0;
  fillRectCount = 0;
  arcCount = 0;
  bezierCount = 0;
  clearCount = 0;
  coordsFinite = true;
  arcs: { start: number; end: number }[] = [];

  #checkFinite(...values: number[]): void {
    if (!values.every(Number.isFinite)) {
      this.coordsFinite = false;
    }
  }

  setTransform(...args: number[]): void {
    this.#checkFinite(...args);
    this.transforms.push(args);
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    this.#checkFinite(x, y, w, h);
    this.clearCount++;
  }
  beginPath(): void {}
  moveTo(x: number, y: number): void {
    this.#checkFinite(x, y);
  }
  lineTo(x: number, y: number): void {
    this.#checkFinite(x, y);
  }
  arc(x: number, y: number, r: number, start: number, end: number): void {
    this.#checkFinite(x, y, r, start, end);
    this.arcs.push({ start, end });
    this.arcCount++;
  }
  bezierCurveTo(
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    x: number,
    y: number,
  ): void {
    this.#checkFinite(c1x, c1y, c2x, c2y, x, y);
    this.bezierCount++;
  }
  closePath(): void {}
  fill(): void {
    this.fillCount++;
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.#checkFinite(x, y, w, h);
    this.fillRectCount++;
  }
}

let latestContext = new MockContext();
let latestResize: (() => void) | undefined;
let canvasRemoved = false;
let observerDisconnected = false;
const openBeads: Bead[] = [];
const originalMatchMedia = globalThis.matchMedia;

function installGlobals(): void {
  canvasRemoved = false;
  observerDisconnected = false;
  Object.assign(globalThis, {
    devicePixelRatio: 2,
    document: {
      createElement: () => {
        latestContext = new MockContext();
        return {
          style: {},
          setAttribute() {},
          remove() {
            canvasRemoved = true;
          },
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
      disconnect(): void {
        observerDisconnected = true;
      }
    },
    getComputedStyle: () => ({ opacity: "1", position: "static" }),
  });
}

function createStage(
  options: BeadOptions = {},
  width = 64,
  height = 28,
): {
  bead: Bead;
  container: { clientWidth: number; clientHeight: number; style: Record<string, string> };
  context: MockContext;
} {
  installGlobals();
  const container = {
    clientWidth: width,
    clientHeight: height,
    style: { position: "", isolation: "" },
    append() {},
  };
  const bead = createBead(container as unknown as HTMLElement, options);
  openBeads.push(bead);
  return { bead, container, context: latestContext };
}

afterEach(() => {
  while (openBeads.length > 0) {
    openBeads.pop()!.dispose();
  }
  reducedMotion.matches = false;
  globalThis.matchMedia = originalMatchMedia;
  runUntilIdle();
});

test("toggle スタイルで 0↔1 切替・メタボール接続・静止後のループ完全停止が動作する", () => {
  const { bead, context } = createStage({
    style: "toggle",
    fill: "#112233",
    trackFill: "#e4e9ec",
    viscosity: 0.75,
    padding: 3,
  });
  assert.equal(bead.value, 0);
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillRectCount > 0, "trackFill が描画される");
  assert.ok(context.fillCount > 0, "初期水玉が描画される");

  const updates: number[] = [];
  const unsubscribe = bead.onUpdate((value) => updates.push(value));

  const arcsBefore = context.arcCount;
  bead.toggle();
  assert.ok(countPendingFrames() > 0);
  advanceFrame();
  advanceFrame();
  advanceFrame();
  assert.ok(context.arcCount > arcsBefore, "移動中は2円の解析メタボール接続が描かれる");

  const frames = runUntilIdle();
  assert.ok(frames > 5 && frames < 180, `想定内のフレーム数で静止する（${frames}）`);
  assert.equal(bead.value, 1);
  assert.equal(updates.at(-1), 1);
  assert.equal(countPendingFrames(), 0);
  assert.equal(isLoopRunning(), false);
  assert.equal(context.coordsFinite, true);

  // 動作途中の toggle() で滑らかに反転できる．
  bead.toggle();
  advanceFrame();
  advanceFrame();
  assert.ok(bead.value < 1 && bead.value > 0);
  bead.toggle();
  runUntilIdle();
  assert.equal(bead.value, 1);

  unsubscribe();
  const countBefore = updates.length;
  bead.to(0);
  runUntilIdle();
  assert.equal(bead.value, 0);
  assert.equal(updates.length, countBefore, "購読解除後は呼ばれない");
  assert.equal(countPendingFrames(), 0);
});

test("track スタイルは細い高さ（6px）でもメニスカスおよびつまみ液滴で動作し静止する", () => {
  const { bead, context } = createStage(
    {
      style: "track",
      fill: "#0f172a",
      trackFill: "#e2e8f0",
      value: 0.25,
    },
    200,
    6,
  );
  assert.equal(bead.value, 0.25);
  assert.ok(context.bezierCount > 0, "メニスカスのベジェ曲線が描かれる");
  assert.equal(context.coordsFinite, true);

  bead.to(0.8);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(bead.value, 0.8);
  assert.equal(countPendingFrames(), 0);

  // 0 と 1 の端点でも有限座標で破綻しない．
  bead.set(0);
  assert.equal(bead.value, 0);
  bead.set(1);
  assert.equal(bead.value, 1);
  assert.equal(context.coordsFinite, true);
});

test("track + showKnob + padding > 0 で移動と負方向 nudge を行っても接続弧が自己交差しない", () => {
  const { bead, context } = createStage(
    {
      style: "track",
      showKnob: true,
      padding: 4,
      viscosity: 0.75,
      value: 0.2,
    },
    200,
    24,
  );
  context.arcs.length = 0;
  const fillsBefore = context.fillCount;
  bead.to(0.8);
  bead.nudge(-1.5);
  for (let frame = 0; frame < 8; frame++) {
    advanceFrame();
  }
  assert.ok(context.fillCount > fillsBefore);
  const joinArcs = context.arcs.filter(
    ({ start, end }) => start === -Math.PI / 2 || end === Math.PI / 2,
  );
  assert.ok(joinArcs.length > 0, "棒とつまみを結ぶメタボール接続弧が描画される");
  for (const { start, end } of joinArcs) {
    assert.ok(end >= start && end - start <= Math.PI / 2 + 1e-9, `不正な接続弧: ${start}..${end}`);
  }
  runUntilIdle();
  assert.equal(bead.value, 0.8);
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.coordsFinite, true);
});

test("非表示（0x0）からリサイズで表示復帰・viscosity: 0・DPR変化に安全に対応できる", () => {
  const { bead, container, context } = createStage({ style: "toggle", viscosity: 0 }, 0, 0);
  bead.to(1);
  advanceFrame();
  assert.equal(context.fillCount, 0);

  container.clientWidth = 64;
  container.clientHeight = 28;
  latestResize?.();
  runUntilIdle();
  assert.equal(bead.value, 1);
  assert.ok(context.fillCount > 0);
  assert.equal(context.coordsFinite, true);

  // 描画中に devicePixelRatio が変わっても再フィットして破綻しない．
  Object.assign(globalThis, { devicePixelRatio: 1 });
  bead.nudge(0.8);
  runUntilIdle();
  assert.equal(context.transforms.at(-1)?.[0], 1);
  assert.equal(countPendingFrames(), 0);
});

test("axis: x / y の座標正規化と configure による動的軸切替が行われる", () => {
  const axes: BeadAxis[] = ["x", "y"];
  for (const axis of axes) {
    const { context } = createStage({ axis, value: 0.5 }, 24, 120);
    const transform = context.transforms.at(-1)!;
    if (axis === "x") {
      assert.deepEqual(transform, [2, 0, 0, 2, 0, 0]);
    } else {
      assert.deepEqual(transform, [0, 2, 2, 0, 0, 0]);
    }
  }

  const { bead, context } = createStage({ axis: "x", value: 0.5 }, 24, 120);
  bead.configure({ axis: "y", trackFill: undefined, padding: 2 });
  assert.deepEqual(context.transforms.at(-1), [0, 2, 2, 0, 0, 0]);
});

test("nudge で表面張力振動が起き，値自体は変えずに静止する", () => {
  const { bead, context } = createStage({ style: "toggle", value: 1 });
  const beziersBefore = context.bezierCount;
  bead.nudge(1.2);
  assert.ok(countPendingFrames() > 0);
  advanceFrame();
  assert.ok(context.bezierCount > beziersBefore);
  assert.equal(bead.value, 1);
  runUntilIdle();
  assert.equal(bead.value, 1);
  assert.equal(countPendingFrames(), 0);

  // track スタイルでの nudge もメニスカスが揺れて静止する．
  bead.configure({ style: "track" });
  bead.set(0.5);
  bead.nudge(-1);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(bead.value, 0.5);
  assert.equal(countPendingFrames(), 0);
});

test("prefersReducedMotion と onReducedMotionChange および respectReducedMotion に従う", () => {
  const listeners = new Set<() => void>();
  installGlobals();
  globalThis.matchMedia = () =>
    ({
      get matches() {
        return reducedMotion.matches;
      },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }) as unknown as MediaQueryList;

  const container = {
    clientWidth: 64,
    clientHeight: 28,
    style: { position: "", isolation: "" },
    append() {},
  };
  const bead = createBead(container as unknown as HTMLElement, { style: "toggle" });
  openBeads.push(bead);

  // 有効時は即座に目標へ反映され，ループを起動しない．
  reducedMotion.matches = true;
  bead.to(1);
  assert.equal(bead.value, 1);
  assert.equal(countPendingFrames(), 0);
  bead.nudge(1);
  assert.equal(countPendingFrames(), 0);

  // respectReducedMotion: false ならアニメが動く．
  bead.configure({ respectReducedMotion: false });
  bead.to(0);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(bead.value, 0);

  // 動作中に OS 設定が有効へ切り替わったら即座に目標へ収束して停止する．
  reducedMotion.matches = false;
  bead.configure({ respectReducedMotion: true });
  bead.to(1);
  advanceFrame();
  assert.ok(bead.value > 0 && bead.value < 1);
  reducedMotion.matches = true;
  for (const listener of listeners) {
    listener();
  }
  assert.equal(bead.value, 1);
  assert.equal(countPendingFrames(), 0);

  // OS 設定が有効な状態で respectReducedMotion: true へ切り替えたときも onUpdate へ最終値を通知する．
  const notified: number[] = [];
  bead.onUpdate((value) => notified.push(value));
  bead.configure({ respectReducedMotion: false });
  bead.to(0);
  advanceFrame();
  assert.ok(bead.value > 0 && bead.value < 1);
  bead.configure({ respectReducedMotion: true });
  assert.equal(bead.value, 0);
  assert.equal(notified.at(-1), 0);
  assert.equal(countPendingFrames(), 0);
});

test("幅の広いトグルではくびれから分離・再合流まで破綻せずに収まる", () => {
  const { bead, context } = createStage({ style: "toggle", viscosity: 0.85 }, 300, 24);
  bead.to(1);
  runUntilIdle();
  assert.equal(bead.value, 1);
  assert.equal(context.coordsFinite, true);
  assert.equal(countPendingFrames(), 0);
});

test("非有限値拒否・範囲丸め・安全フォールバック・Canvas 非対応時のエラー", () => {
  const { bead } = createStage({ value: 0.5 });
  assert.throws(() => createStage({ value: Number.NaN }), RangeError);
  assert.throws(() => bead.to(Number.NaN), RangeError);
  assert.throws(() => bead.to(Infinity), RangeError);
  assert.throws(() => bead.set(-Infinity), RangeError);
  assert.throws(() => bead.nudge(Number.NaN), RangeError);
  assert.throws(() => bead.configure({ viscosity: Number.NaN }), RangeError);
  assert.throws(() => bead.configure({ padding: Infinity }), RangeError);

  // 範囲外の有限値は 0〜1 に安全に丸める．
  bead.set(2.5);
  assert.equal(bead.value, 1);
  bead.set(-0.4);
  assert.equal(bead.value, 0);

  // response / dampingRatio の異常値は安全フォールバックし，動作が壊れない．
  bead.configure({ response: -1, dampingRatio: Number.NaN });
  bead.to(1);
  runUntilIdle();
  assert.equal(bead.value, 1);

  // Canvas 2D コンテキスト取得失敗時は明確なエラーを送出する．
  Object.assign(globalThis, {
    document: {
      createElement: () => ({
        style: {},
        setAttribute() {},
        remove() {},
        getContext: () => null,
      }),
    },
  });
  const badContainer = {
    clientWidth: 64,
    clientHeight: 28,
    style: { position: "", isolation: "" },
    append() {},
  };
  assert.throws(() => createBead(badContainer as unknown as HTMLElement), Error);
});

test("dispose でスタイルと監視が原状回復し，破棄後の操作は無害化される", () => {
  const { bead, container } = createStage({ style: "toggle" });
  assert.equal(container.style.position, "relative");
  assert.equal(container.style.isolation, "isolate");

  bead.to(1);
  advanceFrame();
  const valueAtDispose = bead.value;
  bead.dispose();

  assert.equal(canvasRemoved, true);
  assert.equal(observerDisconnected, true);
  assert.equal(container.style.position, "");
  assert.equal(container.style.isolation, "");
  assert.equal(countPendingFrames(), 0);

  // 破棄後のあらゆる操作・非有限入力・リサイズ・再破棄は無害で例外もループも起こさない．
  bead.dispose();
  assert.doesNotThrow(() => {
    bead.to(Number.NaN);
    bead.set(Infinity);
    bead.nudge(-Infinity);
    bead.configure({ viscosity: Number.NaN, padding: Infinity });
  });
  bead.to(0);
  bead.set(0.2);
  bead.toggle();
  bead.nudge(1);
  bead.configure({ fill: "#000" });
  latestResize?.();
  const unsubscribe = bead.onUpdate(() => {
    assert.fail("破棄後にリスナーが呼ばれてはいけない");
  });
  unsubscribe();
  assert.equal(bead.value, valueAtDispose);
  assert.equal(countPendingFrames(), 0);
});

test("最後の通知の中で反対の値を渡しても，そこまで動く", () => {
  let bead!: Bead;
  interruptLastUpdate(
    (onUpdate) => {
      ({ bead } = createStage());
      bead.onUpdate(onUpdate);
      bead.to(1);
    },
    () => bead.to(0),
  );
  assert.equal(bead.value, 0);
  assert.equal(isLoopRunning(), false);
});
