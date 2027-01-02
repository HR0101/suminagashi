import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  createBridge,
  type Bridge,
  type BridgeOptions,
  type BridgePort,
} from "../src/bridge/index.js";
import { advanceFrame, countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";

interface RecordedFill {
  readonly fillStyle: string | CanvasGradient | CanvasPattern;
  readonly points: readonly { readonly x: number; readonly y: number }[];
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

class RecordingContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  fills: RecordedFill[] = [];
  clearCount = 0;
  hasNonFiniteCoord = false;
  #currentPoints: { x: number; y: number }[] = [];

  #recordPoint(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.hasNonFiniteCoord = true;
    }
    this.#currentPoints.push({ x, y });
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    for (const value of [a, b, c, d, e, f]) {
      if (!Number.isFinite(value)) {
        this.hasNonFiniteCoord = true;
      }
    }
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    for (const value of [x, y, w, h]) {
      if (!Number.isFinite(value)) {
        this.hasNonFiniteCoord = true;
      }
    }
    this.clearCount++;
    this.fills = [];
  }

  beginPath(): void {
    this.#currentPoints = [];
  }

  moveTo(x: number, y: number): void {
    this.#recordPoint(x, y);
  }

  lineTo(x: number, y: number): void {
    this.#recordPoint(x, y);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.#recordPoint(cpx, cpy);
    this.#recordPoint(x, y);
  }

  closePath(): void {}

  fill(): void {
    const xs = this.#currentPoints.map((point) => point.x);
    const ys = this.#currentPoints.map((point) => point.y);
    this.fills.push({
      fillStyle: this.fillStyle,
      points: [...this.#currentPoints],
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    });
  }
}

interface MockElement extends HTMLElement {
  rect: { left: number; top: number; width: number; height: number; right: number; bottom: number };
}

let latestContext = new RecordingContext();
let latestResize: (() => void) | undefined;
let observedElements = new Set<unknown>();
const openBridges: Bridge[] = [];

function installGlobals(): void {
  observedElements = new Set<unknown>();
  Object.assign(globalThis, {
    devicePixelRatio: 1,
    document: {
      createElement: () => {
        latestContext = new RecordingContext();
        return { style: {}, setAttribute() {}, remove() {}, getContext: () => latestContext };
      },
    },
    ResizeObserver: class {
      constructor(callback: () => void) {
        latestResize = callback;
      }
      observe(target: unknown): void {
        observedElements.add(target);
      }
      unobserve(target: unknown): void {
        observedElements.delete(target);
      }
      disconnect(): void {
        observedElements.clear();
      }
    },
    getComputedStyle: () => ({ opacity: "1", position: "static" }),
  });
}

function mockElement(left: number, top: number, width: number, height: number): MockElement {
  const element = {
    clientWidth: width,
    clientHeight: height,
    clientLeft: 0,
    clientTop: 0,
    scrollLeft: 0,
    scrollTop: 0,
    style: { position: "", isolation: "" },
    rect: { left, top, width, height, right: left + width, bottom: top + height },
    append() {},
    getBoundingClientRect() {
      return element.rect;
    },
  };
  return element as unknown as MockElement;
}

function createStage(
  options: BridgeOptions = {},
  size: readonly [number, number] = [500, 300],
): {
  bridge: Bridge;
  container: MockElement;
  context: RecordingContext;
} {
  installGlobals();
  const container = mockElement(0, 0, size[0]!, size[1]!);
  const bridge = createBridge(container, options);
  openBridges.push(bridge);
  return { bridge, container, context: latestContext };
}

function measureBandHalfSpanY(fill: RecordedFill, targetX: number, tolerance: number): number {
  const near = fill.points.filter((point) => Math.abs(point.x - targetX) <= tolerance);
  if (near.length === 0) {
    return 0;
  }
  const ys = near.map((point) => point.y);
  return (Math.max(...ys) - Math.min(...ys)) * 0.5;
}

