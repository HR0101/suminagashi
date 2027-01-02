import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createVeil, type Veil, type VeilEdge, type VeilOptions } from "../src/veil/index.js";
import {
  countPendingFrames,
  interruptLastUpdate,
  reducedMotion,
  reportedErrors,
  runUntilIdle,
} from "./fakeBrowser.js";

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  transforms: number[][] = [];
  fillCount = 0;
  fillRectCount = 0;
  setTransform(...args: number[]): void {
    this.transforms.push(args);
  }
  clearRect(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  closePath(): void {}
  fill(): void {
    this.fillCount++;
  }
  fillRect(): void {
    this.fillRectCount++;
  }
}

let latestContext = new MockContext();
const openVeils: Veil[] = [];

function installGlobals(): void {
  Object.assign(globalThis, {
    devicePixelRatio: 1,
    document: {
      createElement: () => {
        latestContext = new MockContext();
        return { style: {}, setAttribute() {}, remove() {}, getContext: () => latestContext };
      },
    },
    ResizeObserver: class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
    getComputedStyle: () => ({ opacity: "1", position: "relative" }),
  });
}

function createStage(options: VeilOptions = {}): {
  veil: Veil;
  container: { clientWidth: number; clientHeight: number; style: Record<string, string> };
  context: MockContext;
} {
  installGlobals();
  const container = {
    clientWidth: 320,
    clientHeight: 200,
    style: { position: "", isolation: "" },
    append() {},
  };
  const veil = createVeil(container as unknown as HTMLElement, options);
  openVeils.push(veil);
  return { veil, container, context: latestContext };
}

afterEach(() => {
  while (openVeils.length > 0) {
    openVeils.pop()!.dispose();
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("open / close / set / onUpdate が動作し，静止後はループが残らない", () => {
  const { veil } = createStage();
  const updates: number[] = [];
  veil.onUpdate((value) => updates.push(value));
  veil.open();
  runUntilIdle();
  assert.equal(veil.progress, 1);
  assert.ok(updates.length > 0);
  assert.equal(countPendingFrames(), 0);

  veil.close();
  runUntilIdle();
  assert.equal(veil.progress, 0);
  assert.equal(countPendingFrames(), 0);

  veil.set(0.4);
  assert.equal(veil.progress, 0.4);
});

test("pull と release および push で波打ちながら戻り静止する", () => {
  const { veil, context } = createStage({ edge: "top", tension: 0.6 });
  veil.pull(72, 0.35);
  assert.ok(context.fillCount > 0);
  veil.release();
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);

  veil.push(1.2, 0.5);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("4 辺すべて（top / bottom / left / right）で適切な座標変換が行われる", () => {
  const edges: VeilEdge[] = ["top", "bottom", "left", "right"];
  for (const edge of edges) {
    const { context } = createStage({ edge, progress: 0.3 });
    assert.ok(context.transforms.length > 0);
    assert.ok(context.fillCount > 0);
  }
});

test("非有限値拒否・prefersReducedMotion・dispose 後の無害化", () => {
  const { veil, container, context } = createStage();
  assert.throws(() => veil.to(Number.NaN), RangeError);
  assert.throws(() => veil.pull(Infinity), RangeError);

  reducedMotion.matches = true;
  veil.to(0.8);
  assert.equal(veil.progress, 0.8);
  assert.ok(context.fillRectCount > 0);
  assert.equal(countPendingFrames(), 0);

  veil.dispose();
  assert.equal(container.style.isolation, "");
  veil.open();
  assert.equal(veil.progress, 0.8);
});

test("動きを減らす設定で同じ値を渡し続けても，知らせるのは1回だけ", () => {
  const { veil } = createStage();
  reducedMotion.matches = true;
  const values: number[] = [];
  veil.onUpdate((progress) => values.push(progress));
  veil.to(0.5);
  veil.to(0.5);
  veil.to(0.5);
  assert.deepEqual(values, [0.5]);
});

test("登録先が例外を投げても，膜は最後まで動き，ほかの登録先にも届く", () => {
  const { veil } = createStage();
  const errorCount = reportedErrors.length;
  veil.onUpdate(() => {
    throw new Error("登録先の例外");
  });
  const values: number[] = [];
  veil.onUpdate((progress) => values.push(progress));
  veil.open();
  runUntilIdle();
  assert.equal(veil.progress, 1);
  assert.equal(values.at(-1), 1);
  assert.ok(reportedErrors.length > errorCount);
});

test("最後の通知の中で閉じ始めても，最後まで閉じる", () => {
  let veil!: Veil;
  interruptLastUpdate(
    (onUpdate) => {
      ({ veil } = createStage());
      veil.onUpdate(onUpdate);
      veil.open();
    },
    () => veil.close(),
  );
  assert.equal(veil.progress, 0);
});

test("通知の中で同じ割合を渡し続けても，静止すれば止まる", () => {
  const { veil } = createStage();
  veil.onUpdate(() => veil.to(0.6));
  veil.to(0.6);
  runUntilIdle();
  assert.equal(veil.progress, 0.6);
});
