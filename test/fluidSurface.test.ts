import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { type FluidShape } from "../src/fluid/field.js";
import { FluidSurface } from "../src/fluid/fluidSurface.js";
import { reducedMotion } from "./fakeBrowser.js";

interface ClearRectCall {
  x: number;
  y: number;
  width: number;
  height: number;
}

function createMockCanvas(): {
  canvas: HTMLCanvasElement;
  clearCalls: ClearRectCall[];
  transforms: number[][];
  state: { width: number; height: number; fillCount: number; fillStyle: string };
} {
  const clearCalls: ClearRectCall[] = [];
  const transforms: number[][] = [];
  const state = { width: 0, height: 0, fillCount: 0, fillStyle: "" };
  const context = {
    set fillStyle(value: string) {
      state.fillStyle = value;
    },
    get fillStyle() {
      return state.fillStyle;
    },
    clearRect(x: number, y: number, width: number, height: number): void {
      clearCalls.push({ x, y, width, height });
    },
    setTransform(...args: number[]): void {
      transforms.push(args);
    },
    beginPath(): void {},
    moveTo(): void {},
    lineTo(): void {},
    bezierCurveTo(): void {},
    closePath(): void {},
    fill(): void {
      state.fillCount++;
    },
  };
  const canvas = {
    get width() {
      return state.width;
    },
    set width(value: number) {
      state.width = value;
    },
    get height() {
      return state.height;
    },
    set height(value: number) {
      state.height = value;
    },
    getContext(kind: string) {
      return kind === "2d" ? context : null;
    },
  } as unknown as HTMLCanvasElement;
  return { canvas, clearCalls, transforms, state };
}

function shapeAt(x: number, y: number): FluidShape {
  return { centerX: x, centerY: y, halfWidth: 30, halfHeight: 30, radius: 30, blend: 1 };
}

afterEach(() => {
  reducedMotion.matches = false;
});

test("Canvas 2D を取得できない場合は例外を投げる", () => {
  const broken = { getContext: () => null } as unknown as HTMLCanvasElement;
  assert.throws(() => new FluidSurface(broken));
});

test("空シーンの draw で clearRect に非有限値を渡さない", () => {
  const { canvas, clearCalls, state } = createMockCanvas();
  const surface = new FluidSurface(canvas);
  surface.resize(300, 200, 1);
  surface.draw();
  assert.equal(state.fillCount, 0);
  for (const call of clearCalls) {
    assert.ok(
      Number.isFinite(call.x) &&
        Number.isFinite(call.y) &&
        Number.isFinite(call.width) &&
        Number.isFinite(call.height),
    );
  }
});

test("addShape の重複登録・自己結合を防ぎ，removeShape で状態をきれいに保つ", () => {
  const { canvas, state } = createMockCanvas();
  const surface = new FluidSurface(canvas, { mergeDistance: 30, fill: "#224466" });
  const a = shapeAt(100, 100);
  const b = shapeAt(175, 100);
  const ghost = shapeAt(140, 100);
  surface.resize(400, 300, 1);
  surface.addShape(a, [a, ghost]);
  surface.addShape(a);
  surface.addShape(b, [a, a, b, ghost]);
  surface.settle();
  surface.draw();
  assert.equal(state.fillStyle, "#224466");
  assert.equal(state.fillCount, 1);
  surface.removeShape(a);
  surface.removeShape(b);
  surface.draw();
  assert.equal(state.fillCount, 1);
});

test("resize と configure の NaN・負値・0 サイズを安全に処理する", () => {
  const { canvas, transforms, state } = createMockCanvas();
  const surface = new FluidSurface(canvas);
  surface.configure({ mergeDistance: Number.NaN, stretch: Number.NaN, cellSize: Number.NaN });
  surface.resize(Number.NaN, 200, 2);
  assert.equal(state.width, 0);
  surface.resize(200, 100, Number.NaN);
  assert.equal(state.width, 200);
  assert.equal(state.height, 100);
  assert.deepEqual(transforms.at(-1), [1, 0, 0, 1, 0, 0]);
  surface.resize(-50, 0, 4);
  assert.equal(state.width, 0);
  assert.equal(state.height, 0);
  assert.deepEqual(transforms.at(-1), [2, 0, 0, 2, 0, 0]);
  surface.draw();
});

test("dispose で Canvas を消去し，破棄後の操作を無視する", () => {
  const { canvas, clearCalls, state } = createMockCanvas();
  const surface = new FluidSurface(canvas);
  surface.resize(300, 200, 1);
  surface.addShape(shapeAt(100, 100));
  surface.draw();
  assert.equal(state.fillCount, 1);
  surface.dispose();
  assert.equal(surface.isDisposed, true);
  assert.deepEqual(clearCalls.at(-1), { x: 0, y: 0, width: 300, height: 200 });
  surface.addShape(shapeAt(120, 100));
  assert.equal(surface.step(1 / 60), false);
  surface.resize(500, 500, 2);
  surface.draw();
  assert.equal(state.width, 300);
  assert.equal(state.fillCount, 1);
});

test("prefersReducedMotion 有効時は step が即時静止し，無効化オプションも効く", () => {
  const { canvas } = createMockCanvas();
  const surface = new FluidSurface(canvas, { mergeDistance: 24 });
  const a = shapeAt(100, 100);
  const b = shapeAt(200, 100);
  surface.addShape(a);
  surface.addShape(b);
  surface.settle();
  // 近づけて糸の伸縮アニメーションを誘発させる．
  b.centerX = 175;
  reducedMotion.matches = true;
  assert.equal(surface.step(1 / 60), false);

  surface.configure({ respectReducedMotion: false });
  b.centerX = 240;
  // 縮んで切れるアニメーションが動くため true が返る．
  assert.equal(surface.step(1 / 60), true);
  surface.settle();
  b.centerX = 175;
  assert.equal(surface.step(1 / 60), true);
});
