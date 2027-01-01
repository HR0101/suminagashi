import assert from "node:assert/strict";
import { test } from "node:test";
import { Bond, type BondSettings } from "../src/fluid/bond.js";
import { createStrand, type FluidShape } from "../src/fluid/field.js";

const SETTINGS: BondSettings = { mergeDistance: 24, tearDistance: 64 };
const FRAME_SECONDS = 1 / 60;
const CARD_HALF_WIDTH = 140;
const BALL_RADIUS = 36;

function createPair(): { card: FluidShape; ball: FluidShape; bond: Bond } {
  const card: FluidShape = {
    centerX: 200,
    centerY: 200,
    halfWidth: CARD_HALF_WIDTH,
    halfHeight: 80,
    radius: 28,
    blend: 1,
  };
  const ball: FluidShape = {
    centerX: 0,
    centerY: 200,
    halfWidth: BALL_RADIUS,
    halfHeight: BALL_RADIUS,
    radius: BALL_RADIUS,
    blend: 1,
  };
  return { card, ball, bond: new Bond(card, ball) };
}

function setGap(card: FluidShape, ball: FluidShape, gap: number): void {
  ball.centerX = card.centerX + CARD_HALF_WIDTH + gap + BALL_RADIUS;
}

function isVisible(bond: Bond): boolean {
  return bond.writeStrands(SETTINGS, createStrand(), createStrand());
}

function runUntilRest(bond: Bond): number {
  let frameCount = 0;
  while (bond.step(SETTINGS, FRAME_SECONDS)) {
    frameCount++;
    assert.ok(frameCount < 300, "5秒たっても静止しません");
  }
  return frameCount;
}

test("つながる間隔より遠い図形どうしは，近づくまで糸を出さない", () => {
  const { card, ball, bond } = createPair();
  setGap(card, ball, SETTINGS.mergeDistance + 10);
  runUntilRest(bond);
  assert.equal(isVisible(bond), false);
  setGap(card, ball, SETTINGS.mergeDistance - 4);
  runUntilRest(bond);
  assert.equal(isVisible(bond), true);
});

test("つながったあとは，つながる間隔を超えても伸び，限界でちぎれる", () => {
  const { card, ball, bond } = createPair();
  setGap(card, ball, 10);
  bond.settle(SETTINGS);
  const radii: number[] = [];
  for (let gap = 10; gap < SETTINGS.tearDistance; gap += 6) {
    setGap(card, ball, gap);
    bond.step(SETTINGS, FRAME_SECONDS);
    const strand = createStrand();
    assert.equal(bond.writeStrands(SETTINGS, strand, createStrand()), true, `間隔 ${gap}px`);
    radii.push(strand.endRadius);
  }
  assert.ok(
    radii.every((radius, index) => index === 0 || radius < radii[index - 1]!),
    "引くほど細くなる必要があります",
  );
  setGap(card, ball, SETTINGS.tearDistance + 5);
  runUntilRest(bond);
  assert.equal(isVisible(bond), false);
});

test("静止時の見た目は，操作の順番によらず配置だけで決まる", () => {
  for (const gap of [SETTINGS.mergeDistance - 2, SETTINGS.mergeDistance + 12]) {
    const approached = createPair();
    setGap(approached.card, approached.ball, 200);
    approached.bond.settle(SETTINGS);
    setGap(approached.card, approached.ball, gap);
    runUntilRest(approached.bond);

    const pulled = createPair();
    setGap(pulled.card, pulled.ball, 2);
    pulled.bond.settle(SETTINGS);
    setGap(pulled.card, pulled.ball, gap);
    runUntilRest(pulled.bond);
    assert.equal(isVisible(approached.bond), isVisible(pulled.bond), `間隔 ${gap}px`);
  }
});

test("糸は向かい合う輪郭の点から伸び，中央で出会う", () => {
  const { card, ball, bond } = createPair();
  setGap(card, ball, 20);
  bond.settle(SETTINGS);
  const fromCard = createStrand();
  const fromBall = createStrand();
  bond.writeStrands(SETTINGS, fromCard, fromBall);
  const middle = card.centerX + CARD_HALF_WIDTH + 10;
  assert.ok(Math.abs(fromCard.endX - middle) < 1e-9);
  assert.ok(Math.abs(fromBall.endX - middle) < 1e-9);
  assert.ok(Math.abs(fromCard.endY - 200) < 1e-9);
});

test("混ざりやすさが0の図形とは糸を結ばない", () => {
  const { card, ball, bond } = createPair();
  ball.blend = 0;
  setGap(card, ball, 5);
  runUntilRest(bond);
  assert.equal(isVisible(bond), false);
});

test("縦配置・斜め配置・重なり状態でも破綻しない", () => {
  const a: FluidShape = { centerX: 100, centerY: 100, halfWidth: 40, halfHeight: 40, radius: 40, blend: 1 };
  const b: FluidShape = { centerX: 100, centerY: 196, halfWidth: 40, halfHeight: 40, radius: 40, blend: 1 };
  const vertical = new Bond(a, b);
  vertical.settle(SETTINGS);
  const s1 = createStrand();
  const s2 = createStrand();
  assert.equal(vertical.writeStrands(SETTINGS, s1, s2), true);
  assert.ok(Math.abs(s1.endX - 100) < 1e-9);
  assert.ok(Math.abs(s1.endY - 148) < 1e-9);

  // 完全に重なった状態では糸を出さない．
  b.centerY = 100;
  vertical.settle(SETTINGS);
  assert.equal(vertical.writeStrands(SETTINGS, s1, s2), false);
});
