// Canvas 1枚に，登録した図形を液体としてまとめて描く．要素やイベントには関わらない．

import { reportTaskError } from "../core/frameLoop.js";
import { prefersReducedMotion } from "../core/motionPreference.js";
import { Bond, type BondSettings } from "./bond.js";
import { traceContour, type ContourBounds } from "./contour.js";
import { createStrand, type FluidScene, type FluidShape } from "./field.js";

export type FluidCanvas = HTMLCanvasElement | OffscreenCanvas;
export type FluidContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface FluidOptions {
  /** 図形どうしの間隔がこの値（px）を下回ると，液体としてつながる．既定は24． */
  mergeDistance?: number | undefined;
  /** つながる間隔の何倍まで伸びてからちぎれるか．1なら伸びずに離れる．既定は2.8． */
  stretch?: number | undefined;
  /** 輪郭を求める格子の幅（px）．小さいほど細い部分を拾えるが，計算が増える．既定は6． */
  cellSize?: number | undefined;
  /** 液体の色．CanvasのfillStyleに渡せる値（文字列・グラデーション・パターン）． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 混ぜ合わせる幅（px）．省くと mergeDistance の 1.5 倍を使う． */
  blendRange?: number | undefined;
  /** つながる間隔を超えたまま止めた糸が，細って切れるまでの時間（秒）．既定は0.7． */
  holdSeconds?: number | undefined;
  /** 描画解像度の最大画素倍率．既定は2． */
  maxPixelRatio?: number | undefined;
  /** 輪郭パス構築後のカスタム描画フック．指定時は既定の fill の代わりに呼ばれる． */
  renderPath?: ((context: FluidContext2D, trace: () => void) => void) | undefined;
  /** 2つの図形が新しく糸でつながったときに呼ばれる． */
  onMerge?: ((shapeA: FluidShape, shapeB: FluidShape) => void) | undefined;
  /** 2つの図形を結んでいた糸が切れたときに呼ばれる． */
  onTear?: ((shapeA: FluidShape, shapeB: FluidShape) => void) | undefined;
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
// 位置や大きさが数値でない図形は，どの組にも入れない．
const NO_GROUP = -1;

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

function isFiniteShape({ centerX, centerY, halfWidth, halfHeight }: FluidShape): boolean {
  return (
    Number.isFinite(centerX) &&
    Number.isFinite(centerY) &&
    Number.isFinite(halfWidth) &&
    Number.isFinite(halfHeight)
  );
}

function isWithinReach(shapeA: FluidShape, shapeB: FluidShape, reach: number): boolean {
  return (
    Math.abs(shapeA.centerX - shapeB.centerX) <= shapeA.halfWidth + shapeB.halfWidth + reach &&
    Math.abs(shapeA.centerY - shapeB.centerY) <= shapeA.halfHeight + shapeB.halfHeight + reach
  );
}

export class FluidSurface {
  readonly #canvas: FluidCanvas;
  readonly #context: FluidContext2D;
  #cellSize = DEFAULT_CELL_SIZE;
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #maxPixelRatio = MAX_PIXEL_RATIO;
  #renderPath: ((context: FluidContext2D, trace: () => void) => void) | undefined;
  #onMerge: ((shapeA: FluidShape, shapeB: FluidShape) => void) | undefined;
  #onTear: ((shapeA: FluidShape, shapeB: FluidShape) => void) | undefined;
  #respectsReducedMotion = true;
  #hasSkipped = false;
  #isDisposed = false;
  readonly #scene: FluidScene = { shapes: [], strands: [], strandCount: 0, blendRange: 0 };
  readonly #bondSettings: BondSettings = { mergeDistance: 0, tearDistance: 0 };
  /** 通知の中で外した糸は飛ばし，加えた糸は同じフレームで進めるため，たどっている間に変えられる Set で持つ． */
  readonly #bonds = new Set<Bond>();
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  /** 直前に描いたクラスタ領域．次に描く前に，ここだけを消す． */
  #drawnRegions: ContourBounds[] = [];
  /** 図形ごとの組の番号．毎フレーム作り直さずに使い回す． */
  #groups = new Int32Array(0);

  constructor(canvas: FluidCanvas, options: FluidOptions = {}) {
    const context = canvas.getContext("2d") as FluidContext2D | null;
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
    blendRange,
    holdSeconds,
    maxPixelRatio = MAX_PIXEL_RATIO,
    renderPath,
    onMerge,
    onTear,
    respectReducedMotion = true,
  }: FluidOptions): void {
    const distance = Math.max(sanitizeNumber(mergeDistance, DEFAULT_MERGE_DISTANCE), 0);
    const stretchRatio = Math.max(sanitizeNumber(stretch, DEFAULT_STRETCH), MIN_STRETCH);
    this.#bondSettings.mergeDistance = distance;
    this.#bondSettings.tearDistance = distance * stretchRatio;
    this.#bondSettings.holdSeconds =
      holdSeconds !== undefined && Number.isFinite(holdSeconds) && holdSeconds > 0
        ? holdSeconds
        : undefined;
    this.#scene.blendRange =
      blendRange !== undefined && Number.isFinite(blendRange)
        ? Math.max(blendRange, 0)
        : distance * BLEND_RANGE_PER_MERGE_DISTANCE;
    this.#cellSize = Math.max(sanitizeNumber(cellSize, DEFAULT_CELL_SIZE), MIN_CELL_SIZE);
    this.#fill = fill;
    this.#maxPixelRatio = Math.max(sanitizeNumber(maxPixelRatio, MAX_PIXEL_RATIO), 1);
    this.#renderPath = renderPath;
    this.#onMerge = onMerge;
    this.#onTear = onTear;
    this.#respectsReducedMotion = respectReducedMotion;
  }

  /** 図形が登録済みかどうかを返す． */
  hasShape(shape: FluidShape): boolean {
    return this.#scene.shapes.includes(shape);
  }

  /** 図形を加え，partners（省略時は同じ group の図形）と糸で結ばれるようにする． */
  addShape(shape: FluidShape, partners?: readonly FluidShape[]): void {
    if (this.#isDisposed || this.#scene.shapes.includes(shape)) {
      return;
    }
    const candidates =
      partners ?? this.#scene.shapes.filter((other) => other.group === shape.group);
    const addedPartners = new Set<FluidShape>();
    for (const partner of candidates) {
      if (
        partner === shape ||
        addedPartners.has(partner) ||
        !this.#scene.shapes.includes(partner)
      ) {
        continue;
      }
      addedPartners.add(partner);
      this.#addBond(partner, shape);
    }
    this.#scene.shapes.push(shape);
  }

  removeShape(shape: FluidShape): void {
    if (this.#isDisposed) {
      return;
    }
    const scene = this.#scene;
    scene.shapes = scene.shapes.filter((other) => other !== shape);
    for (const bond of this.#bonds) {
      if (bond.shapeA === shape || bond.shapeB === shape) {
        this.#removeBond(bond);
      }
    }
  }

  /** 登録済みの2つの図形を動的に糸で結ぶ． */
  bond(shapeA: FluidShape, shapeB: FluidShape): void {
    if (
      this.#isDisposed ||
      shapeA === shapeB ||
      !this.hasShape(shapeA) ||
      !this.hasShape(shapeB) ||
      this.#findBond(shapeA, shapeB)
    ) {
      return;
    }
    this.#addBond(shapeA, shapeB);
  }

  /** 2つの図形を結ぶ糸を解除する． */
  unbond(shapeA: FluidShape, shapeB: FluidShape): void {
    if (this.#isDisposed) {
      return;
    }
    const bond = this.#findBond(shapeA, shapeB);
    if (bond) {
      this.#removeBond(bond);
    }
  }

  /** 2つの図形が現在つながっているかどうかを返す． */
  isBonded(shapeA: FluidShape, shapeB: FluidShape): boolean {
    return this.#findBond(shapeA, shapeB)?.isJoined ?? false;
  }

  /** すべての図形・結合・糸を安全に消去する． */
  clear(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#clearDrawn();
    this.#scene.shapes.length = 0;
    this.#scene.strands.length = 0;
    this.#scene.strandCount = 0;
    this.#bonds.clear();
  }

  /** 糸の伸び縮みを進める．まだ動いている場合は true を返す． */
  step(deltaSeconds: number): boolean {
    if (this.#isDisposed) {
      return false;
    }
    if (this.#respectsReducedMotion && prefersReducedMotion()) {
      this.#hasSkipped = this.settle();
      return false;
    }
    this.#hasSkipped = false;
    let isMoving = false;
    for (const bond of this.#bonds) {
      const wasJoined = bond.isJoined;
      isMoving = bond.step(this.#bondSettings, deltaSeconds) || isMoving;
      this.#notifyJoinChange(bond, wasJoined);
    }
    return isMoving;
  }

  /** 直前の step で，動きを減らす設定のために，糸の伸び縮みを省いたかどうか． */
  get hasSkipped(): boolean {
    return this.#hasSkipped;
  }

  /** 糸の動きを省き，今の配置で静止したときの状態にする．糸の長さが変わった場合は true を返す． */
  settle(): boolean {
    if (this.#isDisposed) {
      return false;
    }
    let hasMoved = false;
    for (const bond of this.#bonds) {
      const wasJoined = bond.isJoined;
      hasMoved = bond.settle(this.#bondSettings) || hasMoved;
      this.#notifyJoinChange(bond, wasJoined);
    }
    return hasMoved;
  }

  /** 表示サイズ（px）に合わせて描画領域を作り直す．変わっていなければ何もしない． */
  resize(width: number, height: number, pixelRatio: number): void {
    if (this.#isDisposed || !Number.isFinite(width) || !Number.isFinite(height)) {
      return;
    }
    const nextWidth = Math.max(width, 0);
    const nextHeight = Math.max(height, 0);
    const safePixelRatio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
    const ratio = Math.min(Math.max(safePixelRatio, 1), this.#maxPixelRatio);
    if (nextWidth === this.#width && nextHeight === this.#height && ratio === this.#pixelRatio) {
      return;
    }
    this.#width = nextWidth;
    this.#height = nextHeight;
    this.#pixelRatio = ratio;
    this.#canvas.width = Math.round(nextWidth * ratio);
    this.#canvas.height = Math.round(nextHeight * ratio);
    this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#drawnRegions = [];
  }

  /** 現在の図形の位置で描き直す． */
  draw(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#clearDrawn();
    if (this.#width <= 0 || this.#height <= 0) {
      return;
    }
    this.#updateStrands();
    const regions = this.#computeRegions();
    // 太い線や影は描画範囲の外へはみ出すため，描き方を任せた場合は次に全面を消す．
    this.#drawnRegions = this.#renderPath
      ? [{ left: 0, top: 0, right: this.#width, bottom: this.#height }]
      : regions;
    if (regions.length === 0) {
      return;
    }
    const context = this.#context;
    const traceAll = (): void => {
      for (const region of regions) {
        traceContour(this.#scene, this.#cellSize, region, context);
      }
    };
    if (this.#renderPath) {
      this.#renderPath(context, traceAll);
      return;
    }
    context.beginPath();
    traceAll();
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
    this.#bonds.clear();
    this.#drawnRegions = [];
  }

  #findBond(shapeA: FluidShape, shapeB: FluidShape): Bond | undefined {
    for (const bond of this.#bonds) {
      if (
        (bond.shapeA === shapeA && bond.shapeB === shapeB) ||
        (bond.shapeA === shapeB && bond.shapeB === shapeA)
      ) {
        return bond;
      }
    }
    return undefined;
  }

  /** 糸を加える．1本の糸は，両側から伸びる2本の形で描く． */
  #addBond(shapeA: FluidShape, shapeB: FluidShape): void {
    this.#bonds.add(new Bond(shapeA, shapeB));
    this.#scene.strands.push(createStrand(), createStrand());
  }

  #removeBond(bond: Bond): void {
    this.#bonds.delete(bond);
    this.#scene.strands.length = this.#bonds.size * 2;
  }

  #notifyJoinChange(bond: Bond, wasJoined: boolean): void {
    if (bond.isJoined === wasJoined) {
      return;
    }
    const listener = wasJoined ? this.#onTear : this.#onMerge;
    try {
      listener?.(bond.shapeA, bond.shapeB);
    } catch (error) {
      reportTaskError(error);
    }
  }

  #clearDrawn(): void {
    const context = this.#context;
    for (const drawn of this.#drawnRegions) {
      if (hasDrawableBounds(drawn)) {
        context.clearRect(
          drawn.left - CLEAR_MARGIN,
          drawn.top - CLEAR_MARGIN,
          drawn.right - drawn.left + CLEAR_MARGIN * 2,
          drawn.bottom - drawn.top + CLEAR_MARGIN * 2,
        );
      }
    }
    this.#drawnRegions = [];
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

  /** 疎配置時の空白走査を避けるため，近接する図形の組ごとに描画範囲を求める． */
  #computeRegions(): ContourBounds[] {
    const { shapes, blendRange } = this.#scene;
    const margin = blendRange / 2 + this.#cellSize;
    this.#groupShapes(blendRange + this.#cellSize * 2);
    const regions: ContourBounds[] = [];
    for (let group = 0; group < shapes.length; group++) {
      // 組の番号は，その組に入る最初の図形の番号と同じにしている．
      if (this.#groups[group] === group) {
        const region = this.#measureGroup(group, margin);
        if (hasDrawableBounds(region)) {
          regions.push(region);
        }
      }
    }
    return regions;
  }

  /** 近くにある図形どうしと，糸が見えている図形どうしを，同じ組にまとめる． */
  #groupShapes(reach: number): void {
    const { shapes } = this.#scene;
    if (this.#groups.length < shapes.length) {
      this.#groups = new Int32Array(shapes.length);
    }
    for (let index = 0; index < shapes.length; index++) {
      this.#groups[index] = isFiniteShape(shapes[index]!) ? index : NO_GROUP;
    }
    for (let index = 1; index < shapes.length; index++) {
      for (let other = 0; other < index; other++) {
        if (isWithinReach(shapes[index]!, shapes[other]!, reach)) {
          this.#joinGroups(index, other);
        }
      }
    }
    // 全組み合わせの糸を図形の組ごとに探し直すと重いため，見えている糸だけを1回たどる．
    // 切れた直後の縮んでいく糸も含める．別の組に分けると，糸の先端が範囲の端で平らに切れる．
    for (const bond of this.#bonds) {
      if (bond.isVisible) {
        this.#joinGroups(shapes.indexOf(bond.shapeA), shapes.indexOf(bond.shapeB));
      }
    }
  }

  #joinGroups(indexA: number, indexB: number): void {
    const groupA = this.#groups[indexA] ?? NO_GROUP;
    const groupB = this.#groups[indexB] ?? NO_GROUP;
    if (groupA === groupB || groupA === NO_GROUP || groupB === NO_GROUP) {
      return;
    }
    const kept = Math.min(groupA, groupB);
    const merged = Math.max(groupA, groupB);
    for (let index = merged; index < this.#scene.shapes.length; index++) {
      if (this.#groups[index] === merged) {
        this.#groups[index] = kept;
      }
    }
  }

  /** 1つの組に入る図形をすべて囲む範囲．画面の外にはみ出す分は省く． */
  #measureGroup(group: number, margin: number): ContourBounds {
    const { shapes } = this.#scene;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let index = group; index < shapes.length; index++) {
      if (this.#groups[index] === group) {
        const { centerX, centerY, halfWidth, halfHeight } = shapes[index]!;
        left = Math.min(left, centerX - halfWidth);
        top = Math.min(top, centerY - halfHeight);
        right = Math.max(right, centerX + halfWidth);
        bottom = Math.max(bottom, centerY + halfHeight);
      }
    }
    return {
      left: Math.max(left, 0) - margin,
      top: Math.max(top, 0) - margin,
      right: Math.min(right, this.#width) + margin,
      bottom: Math.min(bottom, this.#height) + margin,
    };
  }
}
