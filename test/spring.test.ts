import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeStepCoefficients,
  createStepCoefficients,
  fromPhysicalSpring,
  SPRING_PRESETS,
  toPhysicalSpring,
  type SpringConfig,
} from "../src/core/springSolver.js";
import { SpringValue } from "../src/core/springValue.js";

interface SpringState {
  offset: number;
  velocity: number;
}

const START: SpringState = { offset: -200, velocity: 900 };
const DURATION_SECONDS = 0.5;
const CONFIGS: SpringConfig[] = [
  { response: 0.4, dampingRatio: 0.3 },
  { response: 0.4, dampingRatio: 0.82 },
  { response: 0.4, dampingRatio: 1 },
  { response: 0.4, dampingRatio: 1.00001 },
  { response: 0.4, dampingRatio: 1.8 },
];

function runExact(config: SpringConfig, stepCount: number): SpringState {
  const k = createStepCoefficients();
  computeStepCoefficients(config, DURATION_SECONDS / stepCount, k);
  let { offset, velocity } = START;
  for (let step = 0; step < stepCount; step++) {
    const nextOffset = k.offsetFromOffset * offset + k.offsetFromVelocity * velocity;
    velocity = k.velocityFromOffset * offset + k.velocityFromVelocity * velocity;
    offset = nextOffset;
  }
  return { offset, velocity };
}

/** 実装とは別の方法（4次のルンゲ＝クッタ法，細かい刻み）で求めた参照値． */
function runReference(config: SpringConfig): SpringState {
  const stepCount = 20_000;
  const h = DURATION_SECONDS / stepCount;
  const omega = (2 * Math.PI) / config.response;
  const accelerate = (x: number, v: number): number =>
    -omega * omega * x - 2 * config.dampingRatio * omega * v;
  let { offset: x, velocity: v } = START;
  for (let step = 0; step < stepCount; step++) {
    const x1 = v;
    const v1 = accelerate(x, v);
    const x2 = v + (h / 2) * v1;
    const v2 = accelerate(x + (h / 2) * x1, v + (h / 2) * v1);
    const x3 = v + (h / 2) * v2;
    const v3 = accelerate(x + (h / 2) * x2, v + (h / 2) * v2);
    const x4 = v + h * v3;
    const v4 = accelerate(x + h * x3, v + h * v3);
    x += (h / 6) * (x1 + 2 * x2 + 2 * x3 + x4);
    v += (h / 6) * (v1 + 2 * v2 + 2 * v3 + v4);
  }
  return { offset: x, velocity: v };
}

