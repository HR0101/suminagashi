// Canvas 1枚に，登録した図形を液体としてまとめて描く．要素やイベントには関わらない．

import { prefersReducedMotion } from "../core/motionPreference.js";
import { Bond, type BondSettings } from "./bond.js";
import { traceContour, type ContourBounds } from "./contour.js";
import { createStrand, type FluidScene, type FluidShape } from "./field.js";

export interface FluidOptions {
  /** 図形どうしの間隔がこの値（px）を下回ると，液体としてつながる．既定は24． */
  mergeDistance?: number | undefined;
  /** つながる間隔の何倍まで伸びてからちぎれるか．1なら伸びずに離れる．既定は2.8． */
  stretch?: number | undefined;
  /** 輪郭を求める格子の幅（px）．小さいほど細い部分を拾えるが，計算が増える．既定は6． */
  cellSize?: number | undefined;
  /** 液体の色．CanvasのfillStyleに渡せる値． */
  fill?: string | undefined;
  /** OSの「動きを減らす」設定に従い，糸の伸縮を省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

const DEFAULT_MERGE_DISTANCE = 24;
const DEFAULT_STRETCH = 2.8;
const DEFAULT_CELL_SIZE = 6;
const DEFAULT_FILL = "#14181c";
const MIN_STRETCH = 1;
const MIN_CELL_SIZE = 2;
const MAX_PIXEL_RATIO = 2;
// アンチエイリアスのにじみを消し残さないための余白．
const CLEAR_MARGIN = 2;
// 本体どうしは，つながる間隔の半分まで近づくと面で混ざる．それより遠い間は糸だけで結ぶ．
// 混ぜ合わせの幅の1/3が，面で混ざり始める間隔になる．
const BLEND_RANGE_PER_MERGE_DISTANCE = 1.5;
const EMPTY_BOUNDS: Readonly<ContourBounds> = { left: 0, top: 0, right: 0, bottom: 0 };

function sanitizeNumber(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function hasDrawableBounds(bounds: ContourBounds): boolean {
  return (
    Number.isFinite(bounds.left) &&
    Number.isFinite(bounds.top) &&
    Number.isFinite(bounds.right) &&
    Number.isFinite(bounds.bottom) &&
    bounds.right > bounds.left &&
    bounds.bottom > bounds.top
  );
}

export class FluidSurface {
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  #cellSize = DEFAULT_CELL_SIZE;
  #fill = DEFAULT_FILL;
  #respectsReducedMotion = true;
  #isDisposed = false;
  readonly #scene: FluidScene = { shapes: [], strands: [], strandCount: 0, blendRange: 0 };
  readonly #bondSettings: BondSettings = { mergeDistance: 0, tearDistance: 0 };
  #bonds: Bond[] = [];
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  /** 直前に描いた範囲．次に描く前に，ここだけを消す． */
  #drawn: ContourBounds = { ...EMPTY_BOUNDS };