afterEach(() => {
  while (openBridges.length > 0) {
    openBridges.pop()!.dispose();
  }
  reducedMotion.matches = false;
  Object.assign(globalThis, { matchMedia: () => reducedMotion });
  runUntilIdle();
});

test("setSteps / toStep のカスケード遷移と静止後のループ完全停止", () => {
  const s0 = mockElement(20, 40, 40, 40);
  const s1 = mockElement(160, 40, 40, 40);
  const s2 = mockElement(300, 40, 40, 40);
  const s3 = mockElement(440, 40, 40, 40);
  const { bridge, context } = createStage({
    steps: [s0, s1, s2],
    step: 0,
    trackFill: "#d0d7de",
    fill: "#112233",
  });

  assert.equal(bridge.step, 0);
  assert.equal(bridge.edgeCount, 2);
  assert.equal(countPendingFrames(), 0);
  assert.deepEqual(
    context.fills.map((item) => item.fillStyle),
    ["#d0d7de", "#d0d7de"],
  );

  bridge.toStep(2);
  assert.equal(bridge.step, 2);
  assert.ok(countPendingFrames() > 0);

  let sawFirstOnlyCascade = false;
  let sawBothFilled = false;
  for (let frame = 0; frame < 600 && countPendingFrames() > 0; frame++) {
    advanceFrame();
    const activeFills = context.fills.filter((item) => item.fillStyle === "#112233");
    if (activeFills.length === 1 && activeFills[0]!.maxX <= 165) {
      sawFirstOnlyCascade = true;
    }
    if (activeFills.length === 2) {
      sawBothFilled = true;
    }
  }
  assert.ok(sawFirstOnlyCascade, "ステップ 0->2 遷移の前半は 1 本目だけが先に満ちる");
  assert.ok(sawBothFilled, "ステップ 0->2 遷移の後半で 2 本目も満ちる");
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.hasNonFiniteCoord, false);

  bridge.toStep(1, { immediate: true });
  assert.equal(bridge.step, 1);
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.fills.filter((item) => item.fillStyle === "#112233").length, 1);

  bridge.setSteps([s0, s1, s2, s3]);
  assert.equal(bridge.edgeCount, 3);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  bridge.toStep(3);
  runUntilIdle();
  bridge.setSteps([s0, s1], { immediate: true });
  assert.equal(bridge.step, 1);
  assert.equal(bridge.edgeCount, 1);
  assert.equal(countPendingFrames(), 0);

  // 未充填のステップ辺をアニメーション付きで取り除いても充填色が一瞬点滅しない．
  bridge.setSteps([s0, s1, s2], { immediate: true });
  bridge.toStep(0, { immediate: true });
  bridge.setSteps([s0, s1]);
  advanceFrame();
  assert.equal(context.fills.filter((item) => item.fillStyle === "#112233").length, 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("connect / disconnect / setEdges / setProgress が状態を引き継ぎ静止する", () => {
  const nodeA = mockElement(20, 40, 60, 40);
  const nodeB = mockElement(220, 40, 60, 40);
  const nodeC = mockElement(220, 180, 60, 40);
  const { bridge, context } = createStage({ fill: "#223344", trackFill: "#ccddee" });

  const edgeId = bridge.connect(nodeA, nodeB, { progress: 0.4 });
  assert.ok(edgeId.length > 0);
  assert.equal(bridge.edgeCount, 1);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  const trackAtHalf = context.fills.find((item) => item.fillStyle === "#ccddee")!;
  const liquidAtHalf = context.fills.find((item) => item.fillStyle === "#223344")!;
  assert.ok(trackAtHalf.maxX > liquidAtHalf.maxX + 40, "progress=0.4 時は下層軌道より手前で止まる");

  assert.equal(bridge.setProgress(edgeId, 1), true);
  assert.equal(bridge.setProgress("missing", 0.5), false);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  // 同一 id の再 connect は重複せず更新される．
  bridge.connect(nodeA, nodeB, { id: edgeId, progress: 0.8, immediate: true });
  assert.equal(bridge.edgeCount, 1);

  // 要素ペア指定と id 指定での切断（縮み退避後に完全停止）．
  assert.equal(bridge.disconnect(edgeId), true);
  assert.equal(bridge.disconnect(edgeId), false);
  assert.equal(bridge.edgeCount, 0);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.fills.length, 0);

  bridge.connect(nodeA, nodeC, { immediate: true });
  assert.equal(bridge.edgeCount, 1);
  assert.equal(bridge.disconnect(nodeA, nodeC), true);
  assert.equal(bridge.disconnect(nodeA, nodeC), false);
  assert.equal(bridge.edgeCount, 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  bridge.setEdges([
    { id: "e1", from: nodeA, to: nodeB, progress: 0.3 },
    { id: "e2", from: nodeB, to: nodeC, progress: 1 },
  ]);
  assert.equal(bridge.edgeCount, 2);
  runUntilIdle();

  bridge.setEdges([{ id: "e1", from: nodeA, to: nodeB, progress: 1 }]);
  assert.equal(bridge.edgeCount, 1);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.fills.filter((item) => item.fillStyle === "#223344").length, 1);
});

