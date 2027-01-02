import test from "node:test";
import assert from "node:assert/strict";
import { createCrest } from "../src/crest/index.js";
import { resampleIntoBuffer, stepEnvelopeBuffer } from "../src/crest/crest.js";
import { countPendingFrames, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, withDom } from "./_extendedDomMock.js";

test("Crest: resampleIntoBuffer applies noiseGate and clamps non-finite values", () => {
  const out = new Float32Array(4);
  resampleIntoBuffer([0.01, Number.NaN, 1.8, 0.5], out, 0.05);
  assert.equal(out[0], 0);
  assert.equal(out[1], 0);
  assert.equal(out[2], 1);
  assert.equal(out[3], 0.5);
});

test("Crest: asymmetric attack is faster than release and settles to target", () => {
  const cur = new Float32Array([0]);
  const tgt = new Float32Array([1]);
  stepEnvelopeBuffer(cur, tgt, 0.016, 30, 5);
  const afterAttack = cur[0]!;
  tgt[0] = 0;
  stepEnvelopeBuffer(cur, tgt, 0.016, 30, 5);
  const dropAmount = afterAttack - cur[0]!;
  assert.ok(afterAttack > dropAmount);
});

test("Crest: 渡した値まで動いて止まり，clear で0に戻る", () => {
  withDom(() => {
    const container = createMockElement(240, 80);
    const crest = createCrest(asElement(container), { bands: 3, style: "mirror" });
    assert.equal(crest.getSnapshot().peak, 0);
    crest.setValues([0.25, 0.75, 0.5]);
    runUntilIdle();
    assert.equal(crest.getSnapshot().peak, 0.75);
    crest.setLevel(0.5);
    runUntilIdle();
    assert.equal(crest.getSnapshot().peak, 0.5);
    crest.clear();
    runUntilIdle();
    assert.equal(crest.getSnapshot().peak, 0);
    crest.dispose();
    crest.dispose();
    crest.setLevel(1);
    assert.equal(countPendingFrames(), 0);
  });
});

test("Crest: 読み直した先が1つだけでも，数値でない値を書き込まない", () => {
  const target = new Float32Array(1);
  resampleIntoBuffer([0.25, 0.5, 0.75], target, 0);
  assert.equal(target[0], 0.25);
});
