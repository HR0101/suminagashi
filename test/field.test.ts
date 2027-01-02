import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampBlend,
  clampRadius,
  createStrand,
  FAR_DISTANCE,
  fillField,
  prepareStrand,
  sampleField,
  type FieldGrid,
  type FieldSample,
  type FluidScene,
  type FluidShape,
} from "../src/fluid/field.js";

function roundedBox(centerX: number, centerY: number, blend = 1): FluidShape {
  return { centerX, centerY, halfWidth: 30, halfHeight: 30, radius: 12, blend };
}

test("clampBlend は 0〜1 に収め，非有限値を 0 にする", () => {
  assert.equal(clampBlend(-0.5), 0);
  assert.equal(clampBlend(0.4), 0.4);
  assert.equal(clampBlend(2.5), 1);
  assert.equal(clampBlend(Number.NaN), 0);
  assert.equal(clampBlend(Infinity), 0);
});

test("clampRadius は 0 から短辺の半分の範囲に収める", () => {
  const shape: FluidShape = {
    centerX: 0,
    centerY: 0,
    halfWidth: 40,
    halfHeight: 20,
    radius: 99,
    blend: 1,
  };
  assert.equal(clampRadius(shape), 20);
  shape.radius = -10;
  assert.equal(clampRadius(shape), 0);
});

test("prepareStrand は長さが 0 のとき slope と cosine を初期値へ戻す", () => {
  const strand = createStrand();
  strand.startX = 0;
  strand.startY = 0;
  strand.endX = 10;
  strand.endY = 0;
  strand.startRadius = 8;
  strand.endRadius = 2;
  prepareStrand(strand);
  assert.ok(strand.slope !== 0);
  assert.ok(strand.cosine !== 1);

  strand.endX = 0;
  strand.endY = 0;
  prepareStrand(strand);
  assert.equal(strand.length, 0);
  assert.equal(strand.slope, 0);
  assert.equal(strand.cosine, 1);
});

test("blend が 1 を超えても fillField と sampleField の結果が一致する", () => {
  const grid: FieldGrid = { columns: 20, rows: 20, originX: 0, originY: 0, cellSize: 10 };
  const clampedScene: FluidScene = {
    shapes: [roundedBox(80, 100, 1), roundedBox(145, 100, 1)],
    strands: [],
    strandCount: 0,
    blendRange: 48,
  };
  const overflowScene: FluidScene = {
    shapes: [roundedBox(80, 100, 3), roundedBox(145, 100, 3)],
    strands: [],
    strandCount: 0,
    blendRange: 48,
  };
  const clampedField = new Float32Array(grid.columns * grid.rows);
  const overflowField = new Float32Array(grid.columns * grid.rows);
  fillField(clampedField, grid, clampedScene);
  fillField(overflowField, grid, overflowScene);
  assert.deepEqual(overflowField, clampedField);

  const a: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  const b: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  sampleField(clampedScene, 112.5, 100, Infinity, a);
  sampleField(overflowScene, 112.5, 100, Infinity, b);
  assert.equal(b.distance, a.distance);
});

test("NaN 座標の図形が含まれても fillField と sampleField が壊れない", () => {
  const grid: FieldGrid = { columns: 10, rows: 10, originX: 0, originY: 0, cellSize: 10 };
  const scene: FluidScene = {
    shapes: [roundedBox(Number.NaN, 50), roundedBox(50, 50)],
    strands: [],
    strandCount: 0,
    blendRange: 24,
  };
  const field = new Float32Array(grid.columns * grid.rows);
  fillField(field, grid, scene);
  for (const value of field) {
    assert.ok(Number.isFinite(value));
  }
  const out: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  sampleField(scene, 50, 50, Infinity, out);
  assert.ok(out.distance < 0);
  const empty: FluidScene = { shapes: [roundedBox(Number.NaN, 50)], strands: [], strandCount: 0, blendRange: 24 };
  sampleField(empty, 50, 50, Infinity, out);
  assert.equal(out.distance, FAR_DISTANCE);
});

test("fillField の糸距離計算（勾配省略版）が sampleField と一致する", () => {
  const strand = createStrand();
  strand.startX = 40;
  strand.startY = 50;
  strand.endX = 120;
  strand.endY = 70;
  strand.startRadius = 14;
  strand.endRadius = 6;
  strand.blend = 0;
  prepareStrand(strand);
  const scene: FluidScene = {
    shapes: [],
    strands: [strand],
    strandCount: 1,
    blendRange: 24,
  };
  const grid: FieldGrid = { columns: 16, rows: 12, originX: 0, originY: 0, cellSize: 10 };
  const field = new Float32Array(grid.columns * grid.rows);
  fillField(field, grid, scene);
  const out: FieldSample = { distance: 0, gradientX: 0, gradientY: 0 };
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.columns; col++) {
      const x = col * grid.cellSize;
      const y = row * grid.cellSize;
      sampleField(scene, x, y, Infinity, out);
      const gridValue = field[row * grid.columns + col]!;
      if (gridValue < FAR_DISTANCE) {
        assert.ok(Math.abs(gridValue - out.distance) < 1e-4, `${gridValue} vs ${out.distance}`);
      }
    }
  }
});