test("pulse は正方向・逆方向へ膨らみを伝播させ，完了後に停止する", () => {
  const nodeA = mockElement(20, 100, 40, 40);
  const nodeB = mockElement(340, 100, 40, 40);
  const { bridge, context } = createStage({ fill: "#14181c", meniscus: 0, lineWidth: 6 });
  const id = bridge.connect(nodeA, nodeB, { immediate: true });

  bridge.pulse(id, { reverse: false, strength: 1.6, response: 0.4 });
  assert.ok(countPendingFrames() > 0);
  let earlyStartWidth = 0;
  let earlyEndWidth = 0;
  let lateEndWidth = 0;
  for (let frame = 1; frame <= 24 && countPendingFrames() > 0; frame++) {
    advanceFrame();
    const fill = context.fills[0]!;
    if (frame === 4) {
      earlyStartWidth = measureBandHalfSpanY(fill, 120, 22);
      earlyEndWidth = measureBandHalfSpanY(fill, 280, 22);
    }
    if (frame === 16) {
      lateEndWidth = measureBandHalfSpanY(fill, 280, 22);
    }
  }
  assert.ok(earlyStartWidth > earlyEndWidth, "正方向パルスは序盤で始点側が膨らむ");
  assert.ok(lateEndWidth > earlyEndWidth, "正方向パルスは後半で終点側へ移動する");
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  bridge.pulse(nodeA, nodeB, { reverse: true, strength: 1.6, response: 0.4 });
  let revEarlyStartWidth = 0;
  let revEarlyEndWidth = 0;
  let revLateStartWidth = 0;
  for (let frame = 1; frame <= 24 && countPendingFrames() > 0; frame++) {
    advanceFrame();
    const fill = context.fills[0]!;
    if (frame === 4) {
      revEarlyStartWidth = measureBandHalfSpanY(fill, 120, 22);
      revEarlyEndWidth = measureBandHalfSpanY(fill, 280, 22);
    }
    if (frame === 16) {
      revLateStartWidth = measureBandHalfSpanY(fill, 120, 22);
    }
  }
  assert.ok(revEarlyEndWidth > revEarlyStartWidth, "逆方向パルスは序盤で終点側が膨らむ");
  assert.ok(revLateStartWidth > revEarlyStartWidth, "逆方向パルスは後半で始点側へ戻る");

  for (let i = 0; i < 12; i++) {
    bridge.pulse();
  }
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("preview と clearPreview で仮ワイヤを伸ばし縮めて消去できる", () => {
  const nodeA = mockElement(20, 80, 60, 40);
  const { bridge, context } = createStage({ fill: "#334455" });

  bridge.preview(nodeA, 220, 140);
  assert.equal(context.fills.length, 1);
  assert.ok(context.fills[0]!.maxX >= 218);
  assert.equal(countPendingFrames(), 0);

  bridge.preview(nodeA, 320, 200);
  assert.ok(context.fills[0]!.maxX >= 318);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  bridge.clearPreview();
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.fills.length, 0);

  bridge.preview(nodeA, 200, 100);
  assert.equal(context.fills.length, 1);
  bridge.clearPreview({ immediate: true });
  assert.equal(context.fills.length, 0);
  assert.equal(countPendingFrames(), 0);
});

test("trackFill の二層描画と configure による動的設定更新", () => {
  const nodeA = mockElement(40, 80, 60, 40);
  const nodeB = mockElement(280, 80, 60, 40);
  const { bridge, context } = createStage({
    fill: "#111111",
    trackFill: "#eeeeee",
    edges: [{ from: nodeA, to: nodeB, progress: 0.5 }],
  });

  assert.deepEqual(
    context.fills.map((item) => item.fillStyle),
    ["#eeeeee", "#111111"],
  );
  assert.ok(context.fills[0]!.maxX > context.fills[1]!.maxX + 60);

  bridge.configure({ trackFill: undefined, fill: "#ff4400", sag: 0.8, lineWidth: 9 });
  assert.deepEqual(
    context.fills.map((item) => item.fillStyle),
    ["#ff4400"],
  );
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fills[0]!.maxY > 130, "sag により下方へたわむ");

  // meniscus: 0・細い線幅でも configure({ sag / curvature / port }) が確実に反映され静止する．
  const sagStage = createStage({
    fill: "#222222",
    meniscus: 0,
    lineWidth: 4,
    edges: [{ from: nodeA, to: nodeB, progress: 1 }],
  });
  const baseMaxY = sagStage.context.fills[0]!.maxY;
  assert.ok(baseMaxY <= 105);
  sagStage.bridge.configure({ sag: 0.8 });
  assert.ok(countPendingFrames() > 0, "sag 変更で追従アニメーションが起動する");
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(sagStage.context.fills[0]!.maxY > 125, "runUntilIdle 後に明確な下方たわみが描画される");

  sagStage.bridge.configure({ port: "top", curvature: 0.9, sag: 0 });
  assert.ok(countPendingFrames() > 0, "port/curvature 変更でも再追従する");
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(sagStage.context.fills[0]!.minY < 80, "port: top 変更で上辺側へ曲線が立ち上がる");

  reducedMotion.matches = true;
  sagStage.bridge.configure({ port: "auto", sag: 0.8 });
  assert.equal(countPendingFrames(), 0);
  assert.ok(sagStage.context.fills[0]!.maxY > 125, "reduced-motion 中は即時スナップで sag が反映される");
});

