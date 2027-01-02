import test from "node:test";
import assert from "node:assert/strict";
import { createSeam } from "../src/seam/index.js";
import { computeSeamDeflection } from "../src/seam/seam.js";
import { advanceFrame, countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, withDom } from "./_extendedDomMock.js";

test("Seam: Gaussian deflection peaks at focus and decays symmetrically", () => {
  const peak = computeSeamDeflection(0.5, 0.5, 20, 0.2);
  const left = computeSeamDeflection(0.3, 0.5, 20, 0.2);
  const right = computeSeamDeflection(0.7, 0.5, 20, 0.2);
  assert.equal(peak, 20);
  assert.ok(Math.abs(left - right) < 1e-9);
  assert.ok(left < peak);
});

test("Seam: 引いている間はたわみを保ち，離すと真っすぐに戻る", () => {
  withDom(() => {
    const seam = createSeam(asElement(createMockElement(400, 200)), { maxDeflection: 28 });
    seam.pull(20, 0.4);
    runUntilIdle();
    assert.ok(Math.abs(seam.getSnapshot().deflection - 20) < 0.1);
    // 引いたまま境目を動かしても，たわみは変わらない．
    seam.setRatio(0.7);
    runUntilIdle();
    assert.ok(Math.abs(seam.getSnapshot().deflection - 20) < 0.1);
    seam.pull(-500);
    runUntilIdle();
    assert.ok(Math.abs(seam.getSnapshot().deflection + 28) < 0.1, "上限を超えています");
    seam.release();
    runUntilIdle();
    assert.equal(seam.getSnapshot().deflection, 0);
    seam.dispose();
  });
});

test("Seam: 位置は範囲に収まり，動く間と押したときだけたわむ", () => {
  withDom(() => {
    const seam = createSeam(asElement(createMockElement(400, 200)), { ratio: 0.5 });
    seam.setRatio(5);
    for (let frame = 0; frame < 6; frame++) {
      advanceFrame();
    }
    assert.ok(seam.getSnapshot().deflection > 1, "動く間にたわんでいません");
    runUntilIdle();
    assert.equal(seam.getSnapshot().ratio, 0.95);
    assert.equal(seam.getSnapshot().deflection, 0);
    seam.push();
    for (let frame = 0; frame < 4; frame++) {
      advanceFrame();
    }
    assert.ok(seam.getSnapshot().deflection > 1, "押してもたわんでいません");
    runUntilIdle();
    assert.equal(seam.getSnapshot().ratio, 0.95);
    seam.dispose();
    seam.dispose();
    seam.pull(10);
    assert.equal(countPendingFrames(), 0);
  });
});

test("Seam: 動きを減らす設定では，位置だけをすぐに変える", () => {
  reducedMotion.matches = true;
  try {
    withDom(() => {
      const seam = createSeam(asElement(createMockElement(400, 200)));
      seam.setRatio(0.8);
      seam.push();
      assert.deepEqual(seam.getSnapshot(), { ratio: 0.8, deflection: 0, active: false });
      seam.dispose();
    });
  } finally {
    reducedMotion.matches = false;
  }
});

test("Seam: 動きを減らす設定でも，引いている間はたわみを保つ", () => {
  reducedMotion.matches = true;
  try {
    withDom(() => {
      const seam = createSeam(asElement(createMockElement(400, 200)));
      seam.pull(20, 0.5);
      assert.deepEqual(seam.getSnapshot(), { ratio: 0.5, deflection: 20, active: false });
      seam.setRatio(0.7);
      assert.equal(seam.getSnapshot().deflection, 20);
      seam.release();
      assert.equal(seam.getSnapshot().deflection, 0);
      seam.dispose();
    });
  } finally {
    reducedMotion.matches = false;
  }
});

test("Seam: 引いている間にたわみの上限を下げると，その上限まで戻る", () => {
  withDom(() => {
    const seam = createSeam(asElement(createMockElement(400, 200)));
    seam.pull(28);
    runUntilIdle();
    seam.configure({ maxDeflection: 5 });
    runUntilIdle();
    assert.ok(Math.abs(seam.getSnapshot().deflection - 5) < 0.1);
    seam.dispose();
  });
});
