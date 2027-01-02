import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { type FluidShape } from "../src/fluid/field.js";
import { FluidSurface } from "../src/fluid/fluidSurface.js";
import { reducedMotion, reportedErrors } from "./fakeBrowser.js";

interface ClearRectCall {
  x: number;
  y: number;
  width: number;
  height: number;
}

function createMockCanvas({ onPoint }: { onPoint?: (x: number, y: number) => void } = {}): {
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
    moveTo(x: number, y: number): void {
      onPoint?.(x, y);
    },
    lineTo(x: number, y: number): void {
      onPoint?.(x, y);
    },
    bezierCurveTo(...values: number[]): void {
      onPoint?.(values[4]!, values[5]!);
    },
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

test("hasShape・bond・unbond・isBonded・clear と onMerge・onTear が動作する", () => {
  const { canvas } = createMockCanvas();
  const events: string[] = [];
  const surface = new FluidSurface(canvas, {
    mergeDistance: 24,
    respectReducedMotion: false,
    onMerge: () => events.push("merge"),
    onTear: () => events.push("tear"),
  });
  const a = shapeAt(100, 100);
  const b = shapeAt(250, 100);
  surface.addShape(a, []);
  surface.addShape(b, []);
  assert.equal(surface.hasShape(a), true);
  assert.equal(surface.isBonded(a, b), false);

  surface.bond(a, b);
  surface.settle();
  assert.equal(surface.isBonded(a, b), false);
  b.centerX = 175;
  surface.step(1 / 60);
  assert.equal(surface.isBonded(a, b), true);
  assert.deepEqual(events, ["merge"]);

  b.centerX = 350;
  surface.step(1 / 60);
  assert.equal(surface.isBonded(a, b), false);
  assert.deepEqual(events, ["merge", "tear"]);

  surface.unbond(a, b);
  assert.equal(surface.isBonded(a, b), false);
  surface.clear();
  assert.equal(surface.hasShape(a), false);
});

test("疎配置クラスタ分割・カスタム renderPath・maxPixelRatio・CanvasGradient fill が動作する", () => {
  const { canvas, transforms, state } = createMockCanvas();
  let customCalled = 0;
  const fakeGradient = { addColorStop() {} } as unknown as CanvasGradient;
  const surface = new FluidSurface(canvas, {
    mergeDistance: 20,
    maxPixelRatio: 3,
    fill: fakeGradient,
    renderPath(ctx, trace) {
      customCalled++;
      ctx.beginPath();
      trace();
    },
  });
  surface.resize(1000, 1000, 3);
  assert.deepEqual(transforms.at(-1), [3, 0, 0, 3, 0, 0]);
  // 画面左上と右下に遠く離れた 2 図形を配置し，別クラスタで描けることを確認する．
  surface.addShape(shapeAt(60, 60));
  surface.addShape(shapeAt(940, 940));
  surface.draw();
  assert.equal(customCalled, 1);

  surface.configure({ renderPath: undefined, fill: fakeGradient });
  surface.draw();
  assert.equal(state.fillStyle, fakeGradient as unknown as string);
});

test("OffscreenCanvas 互換オブジェクト・group 分離・動的 cellSize 変更が動作する", () => {
  const { canvas, state } = createMockCanvas();
  const surface = new FluidSurface(canvas as unknown as OffscreenCanvas, {
    mergeDistance: 30,
    cellSize: 8,
    respectReducedMotion: false,
  });
  const groupA: FluidShape = { ...shapeAt(100, 100), group: "a" };
  const groupB: FluidShape = { ...shapeAt(165, 100), group: "b" };
  const groupA2: FluidShape = { ...shapeAt(165, 100), group: "a" };
  surface.resize(400, 300, 1);
  surface.addShape(groupA);
  surface.addShape(groupB);
  surface.addShape(groupA2);
  surface.settle();
  assert.equal(surface.isBonded(groupA, groupB), false);
  assert.equal(surface.isBonded(groupA, groupA2), true);
  surface.configure({ cellSize: 4 });
  surface.draw();
  assert.equal(state.fillCount, 1);
});

test("動きを減らす設定や settle でも，つながりと切れ目を知らせる", () => {
  const { canvas } = createMockCanvas();
  const events: string[] = [];
  const surface = new FluidSurface(canvas, {
    mergeDistance: 24,
    onMerge: () => events.push("merge"),
    onTear: () => events.push("tear"),
  });
  const a = shapeAt(100, 100);
  const b = shapeAt(350, 100);
  surface.addShape(a);
  surface.addShape(b);
  reducedMotion.matches = true;
  surface.step(1 / 60);
  b.centerX = 175;
  surface.step(1 / 60);
  assert.deepEqual(events, ["merge"]);
  b.centerX = 350;
  surface.settle();
  assert.deepEqual(events, ["merge", "tear"]);
});

test("onMerge が例外を投げても，液体の計算は最後まで進む", () => {
  const { canvas } = createMockCanvas();
  const surface = new FluidSurface(canvas, {
    mergeDistance: 24,
    respectReducedMotion: false,
    onMerge: () => {
      throw new Error("登録先の例外");
    },
  });
  const a = shapeAt(100, 100);
  const b = shapeAt(350, 100);
  surface.addShape(a);
  surface.addShape(b);
  surface.step(1 / 60);
  b.centerX = 175;
  const errorCount = reportedErrors.length;
  assert.equal(surface.step(1 / 60), true);
  assert.equal(reportedErrors.length, errorCount + 1);
});

test("描き方を任せた場合は，次の描画で全面を消す", () => {
  const { canvas, clearCalls } = createMockCanvas();
  const surface = new FluidSurface(canvas, { renderPath: (_context, trace) => trace() });
  surface.resize(400, 300, 1);
  const shape = shapeAt(100, 100);
  surface.addShape(shape);
  surface.draw();
  clearCalls.length = 0;
  surface.draw();
  // 影や太い線は図形の外へはみ出すため，図形のまわりだけを消すと跡が残る．
  const cleared = clearCalls[0]!;
  assert.ok(cleared.x <= 0 && cleared.y <= 0);
  assert.ok(cleared.x + cleared.width >= 400 && cleared.y + cleared.height >= 300);
});

test("通知の中で図形を外すと，その図形の糸は進まず，通知も来ない", () => {
  const { canvas } = createMockCanvas();
  const merged: string[] = [];
  const names = new Map<FluidShape, string>();
  const shapes = ["A", "B", "C"].map((name, index) => {
    const shape = shapeAt(100 + index * 300, 100);
    names.set(shape, name);
    return shape;
  });
  const [a, b, c] = shapes as [FluidShape, FluidShape, FluidShape];
  for (const method of ["step", "settle"] as const) {
    merged.length = 0;
    const surface = new FluidSurface(canvas, {
      mergeDistance: 24,
      respectReducedMotion: false,
      onMerge: (shapeA, shapeB) => {
        merged.push(`${names.get(shapeA)}-${names.get(shapeB)}`);
        surface.removeShape(c);
      },
    });
    [a.centerX, b.centerX, c.centerX] = [100, 400, 700];
    for (const shape of shapes) {
      surface.addShape(shape);
    }
    surface.settle();
    [b.centerX, c.centerX] = [175, 250];
    if (method === "step") {
      surface.step(1 / 60);
    } else {
      surface.settle();
    }
    assert.deepEqual(merged, ["A-B"], method);
    assert.equal(surface.hasShape(c), false);
  }
});

test("通知の中で結んだ糸も，同じフレームでつながる", () => {
  const { canvas } = createMockCanvas();
  const a = shapeAt(100, 100);
  const b = shapeAt(400, 100);
  const c = shapeAt(250, 100);
  const surface = new FluidSurface(canvas, {
    mergeDistance: 24,
    respectReducedMotion: false,
    onMerge: (shapeA, shapeB) => {
      if (shapeA === a && shapeB === b) {
        surface.bond(b, c);
      }
    },
  });
  surface.addShape(a, []);
  surface.addShape(b, [a]);
  surface.addShape(c, []);
  surface.settle();
  b.centerX = 175;
  surface.step(1 / 60);
  assert.equal(surface.isBonded(a, b), true);
  assert.equal(surface.isBonded(b, c), true);
});

test("切れた直後の縮んでいく糸を，途中で切り取らずに描く", () => {
  const points: number[] = [];
  const { canvas } = createMockCanvas({
    onPoint: (x) => points.push(x),
  });
  const surface = new FluidSurface(canvas, {
    mergeDistance: 24,
    stretch: 4,
    respectReducedMotion: false,
  });
  const a = shapeAt(100, 100);
  const b = shapeAt(170, 100);
  surface.resize(600, 200, 1);
  surface.addShape(a);
  surface.addShape(b);
  surface.settle();
  // 切れる間隔（96px）のすぐ手前まで伸ばしてから，少しだけ超えさせる．
  b.centerX = 255;
  surface.step(1 / 60);
  assert.equal(surface.isBonded(a, b), true);
  b.centerX = 257;
  surface.step(1 / 60);
  assert.equal(surface.isBonded(a, b), false);
  surface.draw();
  const middle = (a.centerX + b.centerX) / 2;
  const tip = Math.max(...points.filter((x) => x < middle));
  // 1フレームでは，糸の先端は図形どうしの中ほどの近くに残っている．
  assert.ok(tip > middle - 12, `糸の先端: ${tip}（中ほど ${middle}）`);
});

test("図形が遠くへ飛んでも，切れた糸が切れる長さより長く伸びない", () => {
  const points: number[] = [];
  const { canvas } = createMockCanvas({ onPoint: (x) => points.push(x) });
  const surface = new FluidSurface(canvas, { mergeDistance: 24, respectReducedMotion: false });
  const a = shapeAt(100, 100);
  const b = shapeAt(170, 100);
  surface.resize(1600, 200, 1);
  surface.addShape(a);
  surface.addShape(b);
  surface.settle();
  b.centerX = 1400;
  surface.step(1 / 60);
  surface.draw();
  const tearDistance = 24 * 2.8;
  const tip = Math.max(...points.filter((x) => x < 700));
  assert.ok(tip < a.centerX + a.halfWidth + tearDistance, `糸の先端: ${tip}`);
});