test("全ポート方向とゼロ距離保護および ResizeObserver 追従", () => {
  const horizontalA = mockElement(40, 100, 80, 40);
  const horizontalB = mockElement(240, 100, 80, 40);
  const verticalB = mockElement(40, 220, 80, 40);
  const { bridge, context } = createStage({ fill: "#000000", meniscus: 0 });

  const hId = bridge.connect(horizontalA, horizontalB, { fromPort: "auto", toPort: "auto", immediate: true });
  const hFill = context.fills[0]!;
  assert.ok(hFill.minX >= 117 && hFill.minX <= 122, "横並び auto は右辺から出発し 1.5px 潜り込む");
  assert.ok(hFill.maxX >= 238 && hFill.maxX <= 243, "横並び auto は左辺へ接続し 1.5px 潜り込む");
  bridge.disconnect(hId, { immediate: true });

  const vId = bridge.connect(horizontalA, verticalB, { fromPort: "auto", toPort: "auto", immediate: true });
  const vFill = context.fills[0]!;
  assert.ok(vFill.minY >= 137 && vFill.minY <= 142, "縦並び auto は下辺から出発する");
  assert.ok(vFill.maxY >= 218 && vFill.maxY <= 223, "縦並び auto は上辺へ接続する");
  bridge.disconnect(vId, { immediate: true });

  const ports: BridgePort[] = ["top", "bottom", "left", "right", "center"];
  for (const port of ports) {
    const id = bridge.connect(horizontalA, horizontalB, {
      fromPort: port,
      toPort: port,
      immediate: true,
    });
    assert.equal(context.hasNonFiniteCoord, false);
    assert.ok(context.fills.length > 0);
    bridge.disconnect(id, { immediate: true });
  }

  // 同一座標・ゼロサイズ要素（距離 < 1px）でもゼロ除算や NaN を起こさない．
  const zeroA = mockElement(100, 100, 0, 0);
  const zeroB = mockElement(100, 100, 0, 0);
  const zeroId = bridge.connect(zeroA, zeroB, { fromPort: "center", toPort: "center", immediate: true });
  assert.equal(context.hasNonFiniteCoord, false);
  assert.equal(context.fills.length, 0);
  bridge.disconnect(zeroId, { immediate: true });

  // 要素移動後の ResizeObserver 発火でしなりながら追従し静止する．
  bridge.connect(horizontalA, horizontalB, { immediate: true });
  horizontalB.rect = { left: 320, top: 140, width: 80, height: 40, right: 400, bottom: 180 };
  latestResize?.();
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.hasNonFiniteCoord, false);
});