  constructor(canvas: HTMLCanvasElement, options: FluidOptions = {}) {
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，液体を描けません");
    }
    this.#canvas = canvas;
    this.#context = context;
    this.configure(options);
  }

  /** 破棄したかどうか．破棄したあとの操作は無視される． */
  get isDisposed(): boolean {
    return this.#isDisposed;
  }

  /** 設定を変える．省いた項目は既定値になる． */
  configure({
    mergeDistance = DEFAULT_MERGE_DISTANCE,
    stretch = DEFAULT_STRETCH,
    cellSize = DEFAULT_CELL_SIZE,
    fill = DEFAULT_FILL,
    respectReducedMotion = true,
  }: FluidOptions): void {
    const distance = Math.max(sanitizeNumber(mergeDistance, DEFAULT_MERGE_DISTANCE), 0);
    const stretchRatio = Math.max(sanitizeNumber(stretch, DEFAULT_STRETCH), MIN_STRETCH);
    this.#bondSettings.mergeDistance = distance;
    this.#bondSettings.tearDistance = distance * stretchRatio;
    this.#scene.blendRange = distance * BLEND_RANGE_PER_MERGE_DISTANCE;
    this.#cellSize = Math.max(sanitizeNumber(cellSize, DEFAULT_CELL_SIZE), MIN_CELL_SIZE);
    this.#fill = fill;
    this.#respectsReducedMotion = respectReducedMotion;
  }

  /** 図形を加え，partners の図形と糸で結ばれるようにする． */
  addShape(shape: FluidShape, partners: readonly FluidShape[] = this.#scene.shapes): void {
    if (this.#isDisposed || this.#scene.shapes.includes(shape)) {
      return;
    }
    const addedPartners = new Set<FluidShape>();
    for (const partner of partners) {
      if (
        partner === shape ||
        addedPartners.has(partner) ||
        !this.#scene.shapes.includes(partner)
      ) {
        continue;
      }
      addedPartners.add(partner);
      this.#bonds.push(new Bond(partner, shape));
      this.#scene.strands.push(createStrand(), createStrand());
    }
    this.#scene.shapes.push(shape);
  }

  removeShape(shape: FluidShape): void {
    if (this.#isDisposed) {
      return;
    }
    const scene = this.#scene;
    scene.shapes = scene.shapes.filter((other) => other !== shape);
    this.#bonds = this.#bonds.filter((bond) => bond.shapeA !== shape && bond.shapeB !== shape);
    scene.strands.length = this.#bonds.length * 2;
  }

  /** 糸の伸び縮みを進める．まだ動いている場合は true を返す． */
  step(deltaSeconds: number): boolean {
    if (this.#isDisposed) {
      return false;
    }
    if (this.#respectsReducedMotion && prefersReducedMotion()) {
      this.settle();
      return false;
    }
    let isMoving = false;
    for (const bond of this.#bonds) {
      isMoving = bond.step(this.#bondSettings, deltaSeconds) || isMoving;
    }
    return isMoving;
  }

  /** 糸の動きを省き，今の配置で静止したときの状態にする． */
  settle(): void {
    if (this.#isDisposed) {
      return;
    }
    for (const bond of this.#bonds) {
      bond.settle(this.#bondSettings);
    }
  }

  /** 表示サイズ（px）に合わせて描画領域を作り直す．変わっていなければ何もしない． */
  resize(width: number, height: number, pixelRatio: number): void {
    if (this.#isDisposed || !Number.isFinite(width) || !Number.isFinite(height)) {
      return;
    }
    const nextWidth = Math.max(width, 0);
    const nextHeight = Math.max(height, 0);
    const safePixelRatio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
    const ratio = Math.min(Math.max(safePixelRatio, 1), MAX_PIXEL_RATIO);
    if (nextWidth === this.#width && nextHeight === this.#height && ratio === this.#pixelRatio) {
      return;
    }
    this.#width = nextWidth;
    this.#height = nextHeight;
    this.#pixelRatio = ratio;
    this.#canvas.width = Math.round(nextWidth * ratio);
    this.#canvas.height = Math.round(nextHeight * ratio);
    this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#drawn = { ...EMPTY_BOUNDS };
  }

  /** 現在の図形の位置で描き直す． */
  draw(): void {
    if (this.#isDisposed) {
      return;
    }
    const context = this.#context;
    const drawn = this.#drawn;
    if (hasDrawableBounds(drawn)) {
      context.clearRect(
        drawn.left - CLEAR_MARGIN,
        drawn.top - CLEAR_MARGIN,
        drawn.right - drawn.left + CLEAR_MARGIN * 2,
        drawn.bottom - drawn.top + CLEAR_MARGIN * 2,
      );
    }
    if (this.#width <= 0 || this.#height <= 0) {
      Object.assign(drawn, EMPTY_BOUNDS);
      return;
    }
    this.#updateStrands();
    this.#updateBounds();
    if (!hasDrawableBounds(drawn)) {
      return;
    }
    context.beginPath();
    traceContour(this.#scene, this.#cellSize, drawn, context);
    context.fillStyle = this.#fill;
    context.fill();
  }

  /** Canvas を消去し，保持している図形・糸・参照を解放する． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    if (this.#width > 0 && this.#height > 0) {
      this.#context.clearRect(0, 0, this.#width, this.#height);
    }
    this.#scene.shapes.length = 0;
    this.#scene.strands.length = 0;
    this.#scene.strandCount = 0;
    this.#bonds.length = 0;
    this.#drawn = { ...EMPTY_BOUNDS };
  }

  #updateStrands(): void {
    const scene = this.#scene;
    scene.strandCount = 0;
    for (const bond of this.#bonds) {
      const strandA = scene.strands[scene.strandCount]!;
      const strandB = scene.strands[scene.strandCount + 1]!;
      if (bond.writeStrands(this.#bondSettings, strandA, strandB)) {
        scene.strandCount += 2;
      }
    }
  }

  /** 図形とふくらみをすべて含み，Canvasからはみ出しすぎない範囲を求める． */
  #updateBounds(): void {
    const bounds = this.#drawn;
    if (this.#scene.shapes.length === 0) {
      Object.assign(bounds, EMPTY_BOUNDS);
      return;
    }
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const { centerX, centerY, halfWidth, halfHeight } of this.#scene.shapes) {
      if (
        !Number.isFinite(centerX) ||
        !Number.isFinite(centerY) ||
        !Number.isFinite(halfWidth) ||
        !Number.isFinite(halfHeight)
      ) {
        continue;
      }
      left = Math.min(left, centerX - halfWidth);
      top = Math.min(top, centerY - halfHeight);
      right = Math.max(right, centerX + halfWidth);
      bottom = Math.max(bottom, centerY + halfHeight);
    }
    if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
      Object.assign(bounds, EMPTY_BOUNDS);
      return;
    }
    const margin = this.#scene.blendRange / 2 + this.#cellSize;
    bounds.left = Math.max(left, 0) - margin;
    bounds.top = Math.max(top, 0) - margin;
    // 図形がすべて画面の外にある場合は，幅や高さが負の空の範囲になり，何も描かれない．
    bounds.right = Math.min(right, this.#width) + margin;
    bounds.bottom = Math.min(bottom, this.#height) + margin;
  }
}
