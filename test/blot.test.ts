import test from "node:test";
import assert from "node:assert/strict";
import { createBlot } from "../src/blot/index.js";
import { computeCoverRadius } from "../src/blot/blot.js";
import { countPendingFrames, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, withDom } from "./_extendedDomMock.js";

test("Blot: computeCoverRadius handles corner origin and non-finite inputs", () => {
  assert.equal(computeCoverRadius(300, 400, { x: 0, y: 0 }), 500);
  assert.equal(computeCoverRadius(0, 400, { x: 0.5, y: 0.5 }), 0);
  assert.equal(computeCoverRadius(300, 400, { x: Number.NaN, y: Number.POSITIVE_INFINITY }), 250);
});

test("Blot: 広げると1，縮めると0まで動いて止まる", () => {
  withDom(() => {
    const container = createMockElement(300, 200);
    const blot = createBlot(asElement(container), { reveal: true });
    assert.equal(blot.getSnapshot().reveal, true);
    blot.spread({ x: 0.2, y: 0.8 });
    runUntilIdle();
    assert.equal(blot.getSnapshot().progress, 1);
    blot.retract();
    runUntilIdle();
    assert.equal(blot.getSnapshot().progress, 0);
    blot.dispose();
    blot.dispose();
    blot.spread();
    assert.equal(countPendingFrames(), 0);
    assert.equal(container.children.length, 0);
  });
});
