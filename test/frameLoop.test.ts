import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { isLoopRunning, startTask, stopTask } from "../src/core/frameLoop.js";
import { advanceFrame, countPendingFrames, reportedErrors } from "./fakeBrowser.js";

beforeEach(() => {
  reportedErrors.length = 0;
});

test("複数の処理でも予約するフレームは1つだけ", () => {
  const first = (): boolean => true;
  const second = (): boolean => true;
  startTask(first);
  startTask(second);
  assert.equal(countPendingFrames(), 1);
  advanceFrame(16);
  assert.equal(countPendingFrames(), 1);
  stopTask(first);
  stopTask(second);
  assert.equal(countPendingFrames(), 0);
});

test("すべて静止したらフレームの予約が残らず，再開もできる", () => {
  let remaining = 3;
  const task = (): boolean => --remaining > 0;
  startTask(task);
  for (let frame = 0; frame < 3; frame++) {
    advanceFrame(16);
  }
  assert.equal(remaining, 0);
  assert.equal(countPendingFrames(), 0);
  assert.equal(isLoopRunning(), false);

  remaining = 1;
  startTask(task);
  assert.equal(countPendingFrames(), 1);
  advanceFrame(16);
  assert.equal(isLoopRunning(), false);
});

test("長い中断のあとでも1フレームの経過時間が大きくなりすぎない", () => {
  const deltas: number[] = [];
  const task = (deltaSeconds: number): boolean => {
    deltas.push(deltaSeconds);
    return deltas.length < 2;
  };
  startTask(task);
  advanceFrame(16);
  advanceFrame(60_000);
  assert.ok(deltas[1]! <= 0.064);
});

test("1つの処理が失敗しても，ほかの処理は続く", () => {
  let count = 0;
  startTask(() => {
    throw new Error("意図した失敗");
  });
  const healthy = (): boolean => ++count < 2;
  startTask(healthy);
  advanceFrame(16);
  advanceFrame(16);
  assert.equal(count, 2);
  assert.equal(reportedErrors.length, 1);
  assert.equal(isLoopRunning(), false);
});

test("登録した順番によらず，値を進めてから描く", () => {
  const order: string[] = [];
  startTask(() => {
    order.push("描画");
    return false;
  }, "render");
  startTask(() => {
    order.push("更新");
    return false;
  });
  advanceFrame(16);
  assert.deepEqual(order, ["更新", "描画"]);
});

test("更新の途中で登録した描画も，同じフレームで行う", () => {
  let renderCount = 0;
  startTask(() => {
    startTask(() => {
      renderCount++;
      return false;
    }, "render");
    return false;
  });
  advanceFrame(16);
  assert.equal(renderCount, 1);
  assert.equal(isLoopRunning(), false);
});

test("reportError がない環境でも console.error へフォールバックしループを続ける", () => {
  const savedReportError = globalThis.reportError;
  const savedConsoleError = console.error;
  const captured: unknown[] = [];
  let healthyRan = false;
  try {
    Object.defineProperty(globalThis, "reportError", { value: undefined, configurable: true });
    console.error = (error: unknown) => captured.push(error);
    startTask(() => {
      throw new Error("no reportError");
    });
    startTask(() => {
      healthyRan = true;
      return false;
    });
    advanceFrame(16);
    assert.equal(healthyRan, true);
    assert.equal(captured.length, 1);
  } finally {
    Object.defineProperty(globalThis, "reportError", {
      value: savedReportError,
      configurable: true,
    });
    console.error = savedConsoleError;
  }
});

test("requestAnimationFrame がない SSR 環境で startTask を呼んでも例外にならない", () => {
  const savedRaf = globalThis.requestAnimationFrame;
  try {
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      value: undefined,
      configurable: true,
    });
    assert.doesNotThrow(() => startTask(() => true));
    assert.equal(isLoopRunning(), false);
  } finally {
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      value: savedRaf,
      configurable: true,
    });
  }
});
