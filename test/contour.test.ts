import assert from "node:assert/strict";
import { test } from "node:test";
import { Bond } from "../src/fluid/bond.js";
import { traceContour, type ContourBounds, type PathSink } from "../src/fluid/contour.js";
import {
  createStrand,
  prepareStrand,
  sampleField,
  type FieldSample,
  type FluidScene,
  type FluidShape,
  type FluidStrand,
} from "../src/fluid/field.js";

interface Point {
  x: number;
  y: number;
}

const BOUNDS: ContourBounds = { left: 0, top: 0, right: 600, bottom: 500 };
// 1本の曲線が長くなるため，面積を測れる細かさで分割する．
const CURVE_SAMPLES = 48;
const CELL_SIZE = 6;
const BLEND_RANGE = 48;
// 3次のなめらかな最小値では，幅の1/3が面でつながり始める間隔になる．
const FULL_REACH = Infinity;
const TOUCH_GAP = BLEND_RANGE / 3;

/** 書き出された曲線を細かい点列に直し，形を数値で確かめられるようにする． */
class RecordingSink implements PathSink {
  readonly loops: Point[][] = [];
  closedCount = 0;
  private last: Point = { x: 0, y: 0 };

  moveTo(x: number, y: number): void {
    this.last = { x, y };
    this.loops.push([this.last]);
  }

  lineTo(x: number, y: number): void {
    const from = this.last;
    this.addSamples((t) => ({ x: from.x + (x - from.x) * t, y: from.y + (y - from.y) * t }));
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    const from = this.last;
    this.addSamples((t) => {
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      return {
        x: a * from.x + b * x1 + c * x2 + d * x,
        y: a * from.y + b * y1 + c * y2 + d * y,
      };
    });
  }

  closePath(): void {
    this.closedCount++;
  }

  private addSamples(evaluate: (t: number) => Point): void {
    for (let index = 1; index <= CURVE_SAMPLES; index++) {
      this.last = evaluate(index / CURVE_SAMPLES);
      this.loops.at(-1)!.push(this.last);
    }
  }
}

function roundedBox(
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
): FluidShape {
  return { centerX, centerY, halfWidth, halfHeight, radius, blend: 1 };
}

function createScene(shapes: FluidShape[], strands: FluidStrand[] = []): FluidScene {
  return { shapes, strands, strandCount: strands.length, blendRange: BLEND_RANGE };
}

function trace(scene: FluidScene): RecordingSink {
  const sink = new RecordingSink();
  traceContour(scene, CELL_SIZE, BOUNDS, sink);
  return sink;
}

function measureArea(loop: Point[]): number {
  let doubled = 0;
  for (let index = 0; index < loop.length; index++) {
    const from = loop[index]!;
    const to = loop[(index + 1) % loop.length]!;
    doubled += from.x * to.y - to.x * from.y;
  }
  return doubled / 2;
}

function measureLargestError(sink: RecordingSink, scene: FluidScene): number {
  const sample: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  let largest = 0;
  for (const point of sink.loops.flat()) {
    sampleField(scene, point.x, point.y, FULL_REACH, sample);
    largest = Math.max(largest, Math.abs(sample.distance));
  }
  return largest;
}

/**
 * 輪郭までの実際の長さ（px）を，周囲を少しずつ広げながら探して測る．
 * 混ざり合う場所では式の値が実際の長さより小さくなるため，式の値だけではずれを見落とす．
 */
function measureTrueOffset(scene: FluidScene, { x, y }: Point): number {
  const directionCount = 32;
  const step = 0.05;
  const limit = 8;
  const sample: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  sampleField(scene, x, y, FULL_REACH, sample);
  const isInside = sample.distance < 0;
  for (let radius = step; radius < limit; radius += step) {
    for (let index = 0; index < directionCount; index++) {
      const angle = (index / directionCount) * Math.PI * 2;
      const sampleX = x + Math.cos(angle) * radius;
      const sampleY = y + Math.sin(angle) * radius;
      sampleField(scene, sampleX, sampleY, FULL_REACH, sample);
      if (sample.distance < 0 !== isInside) {
        return radius;
      }
    }
  }
  return limit;
}

/** 図形どうしを結ぶ糸まで含めて，静止したときの液体を作る． */
function createBondedScene(shapes: FluidShape[]): FluidScene {
  const settings = { mergeDistance: 26, tearDistance: 72 };
  const strands: FluidStrand[] = [];
  shapes.forEach((shape, index) => {
    for (const other of shapes.slice(index + 1)) {
      const bond = new Bond(shape, other);
      const pair = [createStrand(), createStrand()] as const;
      bond.settle(settings);
      if (bond.writeStrands(settings, ...pair)) {
        strands.push(...pair);
      }
    }
  });
  return { shapes, strands, strandCount: strands.length, blendRange: 39 };
}

test("単独の角丸四角形を，輪郭のずれ0.1px以内で描く", () => {
  // 格子とそろわない位置を少しずつ変えて確かめる．
  for (let shift = 0; shift < 8; shift += 0.73) {
    const scene = createScene([roundedBox(300 + shift, 200 - shift * 0.6, 140.3, 80.7, 28)]);
    const sink = trace(scene);
    assert.equal(sink.loops.length, 1);
    assert.equal(sink.closedCount, 1);
    const error = measureLargestError(sink, scene);
    assert.ok(error < 0.1, `ずれ ${error.toFixed(3)}px（移動量 ${shift}）`);
  }
});

