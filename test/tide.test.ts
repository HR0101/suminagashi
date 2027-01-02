import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  advanceFrame,
  changeReducedMotion,
  countPendingFrames,
  interruptLastUpdate,
  reducedMotion,
  runUntilIdle,
} from "./fakeBrowser.js";
import { createTide, type Tide, type TideOptions } from "../src/tide/index.js";

const WIDTH = 700;
const HEIGHT = 300;

type Point = readonly [x: number, y: number];
/** ベジェ曲線1本．両端と2つの制御点を並べたもの． */
type Curve = readonly [Point, Point, Point, Point];

/** 描画の命令を記録し，境界線の形をあとから調べられるCanvas． */
class RecordingContext {
  fillStyle = "";
  globalCompositeOperation = "source-over";
  /** 直前の1回の描画で塗った領域．奥の境界線から順に並ぶ． */
  regions: { color: string; curves: Curve[] }[] = [];
  /** 数値でない座標が渡されたかどうか． */
  hasInvalidPoint = false;
  #curves: Curve[] = [];
  #last: Point = [0, 0];

  setTransform(): void {}
  fillRect(): void {}
  clearRect(): void {
    this.regions = [];
  }
  beginPath(): void {
    this.#curves = [];
  }
  moveTo(x: number, y: number): void {
    this.#last = [x, y];
  }
  lineTo(x: number, y: number): void {
    this.hasInvalidPoint ||= !Number.isFinite(x) || !Number.isFinite(y);
    this.#last = [x, y];
  }
  bezierCurveTo(...[ax, ay, bx, by, x, y]: [number, number, number, number, number, number]): void {
    this.#curves.push([this.#last, [ax, ay], [bx, by], [x, y]]);
    this.#last = [x, y];
  }
  fill(): void {
    if (this.globalCompositeOperation === "lighter") {
      this.regions.push({ color: this.fillStyle, curves: this.#curves });
    }
  }
}

interface Stage {
  tide: Tide;
  container: { clientWidth: number; clientHeight: number; style: Record<string, string> };
  context: RecordingContext;
  notifyResize: () => void;
  notifyVisible: (isIntersecting: boolean) => void;
}

/** 同じ種なら，毎回同じ順番で同じ値を返す乱数． */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

const openTides: Tide[] = [];
let latestContext = new RecordingContext();
let latestResize = (): void => {};
let latestVisibility = (_entries: { isIntersecting: boolean }[]): void => {};

Object.assign(globalThis, {
  devicePixelRatio: 2,
  document: {
    createElement: () => {
      const context = new RecordingContext();
      latestContext = context;
      return { style: {}, setAttribute() {}, remove() {}, getContext: () => context };
    },
  },
  ResizeObserver: class {
    constructor(callback: () => void) {
      latestResize = callback;
    }
    observe(): void {}
    disconnect(): void {}
  },
  IntersectionObserver: class {
    constructor(callback: typeof latestVisibility) {
      latestVisibility = callback;
    }
    observe(): void {}
    disconnect(): void {}
  },
});

function createStage(options: Partial<TideOptions> = {}, size = [WIDTH, HEIGHT]): Stage {
  const container = {
    clientWidth: size[0]!,
    clientHeight: size[1]!,
    style: { position: "", isolation: "" },
    append() {},
  };
  const tide = createTide(container as unknown as HTMLElement, {
    colors: ["red", "green", "blue"],
    values: [1, 1],
    ...options,
  });
  openTides.push(tide);
  const notifyVisible = latestVisibility;
  return {
    tide,
    container,
    context: latestContext,
    notifyResize: latestResize,
    notifyVisible: (isIntersecting) => notifyVisible([{ isIntersecting }]),
  };
}

/** 左端から境界線までの面積．縦の座標は区間の中で等間隔に進むので，制御点の平均だけで求まる． */
function measureArea(curves: readonly Curve[]): number {
  return curves.reduce((area, [start, a, b, end]) => {
    return area + ((start[0] + a[0] + b[0] + end[0]) / 4) * (end[1] - start[1]);
  }, 0);
}

/** 境界線を細かく区切った点の，横の位置． */
function sampleLine(curves: readonly Curve[]): number[] {
  return curves.flatMap(([start, a, b, end]) =>
    [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const u = 1 - t;
      return u ** 3 * start[0] + 3 * u * u * t * a[0] + 3 * u * t * t * b[0] + t ** 3 * end[0];
    }),
  );
}

function measureSwing(curves: readonly Curve[]): number {
  const line = sampleLine(curves);
  return Math.max(...line) - Math.min(...line);
}

beforeEach(() => {
  reducedMotion.matches = false;
  // 波を立てる場所は毎回変わるため，結果が揺れないように固定する．
  Math.random = createRandom(1);
});

// 途中で失敗しても，動き続ける境界線を次のテストへ残さない．
afterEach(() => {
  for (const tide of openTides.splice(0)) {
    tide.dispose();
  }
});

test("波打っている間も，塗る面積は割合と一致する", () => {
  for (const values of [[50, 50], [3, 97], [97, 3], [48, 3, 49], [25, 25, 25, 25]]) {
    const { tide, context } = createStage({ values, sway: 1 });
    const votes = [...values];
    let maxSwing = 0;
    for (let frame = 0; frame < 240; frame++) {
      if (frame % 9 === 0) {
        const side = (frame / 9) % votes.length;
        votes[side]! *= 1.03;
        tide.to(votes);
        tide.push(side);
      }
      advanceFrame();
      const edges = tide.shares.map((_, index, shares) =>
        shares.slice(0, index + 1).reduce((sum, share) => sum + share, 0),
      );
      // 領域は奥から順に塗るので，記録は境界線の逆順になる．
      [...context.regions].reverse().forEach(({ curves }, index) => {
        const share = measureArea(curves) / (WIDTH * HEIGHT);
        assert.ok(Math.abs(share - edges[index]!) < 1e-9, `${values}: ${share} と ${edges[index]}`);
        maxSwing = Math.max(maxSwing, measureSwing(curves));
      });
    }
    assert.ok(maxSwing > 5, `${values}: 波が立っていない（${maxSwing}px）`);
  }
});

test("細い勢力を挟んで強く押し合っても，境界線どうしは交差しない", () => {
  for (let seed = 1; seed <= 40; seed++) {
    Math.random = createRandom(seed);
    for (const size of [[700, 300], [600, 56], [300, 700]]) {
      const { tide, context } = createStage({ values: [48, 2, 50], sway: 1 }, size);
      const width = size[0]! * tide.shares[1]!;
      for (let frame = 0; frame < 150; frame++) {
        if (frame % 5 === 0) {
          tide.push((frame / 5) % 3, { strength: 3 });
        }
        advanceFrame();
        const [after, before] = context.regions.map(({ curves }) => sampleLine(curves));
        const narrowest = Math.min(...before!.map((x, index) => after![index]! - x));
        assert.ok(narrowest > width * 0.15, `種${seed} ${size}: 幅${width}pxのうち${narrowest}px`);
      }
      tide.dispose();
    }
  }
});

test("優勢な側が変わらない限り，どう票が入っても途中で逆転して見えない", () => {
  const { tide } = createStage({ values: [700, 300] });
  // 動いている途中で次の票が入る場合と，落ち着くまで待つ場合の両方を確かめる．
  for (const frameCount of [14, 90]) {
    for (const first of [501, 900, 502, 640, 501]) {
      tide.to([first, 1000 - first]);
      for (let frame = 0; frame < frameCount; frame++) {
        advanceFrame();
        assert.ok(tide.shares[0]! > 0.5, `途中の割合 ${tide.shares[0]}`);
      }
    }
  }
});

test("押し続けても波の高さは上限を超えず，やめると静止してループが止まる", () => {
  const { tide, context } = createStage();
  let maxSwing = 0;
  for (let frame = 0; frame < 240; frame++) {
    tide.push(frame % 2, { strength: 4, place: 0.5 });
    advanceFrame();
    maxSwing = Math.max(maxSwing, measureSwing(context.regions[0]!.curves));
  }
  assert.ok(maxSwing > 20 && maxSwing < HEIGHT * 0.13, `振れ幅 ${maxSwing}px`);
  const frameCount = runUntilIdle();
  assert.ok(frameCount < 60 * 5, `静止まで ${frameCount}フレーム`);
  assert.equal(measureSwing(context.regions[0]!.curves), 0);
  assert.equal(countPendingFrames(), 0);
});

test("sway は静止中も揺らし続け，0に戻すか画面の外に出ると止まる", () => {
  const { tide, notifyVisible } = createStage({ sway: 0.5 });
  for (let frame = 0; frame < 900; frame++) {
    advanceFrame();
  }
  assert.ok(countPendingFrames() > 0, "揺れが続いていない");
  notifyVisible(false);
  runUntilIdle();
  notifyVisible(true);
  for (let frame = 0; frame < 300; frame++) {
    advanceFrame();
  }
  assert.ok(countPendingFrames() > 0, "見える位置に戻っても揺れない");
  tide.configure({ sway: 0 });
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("まだ票がない場合は均等に分け，勢力は途中で増減できる", () => {
  const { tide } = createStage({ values: [0, 0] });
  assert.deepEqual(tide.shares, [0.5, 0.5]);
  tide.to([2, 1, 1]);
  assert.equal(tide.shares.length, 3);
  assert.equal(tide.shares[2], 0, "増えた勢力は幅0から始まる");
  runUntilIdle();
  assert.deepEqual(tide.shares, [0.5, 0.25, 0.25]);
  tide.to([1]);
  assert.deepEqual(tide.shares, [1]);
  runUntilIdle();
});

test("不正な値は受け付けず，表示も変えない", () => {
  const { tide } = createStage({ values: [3, 1] });
  runUntilIdle();
  for (const values of [[], [Number.NaN, 1], [-1, 2], [Infinity, 1]]) {
    assert.throws(() => tide.to(values), RangeError);
    assert.throws(() => tide.set(values), RangeError);
    assert.throws(() => createStage({ values }), RangeError);
  }
  assert.throws(() => tide.push(0, { strength: Number.NaN }), RangeError);
  assert.throws(() => tide.push(0, { place: Number.NaN }), RangeError);
  assert.throws(() => tide.configure({ sway: Number.NaN }), RangeError);
  assert.deepEqual(tide.shares, [0.75, 0.25]);
  assert.equal(countPendingFrames(), 0);
});

test("動きを減らす設定では，波を立てずにすぐ切り替える", () => {
  const { tide, context } = createStage({ sway: 1 });
  reducedMotion.matches = true;
  runUntilIdle();
  tide.to([3, 1]);
  tide.push(0);
  assert.deepEqual(tide.shares, [0.75, 0.25]);
  advanceFrame();
  assert.equal(measureSwing(context.regions[0]!.curves), 0);
  runUntilIdle();
});

test("作った直後に押しても波が立つ", () => {
  const { tide, context } = createStage();
  tide.push(0);
  for (let frame = 0; frame < 6; frame++) {
    advanceFrame();
  }
  assert.ok(measureSwing(context.regions[0]!.curves) > 3);
});

test("非表示から表示に変わっても，揺れている途中で大きさが変わっても描ける", () => {
  const { tide, container, context, notifyResize } = createStage({}, [0, 0]);
  tide.to([2, 1]);
  tide.push(0);
  runUntilIdle();
  Object.assign(container, { clientWidth: WIDTH, clientHeight: HEIGHT });
  notifyResize();
  const expected = (WIDTH * HEIGHT * 2) / 3;
  assert.ok(Math.abs(measureArea(context.regions[0]!.curves) - expected) < 1e-6);
  tide.push(0);
  advanceFrame();
  Object.assign(container, { clientWidth: 500, clientHeight: 60 });
  notifyResize();
  const resized = measureArea(context.regions[0]!.curves);
  // 揺れている途中で非表示になっても失敗せず，戻ると続きを描ける．
  tide.push(0);
  Object.assign(container, { clientWidth: 0, clientHeight: 0 });
  notifyResize();
  advanceFrame();
  Object.assign(container, { clientWidth: 500, clientHeight: 60 });
  notifyResize();
  assert.ok(Math.abs(resized - (500 * 60 * 2) / 3) < 1e-6, `面積 ${resized}`);
  runUntilIdle();
});

test("onUpdate は動いている間の割合を伝え，破棄すると何も起こらなくなる", () => {
  const { tide, container } = createStage({ values: [1, 1] });
  runUntilIdle();
  const received: number[] = [];
  const unsubscribe = tide.onUpdate(([first]) => received.push(first!));
  tide.to([3, 1]);
  runUntilIdle();
  assert.ok(received.length > 10);
  assert.equal(received.at(-1), 0.75);
  unsubscribe();
  const count = received.length;
  tide.to([1, 3]);
  advanceFrame();
  assert.equal(received.length, count);
  assert.equal(container.style.isolation, "isolate");
  tide.dispose();
  tide.dispose();
  tide.to([1, 1]);
  tide.push(0);
  assert.equal(countPendingFrames(), 0);
  assert.equal(container.style.isolation, "");
});

test("最後の通知の中で次の割合を渡しても，そこまで動く", () => {
  const savedRandom = Math.random;
  // 波を立てる場所を固定し，同じ動きを再現できるようにする．
  Math.random = () => 0.3;
  try {
    let stage!: Stage;
    interruptLastUpdate(
      (onUpdate) => {
        stage = createStage({ values: [1, 1] });
        runUntilIdle();
        stage.tide.onUpdate(onUpdate);
        stage.tide.to([3, 1]);
      },
      () => stage.tide.to([1, 3]),
    );
    assert.deepEqual(stage.tide.shares, [0.25, 0.75]);
  } finally {
    Math.random = savedRandom;
  }
});

test("通知の中で同じ割合を渡し続けても，静止すれば止まる", () => {
  const { tide } = createStage({ values: [1, 1] });
  tide.onUpdate(() => tide.to([3, 1]));
  tide.to([3, 1]);
  runUntilIdle();
  assert.deepEqual(tide.shares, [0.75, 0.25]);
});

test("動いている途中で動きを減らす設定になると，その場で目標に着いて止まる", () => {
  const { tide, context } = createStage({ sway: 0.5 });
  tide.to([3, 1]);
  advanceFrame();
  advanceFrame();
  assert.ok(tide.shares[0]! < 0.75);
  changeReducedMotion(true);
  advanceFrame();
  assert.equal(tide.shares[0], 0.75);
  assert.equal(measureSwing(context.regions[0]!.curves), 0);
  assert.equal(countPendingFrames(), 0);
  // 設定を戻すと，揺らし続ける動きも再開する．
  changeReducedMotion(false);
  for (let frame = 0; frame < 60; frame++) {
    advanceFrame();
  }
  assert.ok(measureSwing(context.regions[0]!.curves) > 0);
});

test("set は前の波を残さず，揺らし続けている間は平らに飛ばない", () => {
  const { tide, context } = createStage();
  tide.push(0, { strength: 1, place: 0 });
  advanceFrame();
  advanceFrame();
  assert.ok(measureSwing(context.regions[0]!.curves) > 1);
  tide.set([1, 3]);
  advanceFrame();
  assert.equal(measureSwing(context.regions[0]!.curves), 0);
  assert.equal(countPendingFrames(), 0);

  const swaying = createStage({ sway: 1 });
  for (let frame = 0; frame < 120; frame++) {
    advanceFrame();
  }
  const before = measureSwing(swaying.context.regions[0]!.curves);
  swaying.tide.set([1, 1]);
  advanceFrame();
  const after = measureSwing(swaying.context.regions[0]!.curves);
  assert.ok(before > 2 && after > before / 2, `揺れの幅: ${before} → ${after}`);
});

test("大きさが0の間は描かず，揺らし続けるループも止め，表示されると再開する", () => {
  const { tide, container, context, notifyResize } = createStage({ sway: 1 }, [0, 0]);
  tide.push(0);
  runUntilIdle();
  assert.equal(context.hasInvalidPoint, false);
  assert.equal(context.regions.length, 0);
  container.clientWidth = WIDTH;
  container.clientHeight = HEIGHT;
  notifyResize();
  for (let frame = 0; frame < 30; frame++) {
    advanceFrame();
  }
  assert.ok(countPendingFrames() > 0);
  assert.ok(measureSwing(context.regions[0]!.curves) > 0);
});

test("破棄したあとは，不正な値を渡しても何も起こらない", () => {
  const { tide } = createStage({ values: [1, 3] });
  runUntilIdle();
  tide.dispose();
  tide.to([Number.NaN]);
  tide.set([-1]);
  tide.push(0, { strength: Number.NaN });
  tide.configure({ sway: Number.NaN });
  tide.onUpdate(() => assert.fail("破棄したあとに呼ばれました"))();
  tide.set([3, 1]);
  assert.equal(tide.shares[0], 0.25);
  assert.equal(countPendingFrames(), 0);
});

test("表示の監視を使えない環境でも描き，見えたという通知だけではループを起こさない", () => {
  const original = globalThis.IntersectionObserver;
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
  try {
    const { context } = createStage();
    assert.equal(context.regions.length, 1);
  } finally {
    globalThis.IntersectionObserver = original;
  }
  const { notifyVisible } = createStage();
  runUntilIdle();
  notifyVisible(false);
  notifyVisible(true);
  assert.equal(countPendingFrames(), 0);
});