function assertClose(actual: number, expected: number, tolerance: number, label: string): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} と ${expected} の差が ${tolerance} を超えています`,
  );
}

test("独立した数値計算の結果と一致する", () => {
  for (const config of CONFIGS) {
    const reference = runReference(config);
    const actual = runExact(config, 30);
    assertClose(actual.offset, reference.offset, 1e-3, `位置 ζ=${config.dampingRatio}`);
    assertClose(actual.velocity, reference.velocity, 1e-1, `速度 ζ=${config.dampingRatio}`);
  }
});

test("60Hz，120Hz，不規則な刻みで同じ軌道になる", () => {
  for (const config of CONFIGS) {
    const at60 = runExact(config, 30);
    const at120 = runExact(config, 60);
    const atOnce = runExact(config, 1);
    assertClose(at60.offset, at120.offset, 1e-8, "60Hzと120Hz");
    assertClose(at60.offset, atOnce.offset, 1e-8, "60Hzと1回");
  }
});

test("途中で目標を変えても位置と速度が途切れない", () => {
  const value = new SpringValue(0, { response: 0.4, dampingRatio: 0.8 });
  value.target = 300;
  for (let frame = 0; frame < 8; frame++) {
    value.step(1 / 60);
  }
  const positionBefore = value.current;
  const velocityBefore = value.velocity;
  assert.ok(velocityBefore > 100, "目標を変える時点で動いている必要があります");

  value.target = -100;
  const tinyStep = 1e-5;
  value.step(tinyStep);
  assertClose(value.velocity, velocityBefore, Math.abs(velocityBefore) * 0.01, "速度");
  assertClose(value.current, positionBefore + velocityBefore * tinyStep, 1e-4, "位置");
});

test("収まったら目標の値にそろい，静止を報告する", () => {
  const value = new SpringValue(0);
  value.target = 120;
  let frameCount = 0;
  while (value.step(1 / 60)) {
    frameCount++;
    assert.ok(frameCount < 600, "10秒たっても静止しません");
  }
  assert.equal(value.current, 120);
  assert.equal(value.velocity, 0);
});

test("不正な設定を受け付けない", () => {
  assert.throws(() => new SpringValue(0, { response: 0 }), RangeError);
  assert.throws(() => new SpringValue(0, { dampingRatio: Number.NaN }), RangeError);
});

test("極端に硬いばねと長いフレームでも，値があふれない", () => {
  for (const config of [
    { response: 0.001, dampingRatio: 3 },
    { response: 0.001, dampingRatio: 0.01 },
    { response: 0.02, dampingRatio: 400 },
  ]) {
    const value = new SpringValue(500, config);
    value.target = 0;
    for (let frame = 0; frame < 30; frame++) {
      value.step(0.064);
      assert.ok(Number.isFinite(value.current) && Number.isFinite(value.velocity));
      assert.ok(Math.abs(value.current) <= 500, `${value.current}`);
    }
  }
});

test("臨界減衰のばねで，指数的に減速する滑りを正確に表せる", () => {
  const glideSeconds = 0.25;
  const startVelocity = 1400;
  const value = new SpringValue(0, { response: 2 * Math.PI * glideSeconds, dampingRatio: 1 });
  value.velocity = startVelocity;
  value.target = startVelocity * glideSeconds;
  for (let frame = 1; frame <= 40; frame++) {
    value.step(1 / 60);
    const decay = Math.exp(-frame / 60 / glideSeconds);
    assertClose(value.current, startVelocity * glideSeconds * (1 - decay), 1e-6, "位置");
    assertClose(value.velocity, startVelocity * decay, 1e-6, "速度");
  }
});

test("臨界減衰付近や巨大 zeta でも有限値で安定する", () => {
  for (const config of [
    { response: 0.4, dampingRatio: 0.9999999 },
    { response: 0.4, dampingRatio: 1.0000001 },
    { response: 0.4, dampingRatio: 1e160 },
  ]) {
    const value = new SpringValue(100, config);
    value.target = 0;
    for (let frame = 0; frame < 10; frame++) {
      value.step(1 / 60);
      assert.ok(Number.isFinite(value.current) && Number.isFinite(value.velocity));
    }
  }
});

test("SpringValue は非有限の初期値・jumpTo を拒否する", () => {
  assert.throws(() => new SpringValue(Number.NaN), RangeError);
  assert.throws(() => new SpringValue(Infinity), RangeError);
  const value = new SpringValue(0);
  assert.throws(() => value.jumpTo(Number.NaN), RangeError);
});

test("SPRING_PRESETS と物理ばね変換ヘルパーが正確に往復できる", () => {
  for (const preset of Object.values(SPRING_PRESETS)) {
    const value = new SpringValue(0, preset);
    value.target = 100;
    assert.equal(value.step(1 / 60), true);
    assert.ok(Number.isFinite(value.current));
  }
  const source: SpringConfig = { response: 0.35, dampingRatio: 0.75 };
  const physical = toPhysicalSpring(source, 2);
  const roundTrip = fromPhysicalSpring(physical);
  assertClose(roundTrip.response, source.response, 1e-9, "response");
  assertClose(roundTrip.dampingRatio, source.dampingRatio, 1e-9, "dampingRatio");

  assert.throws(() => fromPhysicalSpring({ stiffness: 0, damping: 10 }), RangeError);
  assert.throws(() => fromPhysicalSpring({ stiffness: 100, damping: -1 }), RangeError);
  assert.throws(() => toPhysicalSpring(source, Number.NaN), RangeError);
});