test("円の面積が理論値と0.1%以内で一致する", () => {
  const radius = 32;
  const sink = trace(createScene([roundedBox(203.4, 151.9, radius, radius, radius)]));
  const area = Math.abs(measureArea(sink.loops[0]!));
  const expected = Math.PI * radius * radius;
  assert.ok(Math.abs(area / expected - 1) < 0.001, `面積 ${area}，理論値 ${expected}`);
});

test("指定した間隔を境に，つながる／離れるが切り替わる", () => {
  const halfWidth = 50;
  const traceWithGap = (gap: number): RecordingSink =>
    trace(
      createScene([
        roundedBox(200, 200, halfWidth, 40, 12),
        roundedBox(200 + halfWidth * 2 + gap, 200, halfWidth, 40, 12),
      ]),
    );
  assert.equal(traceWithGap(TOUCH_GAP - 2).loops.length, 1, "近いときは1つの輪郭");
  assert.equal(traceWithGap(TOUCH_GAP + 2).loops.length, 2, "遠いときは2つの輪郭");
});

test("3つ以上の図形も1つにまとまる", () => {
  const scene = createScene([
    roundedBox(200, 200, 30, 30, 30),
    roundedBox(270, 200, 30, 30, 30),
    roundedBox(235, 255, 30, 30, 30),
    roundedBox(340, 200, 30, 30, 30),
  ]);
  const sink = trace(scene);
  assert.ok(measureLargestError(sink, scene) < 0.35);
  const outlines = sink.loops.filter((loop) => measureArea(loop) * measureArea(sink.loops[0]!) > 0);
  assert.equal(outlines.length, 1);
});

test("輪になった図形の穴は，外側と逆向きの輪郭になる", () => {
  const count = 8;
  const shapes = Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    return roundedBox(300 + Math.cos(angle) * 100, 200 + Math.sin(angle) * 100, 34, 34, 34);
  });
  const sink = trace(createScene(shapes));
  assert.equal(sink.loops.length, 2);
  const areas = sink.loops.map(measureArea);
  assert.ok(areas[0]! * areas[1]! < 0, "塗りつぶしたときに穴が残る向きが必要です");
});

test("勾配が数値微分と一致する", () => {
  const strand: FluidStrand = {
    ...createStrand(),
    startX: 250,
    startY: 190,
    endX: 290,
    endY: 212,
    startRadius: 16,
    endRadius: 5,
    blend: 0.6,
  };
  prepareStrand(strand);
  const scene = createScene(
    [roundedBox(200, 200, 60, 40, 20), roundedBox(300, 220, 30, 30, 30)],
    [strand],
  );
  const center: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  const shifted: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  const h = 1e-5;
  for (const [x, y] of [
    [265.3, 207.1],
    [262.2, 231.4],
    [145.2, 166.3],
    [281.7, 190.4],
    [272.5, 191.2],
    [268.1, 214.6],
  ] as const) {
    sampleField(scene, x, y, FULL_REACH, center);
    sampleField(scene, x + h, y, FULL_REACH, shifted);
    assert.ok(Math.abs((shifted.distance - center.distance) / h - center.gradientX) < 1e-3);
    sampleField(scene, x, y + h, FULL_REACH, shifted);
    assert.ok(Math.abs((shifted.distance - center.distance) / h - center.gradientY) < 1e-3);
  }
});

test("図形がない，または描画範囲の外にあっても失敗しない", () => {
  assert.equal(trace(createScene([])).loops.length, 0);
  assert.equal(trace(createScene([roundedBox(-900, -900, 30, 30, 30)])).loops.length, 0);
  const clipped = trace(createScene([roundedBox(0, 200, 60, 60, 20)]));
  assert.equal(clipped.loops.length, clipped.closedCount);
  for (const point of clipped.loops.flat()) {
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
  }
});

test("格子1マスより狭いくぼみの先端も，0.2px以内で描く", () => {
  // 直線で結んでいたころに，先端が約2.65px切り落とされていた配置．
  const scene = createBondedScene([
    roundedBox(327.52, 362.15, 43.42, 63.1, 21.74),
    roundedBox(202.38, 265.16, 22.57, 44.1, 12.73),
    roundedBox(309.44, 243.94, 71.01, 60.64, 26.66),
  ]);
  const sink = trace(scene);
  const largest = Math.max(...sink.loops.flat().map((point) => measureTrueOffset(scene, point)));
  assert.ok(largest < 0.2, `ずれ ${largest.toFixed(2)}px`);
});

test("非有限の cellSize や bounds を渡しても安全に無視する", () => {
  const scene = createScene([roundedBox(200, 200, 40, 40, 12)]);
  const sink = new RecordingSink();
  traceContour(scene, 0, BOUNDS, sink);
  traceContour(scene, Number.NaN, BOUNDS, sink);
  traceContour(scene, CELL_SIZE, { left: Number.NaN, top: 0, right: 100, bottom: 100 }, sink);
  assert.equal(sink.loops.length, 0);
});

test("512 頂点を超える大きな輪郭でもバッファ拡張して正確に描く", () => {
  const radius = 180;
  const sink = trace(createScene([roundedBox(300, 250, radius, radius, radius)]));
  assert.equal(sink.loops.length, 1);
  assert.equal(sink.closedCount, 1);
  const area = Math.abs(measureArea(sink.loops[0]!));
  const expected = Math.PI * radius * radius;
  assert.ok(Math.abs(area / expected - 1) < 0.002);
});
