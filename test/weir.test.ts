import test from "node:test";
import assert from "node:assert/strict";
import { createWeir } from "../src/weir/index.js";
import { normalizeSeries } from "../src/weir/weir.js";
import { advanceFrame, countPendingFrames, runUntilIdle } from "./fakeBrowser.js";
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

test("Weir: ばねの片方だけを変えても，もう片方と，あとから増えた値のばねがそろう", () => {
  withDom(() => {
    const play = (spring: object): readonly number[][] => {
      const weir = createWeir(asElement(createMockElement(300, 140)), {
        values: [0],
        maxValue: 100,
        clampOvershoot: false,
      });
      weir.configure({ spring });
      weir.setValues([100, 100]);
      const frames: number[][] = [];
      for (let frame = 0; frame < 24; frame++) {
        advanceFrame();
        frames.push([...weir.getSnapshot().values]);
      }
      weir.dispose();
      return frames;
    };
    // もとからある値（1つ目）と，あとから増えた値（2つ目）が，同じ動きになる．
    for (const spring of [{ response: 0.2 }, { response: 0.42, dampingRatio: undefined }]) {
      for (const [first, second] of play(spring)) {
        assert.equal(first, second);
      }
    }
    // undefined を渡した側は，Weir の既定の弾み方になる．
    const expected = play({});
    play({ response: 0.42, dampingRatio: undefined }).forEach(([first], frame) => {
      assert.ok(Math.abs(first! - expected[frame]![0]!) < 1e-6, `${frame}フレーム目: ${first}`);
    });
  });
});

test("Weir: undefined を渡した項目は既定に戻り，省いた項目は残る", () => {
  withDom(() => {
    const container = createMockElement(300, 140);
    const weir = createWeir(asElement(container), {
      values: [50, 100],
      maxValue: 200,
      fill: "#ff0000",
      style: "arc",
    });
    weir.configure({ maxValue: undefined });
    runUntilIdle();
    assert.deepEqual(weir.getSnapshot().values, [0.5, 1]);
    const context = container.children[0]!.getContext("2d")!;
    assert.equal(context.fillStyle, "#ff0000");
    assert.ok(readLastDrawing(container).includes("arc"));
    weir.configure({ fill: undefined, style: undefined });
    assert.equal(context.fillStyle, "#14181c");
    assert.ok(readLastDrawing(container).includes("roundRect"));
    weir.dispose();
  });
});

test("Weir: 値が1つの折れ線は点で示し，値がなくても不正なばねはその場で断る", () => {
  withDom(() => {
    const container = createMockElement(300, 140);
    const weir = createWeir(asElement(container), { values: [5], style: "sparkline" });
    assert.ok(readLastDrawing(container).includes("arc"));
    weir.dispose();
    const other = createMockElement(300, 140);
    assert.throws(() => createWeir(asElement(other), { spring: { response: -1 } }), RangeError);
    assert.equal(other.children.length, 0);
  });
});
