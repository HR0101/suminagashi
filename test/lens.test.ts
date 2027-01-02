import test from "node:test";
import assert from "node:assert/strict";
import { createLens } from "../src/lens/index.js";
import { computeDockScales } from "../src/lens/lens.js";
import { advanceFrame, countPendingFrames, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, withDom } from "./_extendedDomMock.js";

test("Lens: computeDockScales peaks at focus index and returns 1 when unfocused", () => {
  const idle = computeDockScales(5, null, 1.8, 1.2);
  assert.deepEqual(idle, [1, 1, 1, 1, 1]);

  const focused = computeDockScales(5, 2, 1.8, 1.2);
  assert.equal(focused[2], 1.8);
  assert.ok(focused[1]! > 1 && focused[1]! < 1.8);
  assert.ok(Math.abs(focused[1]! - focused[3]!) < 1e-9);
});

test("Lens: 点の数を減らすと，選ばれている位置も範囲の中へ動く", () => {
  withDom(() => {
    const lens = createLens(asElement(createMockElement(280, 72)), { count: 5, activeIndex: 4 });
    lens.setFocus(4);
    lens.configure({ count: 3 });
    runUntilIdle();
    assert.equal(lens.getSnapshot().count, 3);
    assert.equal(lens.getSnapshot().activeIndex, 2);
    assert.equal(lens.getSnapshot().focus, 2);
    lens.dispose();
  });
});

test("Lens: 位置の指示は範囲に収まり，数値でない注目は解除として扱う", () => {
  withDom(() => {
    const container = createMockElement(280, 72);
    const lens = createLens(asElement(container), { style: "worm", count: 5 });
    lens.setActive(30);
    runUntilIdle();
    assert.equal(lens.getSnapshot().activeIndex, 4);
    lens.setFocus(2.4);
    assert.equal(lens.getSnapshot().focus, 2.4);
    lens.setFocus(Number.NaN);
    assert.equal(lens.getSnapshot().focus, null);
    lens.dispose();
    lens.dispose();
    lens.setActive(0);
    runUntilIdle();
    assert.equal(countPendingFrames(), 0);
    assert.equal(container.children.length, 0);
  });
});

test("Lens: 拡大し終わったあとに注目を移すと，途中の位置を通って動く", () => {
  withDom(() => {
    const lens = createLens(asElement(createMockElement(280, 72)), { count: 5 });
    lens.setFocus(0);
    assert.equal(lens.getSnapshot().focus, 0);
    runUntilIdle();
    lens.setFocus(4);
    assert.equal(lens.getSnapshot().active, true);
    advanceFrame();
    const { focus } = lens.getSnapshot();
    assert.ok(focus !== null && focus > 0 && focus < 4, `${focus}`);
    runUntilIdle();
    assert.equal(lens.getSnapshot().focus, 4);

    // 元の大きさに戻ったあとは，前の位置から滑らせない．
    lens.setFocus(null);
    runUntilIdle();
    lens.setFocus(1);
    assert.equal(lens.getSnapshot().focus, 1);
    runUntilIdle();
    lens.dispose();
  });
});

test("Lens: push は，選ばれている位置を変えずに1回だけ動かして戻す", () => {
  withDom(() => {
    for (const style of ["dock", "pips", "worm"] as const) {
      for (const focus of [null, 1]) {
        const container = createMockElement(300, 80);
        const lens = createLens(asElement(container), { style, count: 5, activeIndex: 2 });
        const context = container.children[0]!.getContext("2d")!;
        // 直前の1フレームで描いた点の半径と，印の位置．
        let shapes: number[] = [];
        context.clearRect = () => (shapes = []);
        context.arc = (...[, , radius]: number[]) => shapes.push(radius!);
        context.roundRect = (...[x, , width]: unknown[]) => shapes.push(x as number, width as number);
        lens.setFocus(focus);
        runUntilIdle();
        const before = shapes.join();
        const snapshot = lens.getSnapshot();
        lens.push();
        advanceFrame();
        advanceFrame();
        assert.notEqual(shapes.join(), before, `${style} ${focus}: 動いていません`);
        runUntilIdle();
        assert.equal(shapes.join(), before, `${style} ${focus}: 元に戻っていません`);
        assert.deepEqual(lens.getSnapshot(), snapshot);
        lens.dispose();
      }
    }
  });
});
