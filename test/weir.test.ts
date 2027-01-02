import test from "node:test";
import assert from "node:assert/strict";
import { createWeir } from "../src/weir/index.js";
import { normalizeSeries } from "../src/weir/weir.js";
import { countPendingFrames, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, readLastDrawing, withDom } from "./_extendedDomMock.js";

test("Weir: normalizeSeries clamps negative and non-finite entries honestly", () => {
  assert.deepEqual(normalizeSeries([0, 50, 100, -10, Number.NaN], 100), [0, 0.5, 1, 0, 0]);
  assert.deepEqual(normalizeSeries([0, 0, 0]), [0, 0, 0]);
});

test("Weir: 値の列まで動き，空にすると前の絵を消す", () => {
  withDom(() => {
    const container = createMockElement(300, 140);
    const weir = createWeir(asElement(container), { values: [10, 40, 80], maxValue: 100 });
    assert.deepEqual(weir.getSnapshot().values, [0.1, 0.4, 0.8]);
    assert.equal(readLastDrawing(container).filter((name) => name === "roundRect").length, 3);
    weir.setValues([90, 20, 60, 100]);
    runUntilIdle();
    assert.deepEqual(weir.getSnapshot().values, [0.9, 0.2, 0.6, 1]);
    weir.setValues([]);
    assert.deepEqual(weir.getSnapshot().values, []);
    assert.ok(!readLastDrawing(container).includes("roundRect"), "前の絵が残っています");
    weir.dispose();
    weir.dispose();
    weir.setValues([1]);
    assert.equal(countPendingFrames(), 0);
    assert.equal(container.children.length, 0);
  });
});

test("Weir: 最大値だけを変えても，同じ値の高さが変わる", () => {
  withDom(() => {
    const weir = createWeir(asElement(createMockElement(300, 140)), { values: [50, 100] });
    assert.deepEqual(weir.getSnapshot().values, [0.5, 1]);
    weir.configure({ maxValue: 200 });
    runUntilIdle();
    assert.deepEqual(weir.getSnapshot().values, [0.25, 0.5]);
    weir.dispose();
  });
});
