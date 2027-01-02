import test from "node:test";
import assert from "node:assert/strict";
import { createWell } from "../src/well/index.js";
import { resolveFocusRect } from "../src/well/well.js";
import { advanceFrame, countPendingFrames, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, withDom } from "./_extendedDomMock.js";

test("Well: resolveFocusRect computes padded local rect", () => {
  const container = createMockElement(400, 300);
  const target = createMockElement(100, 40);
  const rect = resolveFocusRect(
    container as unknown as HTMLElement,
    target as unknown as HTMLElement,
    10,
    12,
  );
  assert.equal(rect.x, -10);
  assert.equal(rect.y, -10);
  assert.equal(rect.width, 120);
  assert.equal(rect.height, 60);
  assert.equal(rect.radius, 12);
});

test("Well: 閉じた状態から開くと，範囲は最初から対象の位置にある", () => {
  withDom(() => {
    const well = createWell(asElement(createMockElement(400, 300)));
    well.focusRect({ x: 40, y: 50, width: 120, height: 44, radius: 8 });
    advanceFrame();
    const { rect, depth, open } = well.getSnapshot();
    assert.deepEqual(rect, { x: 40, y: 50, width: 120, height: 44, radius: 8 });
    assert.ok(open && depth > 0 && depth < 1);
    runUntilIdle();
    assert.equal(well.getSnapshot().depth, 1);
    well.dispose();
  });
});

test("Well: 見えない間は止まり，見えると続きから動き，破棄したあとの指示は無視する", () => {
  withDom((dom) => {
    const container = createMockElement(400, 300);
    const well = createWell(asElement(container));
    well.focusRect({ x: 40, y: 50, width: 120, height: 44 });
    dom.triggerIntersect(false);
    assert.equal(well.getSnapshot().active, false);
    assert.equal(countPendingFrames(), 0);
    dom.triggerIntersect(true);
    assert.equal(well.getSnapshot().active, true);
    runUntilIdle();
    well.clear();
    assert.equal(well.getSnapshot().open, false);
    runUntilIdle();
    assert.equal(well.getSnapshot().depth, 0);
    well.dispose();
    well.dispose();
    well.open();
    assert.equal(countPendingFrames(), 0);
    assert.equal(container.children.length, 0);
  });
});