test("prefersReducedMotion と onReducedMotionChange 動的切替に対応する", () => {
  const s0 = mockElement(20, 40, 40, 40);
  const s1 = mockElement(180, 40, 40, 40);
  const s2 = mockElement(340, 40, 40, 40);

  reducedMotion.matches = true;
  const { bridge, context } = createStage({ steps: [s0, s1, s2] });
  bridge.toStep(2);
  assert.equal(countPendingFrames(), 0);
  assert.equal(context.fills.length, 2);

  const id = bridge.connect(s0, s2);
  assert.equal(countPendingFrames(), 0);
  bridge.pulse(id);
  assert.equal(countPendingFrames(), 0);
  bridge.setProgress(id, 0.5);
  assert.equal(countPendingFrames(), 0);
  bridge.preview(s0, 260, 120);
  bridge.clearPreview();
  assert.equal(countPendingFrames(), 0);
  bridge.disconnect(id);
  assert.equal(countPendingFrames(), 0);
  bridge.dispose();

  // 実行中の reduced-motion 有効化で即座に静止する．
  const mediaTarget = new EventTarget();
  const dynamicQuery = Object.assign(mediaTarget, { matches: false });
  Object.assign(globalThis, { matchMedia: () => dynamicQuery });
  reducedMotion.matches = false;

  const stage2 = createStage({ steps: [s0, s1, s2] });
  stage2.bridge.toStep(2);
  assert.ok(countPendingFrames() > 0);
  dynamicQuery.matches = true;
  mediaTarget.dispatchEvent(new Event("change"));
  assert.equal(countPendingFrames(), 0);
});

