import test from "node:test";
import assert from "node:assert/strict";
import { createBleed } from "../src/bleed/index.js";
import { computeLineProgress } from "../src/bleed/bleed.js";
import { countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, createMockRect, readLastDrawing, withDom } from "./_extendedDomMock.js";

test("Bleed: computeLineProgress distributes progress sequentially across lines", () => {
  const rects = [
    { x: 0, y: 0, width: 100, height: 20 },
    { x: 0, y: 24, width: 100, height: 20 },
  ];
  assert.deepEqual(computeLineProgress(rects, 0), [0, 0]);
  assert.deepEqual(computeLineProgress(rects, 0.25), [0.5, 0]);
  assert.deepEqual(computeLineProgress(rects, 0.75), [1, 0.5]);
  assert.deepEqual(computeLineProgress(rects, Number.NaN), [0, 0]);
});

test("Bleed: 行ごとの進捗は，合計が1なら誤差なくすべて1になり，配列を使い回せる", () => {
  const rects = [0.1, 0.2, 0.3].map((width) => ({ x: 0, y: 0, width, height: 1 }));
  const result: number[] = [9, 9, 9, 9];
  assert.equal(computeLineProgress(rects, 1, result), result);
  assert.deepEqual(result, [1, 1, 1]);
});

test("Bleed: 離れた行は分け，同じ行の断片はつなぎ，maxRects で止める", () => {
  withDom(() => {
    const container = createMockElement(200, 80, [
      createMockRect(0, 0, 60, 20),
      createMockRect(60, 2, 40, 16),
      createMockRect(0, 24, 90, 20),
      createMockRect(0, 48, 90, 20),
    ]);
    const bleed = createBleed(asElement(container));
    assert.equal(bleed.getSnapshot().rectCount, 3);
    bleed.configure({ maxRects: 2 });
    assert.equal(bleed.getSnapshot().rectCount, 2);
    bleed.dispose();
  });
});

test("Bleed: 進捗の指示どおりに動いて止まり，数値でない指示は0として扱う", () => {
  withDom(() => {
    const container = createMockElement(200, 80);
    const bleed = createBleed(asElement(container), { progress: 0.5 });
    assert.equal(bleed.getSnapshot().progress, 0.5);
    bleed.reveal();
    assert.equal(bleed.getSnapshot().active, true);
    runUntilIdle();
    assert.equal(bleed.getSnapshot().progress, 1);
    assert.ok(readLastDrawing(container).includes("fill"));
    bleed.setProgress(Number.NaN);
    runUntilIdle();
    assert.equal(bleed.getSnapshot().progress, 0);
    assert.ok(!readLastDrawing(container).includes("fill"));
    bleed.dispose();
    bleed.dispose();
    bleed.reveal();
    assert.equal(countPendingFrames(), 0);
    assert.equal(container.children.length, 0);
  });
});

test("Bleed: 動きを減らす設定では，途中を見せずに切り替える", () => {
  reducedMotion.matches = true;
  try {
    withDom(() => {
      const bleed = createBleed(asElement(createMockElement(200, 80)));
      bleed.reveal();
      assert.equal(bleed.getSnapshot().progress, 1);
      assert.equal(countPendingFrames(), 0);
      bleed.dispose();
    });
  } finally {
    reducedMotion.matches = false;
  }
});
