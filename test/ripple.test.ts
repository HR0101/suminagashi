import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createRipple, type Ripple, type RippleOptions } from "../src/ripple/index.js";
import {
  advanceFrame,
  changeReducedMotion,
  countPendingFrames,
  reducedMotion,
  runUntilIdle,
} from "./fakeBrowser.js";

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  strokeStyle: string | CanvasGradient | CanvasPattern = "";
  globalAlpha = 1;
  lineWidth = 1;
  fillCount = 0;
  strokeCount = 0;
  fillRectCount = 0;
  setTransform(): void {}
  clearRect(): void {}
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  moveTo(): void {}
  bezierCurveTo(): void {}
  closePath(): void {}
  fill(): void {
    this.fillCount++;
  }
  stroke(): void {
    this.strokeCount++;
  }
  fillRect(): void {
    this.fillRectCount++;
  }
}

let latestContext = new MockContext();
const openRipples: Ripple[] = [];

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

function createStage(options: RippleOptions = {}): {
  ripple: Ripple;
  container: EventTarget & { style: Record<string, string> };
  context: MockContext;
} {
  installGlobals();
  const base = new EventTarget();
  const container = Object.assign(base, {
    clientWidth: 240,
    clientHeight: 80,
    style: { position: "", isolation: "" },
    append() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 80, right: 240, bottom: 80 }),
  });
  const ripple = createRipple(container as unknown as HTMLElement, options);
  openRipples.push(ripple);
  return { ripple, container, context: latestContext };
}

afterEach(() => {
  while (openRipples.length > 0) {
    openRipples.pop()!.dispose();
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("drop で墨滴が広がって消滅し，ループが完全に停止する", () => {
  const { ripple, context } = createStage({ trigger: "manual", fill: "#112233" });
  ripple.drop(40, 30);
  assert.equal(ripple.activeCount, 1);
  runUntilIdle();
  assert.equal(ripple.activeCount, 0);
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > 0);
});

test("style: ring は stroke で描画され，連打しても上限数を超えない", () => {
  const { ripple, context } = createStage({ trigger: "manual", style: "ring", lineWidth: 4 });
  for (let i = 0; i < 20; i++) {
    ripple.drop(100, 40);
  }
  assert.equal(ripple.activeCount, 12);
  runUntilIdle();
  assert.ok(context.strokeCount > 0);
  assert.equal(ripple.activeCount, 0);
});

test("fill と drain で満ちた状態を保持・解除できる", () => {
  const { ripple } = createStage({ trigger: "manual", style: "fill" });
  ripple.fill(120, 40);
  runUntilIdle();
  assert.equal(ripple.activeCount, 1, "drain されるまで保持する");
  ripple.drain();
  runUntilIdle();
  assert.equal(ripple.activeCount, 0);
});

test("trigger: click のキーボード起動（detail === 0）でも波紋が発生する", () => {
  const { ripple, container } = createStage({ trigger: "click" });
  const click = new Event("click");
  Object.defineProperty(click, "detail", { value: 0 });
  container.dispatchEvent(click);
  assert.equal(ripple.activeCount, 1);
  ripple.dispose();
  container.dispatchEvent(click);
  assert.equal(ripple.activeCount, 0);
});

test("prefersReducedMotion 有効時は穏やかな全面フェードのみ描く", () => {
  reducedMotion.matches = true;
  const { ripple, context } = createStage({ trigger: "manual" });
  ripple.drop(50, 40);
  runUntilIdle();
  assert.ok(context.fillRectCount > 0);
  assert.equal(context.fillCount, 0);
  assert.equal(countPendingFrames(), 0);
});

test("clear はその場でループも止め，破棄したあとは何もしない", () => {
  const { ripple, context } = createStage();
  ripple.drop(40, 40);
  advanceFrame();
  ripple.clear();
  assert.equal(ripple.activeCount, 0);
  assert.equal(countPendingFrames(), 0);
  ripple.dispose();
  let clearCount = 0;
  context.clearRect = () => {
    clearCount++;
  };
  ripple.clear();
  assert.equal(clearCount, 0);
});

test("広がっている途中で動きを減らす設定になると，消えるのを待つ間だけ描く", () => {
  const measureFrames = (fadeResponse: number): number => {
    const { ripple } = createStage({ response: 2, wobble: 1, fadeResponse });
    ripple.drop(40, 40);
    advanceFrame();
    changeReducedMotion(true);
    const frameCount = runUntilIdle();
    assert.equal(ripple.activeCount, 0);
    changeReducedMotion(false);
    return frameCount;
  };
  const fading = measureFrames(0.1);
  assert.ok(fading > 2 && fading < 30, `止まるまでのフレーム数: ${fading}`);

  // 満たしたまま保つ波紋は，動きがなくなった時点で止まる．
  const { ripple } = createStage({ style: "fill", response: 2, wobble: 1 });
  ripple.fill();
  advanceFrame();
  changeReducedMotion(true);
  const held = runUntilIdle();
  assert.equal(ripple.activeCount, 1);
  assert.ok(held <= 2, `止まるまでのフレーム数: ${held}`);
});