test("RangeError と非有限値の安全な耐性", () => {
  const nodeA = mockElement(20, 40, 40, 40);
  const nodeB = mockElement(200, 40, 40, 40);
  installGlobals();
  const container = mockElement(0, 0, 400, 200);

  assert.throws(() => createBridge(container, { step: Number.NaN }), RangeError);
  assert.throws(
    () => createBridge(container, { edges: [{ from: nodeA, to: nodeB, progress: Infinity }] }),
    RangeError,
  );

  const { bridge, context } = createStage({ steps: [nodeA, nodeB] });
  const id = bridge.connect(nodeA, nodeB, { immediate: true });

  assert.throws(() => bridge.toStep(Number.NaN), RangeError);
  assert.throws(() => bridge.toStep(-Infinity), RangeError);
  assert.throws(() => bridge.setProgress(id, Number.NaN), RangeError);
  assert.throws(() => bridge.connect(nodeA, nodeB, { progress: Infinity }), RangeError);
  assert.throws(() => bridge.setEdges([{ from: nodeA, to: nodeB, progress: Number.NaN }]), RangeError);

  // preview の非有限座標は安全無視する．
  const fillsBefore = context.fills.length;
  bridge.preview(nodeA, Number.NaN, 100);
  bridge.preview(nodeA, 100, Infinity);
  assert.equal(context.fills.length, fillsBefore);
  assert.equal(context.hasNonFiniteCoord, false);

  bridge.configure({
    lineWidth: Number.NaN,
    meniscus: Number.NaN,
    curvature: Infinity,
    sag: -Infinity,
    viscosity: Number.NaN,
    response: -1,
    dampingRatio: 0,
  });
  bridge.pulse(id, { strength: Number.NaN, response: -2 });
  runUntilIdle();
  assert.equal(context.hasNonFiniteCoord, false);
  assert.equal(countPendingFrames(), 0);
});

test("clear と dispose の冪等解放・原状復帰・破棄後無害化", () => {
  const nodeA = mockElement(20, 40, 40, 40);
  const nodeB = mockElement(200, 40, 40, 40);
  const { bridge, container } = createStage({ steps: [nodeA, nodeB] });

  assert.equal(container.style.isolation, "isolate");
  assert.ok(observedElements.has(container));
  assert.ok(observedElements.has(nodeA));

  bridge.connect(nodeA, nodeB);
  bridge.clear();
  assert.equal(bridge.edgeCount, 0);
  assert.equal(bridge.step, 0);
  assert.equal(countPendingFrames(), 0);

  bridge.connect(nodeA, nodeB);
  assert.ok(countPendingFrames() > 0);
  bridge.dispose();
  bridge.dispose();

  assert.equal(container.style.isolation, "");
  assert.equal(container.style.position, "");
  assert.equal(observedElements.size, 0);
  assert.equal(countPendingFrames(), 0);

  // 破棄後の操作は非有限入力を含めてすべて無害な no-op になる．
  assert.equal(bridge.connect(nodeA, nodeB), "");
  assert.equal(bridge.connect(nodeA, nodeB, { progress: Number.NaN }), "");
  assert.equal(bridge.disconnect("any"), false);
  assert.equal(bridge.setProgress("any", 0.5), false);
  assert.equal(bridge.setProgress("any", Number.NaN), false);
  bridge.setSteps([nodeA, nodeB]);
  bridge.toStep(1);
  bridge.toStep(Number.NaN);
  bridge.setEdges([{ from: nodeA, to: nodeB }]);
  bridge.pulse();
  bridge.preview(nodeA, 100, 100);
  bridge.clearPreview();
  bridge.configure({ fill: "#000000" });
  bridge.refresh();
  bridge.clear();
  assert.equal(bridge.edgeCount, 0);
  assert.equal(countPendingFrames(), 0);
});

test("setSteps で先頭に加えたり途中を抜いたりしても，名前は今の順番に合う", () => {
  const [x, a, b, c] = [20, 120, 220, 320].map((left) => mockElement(left, 40, 40, 40)) as [
    MockElement,
    MockElement,
    MockElement,
    MockElement,
  ];
  const { bridge } = createStage({ steps: [a, b, c] });
  bridge.toStep(2);
  runUntilIdle();
  const canPulse = (id: string): boolean => {
    bridge.pulse(id);
    const isFound = countPendingFrames() > 0;
    runUntilIdle();
    return isFound;
  };
  for (const [steps, count] of [
    [[x, a, b, c], 3],
    [[a, c], 1],
    [[a, b, c], 2],
  ] as const) {
    bridge.setSteps(steps);
    runUntilIdle();
    const found = [0, 1, 2].filter((index) => canPulse(`step-${index}`));
    assert.deepEqual(found, [0, 1, 2].slice(0, count));
  }
});
