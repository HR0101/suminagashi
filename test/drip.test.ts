import test from "node:test";
import assert from "node:assert/strict";
import { createDrip } from "../src/drip/index.js";
import { advanceFrame, countPendingFrames, reducedMotion, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, readLastDrawing, withDom } from "./_extendedDomMock.js";

test("Drip: 同時に描く雫は8滴までで，時間がたつとすべて消えて止まる", () => {
  withDom(() => {
    const container = createMockElement(220, 140);
    const drip = createDrip(asElement(container), { style: "trace" });
    for (let index = 0; index < 14; index++) {
      drip.drop(0.2 + (index % 5) * 0.15);
    }
    assert.equal(drip.getSnapshot().activeDrops, 8);
    runUntilIdle();
    assert.equal(drip.getSnapshot().activeDrops, 0);
    assert.ok(!readLastDrawing(container).includes("arc"));
    drip.dispose();
    drip.dispose();
    drip.drop();
    assert.equal(countPendingFrames(), 0);
    assert.equal(container.children.length, 0);
  });
});

test("Drip: 点は入力中だけ描き，clear で雫と一緒に消える", () => {
  withDom(() => {
    const container = createMockElement(220, 140);
    const drip = createDrip(asElement(container), { style: "typing" });
    assert.ok(!readLastDrawing(container).includes("arc"), "入力中でないのに点があります");
    drip.setTyping(true);
    advanceFrame();
    assert.equal(readLastDrawing(container).filter((name) => name === "arc").length, 3);
    drip.setTyping(false);
    assert.equal(countPendingFrames(), 0);
    assert.ok(!readLastDrawing(container).includes("arc"), "入力が終わっても点が残っています");
    drip.setTyping(true);
    drip.drop();
    drip.clear();
    assert.deepEqual(drip.getSnapshot(), { activeDrops: 0, typing: false, active: false });
    drip.dispose();
  });
});

test("Drip: 動きを減らす設定では，落ちる動きを省いて跡だけを見せ，時間がたつと消す", () => {
  withDom(() => {
    const container = createMockElement(220, 140);
    const drip = createDrip(asElement(container), { style: "trace", traceDuration: 0.5 });
    drip.drop();
    advanceFrame();
    reducedMotion.matches = true;
    try {
      // 落ちている途中で設定が変わった場合も，次の指示で着地させる．
      drip.drop();
      advanceFrame();
      assert.equal(readLastDrawing(container).filter((name) => name === "arc").length, 2);
      assert.ok(!readLastDrawing(container).includes("ellipse"), "落ちる雫が描かれています");
      const frames = runUntilIdle();
      assert.ok(frames > 20 && frames < 40, `消えるまでのフレーム数: ${frames}`);
      assert.equal(drip.getSnapshot().activeDrops, 0);
      drip.setTyping(true);
      assert.equal(countPendingFrames(), 0, "点が揺れ続けています");
      assert.equal(readLastDrawing(container).filter((name) => name === "arc").length, 3);
    } finally {
      reducedMotion.matches = false;
    }
    drip.dispose();
  });
});

test("Drip: 落ちた跡の輪は，背の低い要素でも上下からはみ出さない", () => {
  withDom(() => {
    for (const height of [100, 40, 24, 6]) {
      const container = createMockElement(200, height);
      const drip = createDrip(asElement(container), { style: "trace", radius: 12 });
      const context = container.children[0]!.getContext("2d")!;
      const rings: { top: number; bottom: number; radius: number }[] = [];
      context.arc = (...[, y, radius]: number[]) => {
        const reach = radius! + context.lineWidth / 2;
        rings.push({ top: y! - reach, bottom: y! + reach, radius: radius! });
      };
      drip.drop();
      runUntilIdle();
      assert.ok(rings.length > 10);
      const isInside = rings.every(
        ({ top, bottom, radius }) => radius > 0 && top >= -1e-9 && bottom <= height + 1e-9,
      );
      assert.ok(isInside, `高さ${height}: ${JSON.stringify(rings.at(-1))}`);
      drip.dispose();
    }
  });
});
