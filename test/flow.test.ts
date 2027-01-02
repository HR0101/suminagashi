import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createFlow, type Flow } from "../src/flow/index.js";
import { advanceFrame, countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";

class MockContext {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  fillCount = 0;
  clearCount = 0;
  setTransform(): void {}
  clearRect(): void {
    this.clearCount++;
  }
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  closePath(): void {}
  fill(): void {
    this.fillCount++;
  }
}

let latestContext = new MockContext();
let latestResize: (() => void) | undefined;
const openFlows: Flow[] = [];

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
      constructor(callback: () => void) {
        latestResize = callback;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
    getComputedStyle: () => ({ opacity: "1", position: "relative", borderTopLeftRadius: "16px" }),
  });
}

function mockElement(left: number, top: number, width: number, height: number): HTMLElement {
  return {
    clientWidth: width,
    clientHeight: height,
    clientLeft: 0,
    clientTop: 0,
    scrollLeft: 0,
    scrollTop: 0,
    style: { position: "", isolation: "" },
    append() {},
    getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }),
  } as unknown as HTMLElement;
}

afterEach(() => {
  while (openFlows.length > 0) {
    openFlows.pop()!.dispose();
  }
  reducedMotion.matches = false;
  runUntilIdle();
});

test("選択要素の切り替えで追従し，静止すると描画ループが完全に停止する", () => {
  installGlobals();
  const container = mockElement(0, 0, 400, 60);
  const tabA = mockElement(8, 8, 90, 44);
  const tabB = mockElement(200, 8, 120, 44);
  const flow = createFlow(container, { fill: "#112233", viscosity: 0.7 });
  openFlows.push(flow);
  const context = latestContext;

  flow.select(tabA);
  assert.equal(flow.activeElement, tabA);
  assert.equal(countPendingFrames(), 0, "初回表示は即時に描かれる");
  assert.ok(context.fillCount > 0);
  assert.equal(context.fillStyle, "#112233");

  const fillsBefore = context.fillCount;
  flow.select(tabB);
  assert.equal(flow.activeElement, tabB);
  assert.ok(countPendingFrames() > 0);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
  assert.ok(context.fillCount > fillsBefore);
});

test("select(null) で滑らかに消え，refresh と configure も反映される", () => {
  installGlobals();
  const container = mockElement(0, 0, 400, 60);
  const tabA = mockElement(10, 8, 100, 44);
  const flow = createFlow(container);
  openFlows.push(flow);
  const context = latestContext;

  flow.select(tabA);
  flow.configure({ fill: "#334455", padding: 4 });
  assert.equal(context.fillStyle, "#334455");
  latestResize?.();
  flow.select(null);
  assert.equal(flow.activeElement, null);
  runUntilIdle();
  assert.equal(countPendingFrames(), 0);
});

test("prefersReducedMotion 有効時は即座に切り替わり，ループが残らない", () => {
  installGlobals();
  reducedMotion.matches = true;
  const container = mockElement(0, 0, 400, 60);
  const tabA = mockElement(8, 8, 90, 44);
  const tabB = mockElement(220, 8, 100, 44);
  const flow = createFlow(container);
  openFlows.push(flow);

  flow.select(tabA);
  flow.select(tabB);
  advanceFrame();
  assert.equal(countPendingFrames(), 0);
});

test("dispose 後はスタイルが戻り，以後の select は無視される", () => {
  installGlobals();
  const container = mockElement(0, 0, 400, 60);
  const tabA = mockElement(8, 8, 90, 44);
  const flow = createFlow(container);
  flow.select(tabA);
  flow.dispose();
  assert.equal(container.style.isolation, "");
  flow.select(tabA);
  assert.equal(flow.activeElement, null);
  assert.equal(countPendingFrames(), 0);
});

test("数値でない radius や負の radius は，要素の角の丸みとして扱う", () => {
  for (const radius of [Number.NaN, Number.POSITIVE_INFINITY, -4]) {
    installGlobals();
    const flow = createFlow(mockElement(0, 0, 400, 100), { radius });
    openFlows.push(flow);
    flow.select(mockElement(20, 20, 80, 40));
    flow.select(mockElement(160, 20, 80, 40));
    runUntilIdle();
    assert.ok(latestContext.fillCount > 0, `radius ${radius}`);
  }
});
