// 2つの図形を結ぶ液体の糸．近づくと伸びてつながり，引くと細くなり，ちぎれると縮んで戻る．

import { SpringValue } from "../core/springValue.js";
import { clampRadius, prepareStrand, type FluidShape, type FluidStrand } from "./field.js";

export interface BondSettings {
  /** この間隔（px）より近づくとつながる． */
  mergeDistance: number;
  /** つながった状態で，この間隔（px）まで伸びる． */
  tearDistance: number;
  /** つながる間隔を超えたまま止めた糸が，細って切れるまでの時間（秒）．既定は0.7． */
  holdSeconds?: number | undefined;
}

const REACH_SPRING = {
  response: 0.26,
  dampingRatio: 0.72,
  restDistance: 0.002,
  restSpeed: 0.02,
};
// つながる間隔を超えたまま止めた糸が，細って切れるまでの時間．
// これがないと，同じ配置でも操作の順番によって静止時の見た目が変わってしまう．
const HOLD_SECONDS = 0.7;
const HOLD_RECOVERY_SECONDS = 0.15;

// 糸の太さ．小さい方の図形の半分の寸法に対する比率で決める．
const ROOT_RATIO_RELAXED = 0.72;
const ROOT_RATIO_STRETCHED = 0.4;
const TIP_RATIO_RELAXED = 0.5;
// 格子で拾える太さを下回る前に切り，輪郭の乱れを防ぐ．
const MIN_TIP_RADIUS = 3;
const STRAND_BLEND = 0.6;

function mix(from: number, to: number, ratio: number): number {
  return from + (to - from) * ratio;
}

export class Bond {
  readonly #reach = new SpringValue(0, REACH_SPRING);
  #isNew = true;
  #isJoined = false;
  #hold = 1;
  #gap = Infinity;
  #directionX = 1;
  #directionY = 0;
  #surfaceAX = 0;
  #surfaceAY = 0;
  #surfaceBX = 0;
  #surfaceBY = 0;

  constructor(
    readonly shapeA: FluidShape,
    readonly shapeB: FluidShape,
  ) {}

  /** 現在の配置で糸がつながっているかどうか． */
  get isJoined(): boolean {
    return this.#isJoined;
  }

  /** 糸が見えているかどうか．切れたあとも，縮み終えるまでは見えている． */
  get isVisible(): boolean {
    return this.#gap > 0 && this.#reach.current > 0;
  }

  /** 経過時間だけ進める．糸の形がまだ変わり続ける場合は true を返す． */
  step(settings: BondSettings, deltaSeconds: number): boolean {
    if (this.#isNew) {
      // 加わった直後は，近くにあれば最初からつながった状態で始める．
      return this.settle(settings);
    }
    this.#measureGap();
    const isNear = this.#gap <= settings.mergeDistance;
    const canBlend = Math.min(this.shapeA.blend, this.shapeB.blend) > 0;
    const holdSeconds =
      settings.holdSeconds !== undefined && Number.isFinite(settings.holdSeconds) && settings.holdSeconds > 0
        ? settings.holdSeconds
        : HOLD_SECONDS;
    if (!this.#isJoined) {
      this.#isJoined = isNear && canBlend;
      this.#hold = 1;
    } else if (isNear) {
      this.#hold = Math.min(1, this.#hold + deltaSeconds / HOLD_RECOVERY_SECONDS);
    } else {
      this.#hold -= deltaSeconds / holdSeconds;
    }
    if (this.#gap > settings.tearDistance || this.#hold <= 0 || !canBlend) {
      this.#isJoined = false;
      this.#hold = Math.max(this.#hold, 0);
    }
    this.#reach.target = this.#isJoined ? 1 : 0;
    const isReaching = this.#reach.step(deltaSeconds);
    return isReaching || (this.#isJoined && this.#hold < 1) || (this.#isJoined && !isNear);
  }

  /** 途中の動きを省き，今の配置で静止したときの状態にする．加わったあとで糸の長さが変わった場合は true を返す． */
  settle(settings: BondSettings): boolean {
    this.#measureGap();
    const wasNew = this.#isNew;
    const previousReach = this.#reach.current;
    this.#isNew = false;
    this.#hold = 1;
    this.#isJoined =
      this.#gap <= settings.mergeDistance && Math.min(this.shapeA.blend, this.shapeB.blend) > 0;
    this.#reach.jumpTo(this.#isJoined ? 1 : 0);
    return !wasNew && this.#reach.current !== previousReach;
  }

  /** 糸が見える状態なら，両側から伸びる2本を書き込んで true を返す． */
  writeStrands(settings: BondSettings, strandA: FluidStrand, strandB: FluidStrand): boolean {
    if (!this.isVisible) {
      return false;
    }
    const reach = this.#reach.current;
    const { shapeA, shapeB } = this;
    const stretch = Math.min(this.#gap / settings.tearDistance, 1);
    const thinness = 1 - (1 - stretch) * this.#hold;
    const looseness = (1 - thinness) * (1 - thinness);
    const halfSize = Math.min(
      shapeA.halfWidth,
      shapeA.halfHeight,
      shapeB.halfWidth,
      shapeB.halfHeight,
    );
    const rootRadius = halfSize * mix(ROOT_RATIO_RELAXED, ROOT_RATIO_STRETCHED, thinness);
    const tipRadius = Math.min(
      mix(MIN_TIP_RADIUS, halfSize * TIP_RATIO_RELAXED, looseness),
      rootRadius,
    );
    // 完全に縮んだときは，先端の丸みまで本体の中に隠れる位置にする．
    // 切れたあとに図形が遠くへ離れても，糸は切れたときの長さから縮み始める．
    const span = Math.min(this.#gap, settings.tearDistance);
    const tipOffset = (span / 2) * reach - tipRadius * Math.max(1 - reach, 0);
    // 本体どうしが触れ合う直前は，糸の分のふくらみを消してなめらかに移る．
    const closeness = Math.min(this.#gap / (settings.mergeDistance / 2 || 1), 1);
    const blend = STRAND_BLEND * closeness * Math.min(shapeA.blend, shapeB.blend);
    this.#writeStrand(strandA, this.#surfaceAX, this.#surfaceAY, 1, rootRadius, tipRadius, tipOffset);
    this.#writeStrand(strandB, this.#surfaceBX, this.#surfaceBY, -1, rootRadius, tipRadius, tipOffset);
    strandA.blend = blend;
    strandB.blend = blend;
    return true;
  }

  #writeStrand(
    strand: FluidStrand,
    surfaceX: number,
    surfaceY: number,
    sign: number,
    rootRadius: number,
    tipRadius: number,
    tipOffset: number,
  ): void {
    const directionX = this.#directionX * sign;
    const directionY = this.#directionY * sign;
    strand.startX = surfaceX - directionX * rootRadius;
    strand.startY = surfaceY - directionY * rootRadius;
    strand.endX = surfaceX + directionX * tipOffset;
    strand.endY = surfaceY + directionY * tipOffset;
    strand.startRadius = rootRadius;
    strand.endRadius = tipRadius;
    prepareStrand(strand);
  }

  /** 2つの輪郭の最も近い点と間隔を求める．重なっている場合の間隔は負になる． */
  #measureGap(): void {
    const { shapeA, shapeB } = this;
    const radiusA = clampRadius(shapeA);
    const radiusB = clampRadius(shapeB);
    // 角丸の四角形は「内側の四角形を半径だけ太らせた形」なので，内側どうしの最短距離から求まる．
    const innerWidthA = shapeA.halfWidth - radiusA;
    const innerWidthB = shapeB.halfWidth - radiusB;
    const innerHeightA = shapeA.halfHeight - radiusA;
    const innerHeightB = shapeB.halfHeight - radiusB;
    const ax = closestCoordinate(shapeA.centerX, innerWidthA, shapeB.centerX, innerWidthB);
    const bx = closestCoordinate(shapeB.centerX, innerWidthB, shapeA.centerX, innerWidthA);
    const ay = closestCoordinate(shapeA.centerY, innerHeightA, shapeB.centerY, innerHeightB);
    const by = closestCoordinate(shapeB.centerY, innerHeightB, shapeA.centerY, innerHeightA);
    const length = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
    this.#gap = length - radiusA - radiusB;
    if (length > 0) {
      this.#directionX = (bx - ax) / length;
      this.#directionY = (by - ay) / length;
    }
    this.#surfaceAX = ax + this.#directionX * radiusA;
    this.#surfaceAY = ay + this.#directionY * radiusA;
    this.#surfaceBX = bx - this.#directionX * radiusB;
    this.#surfaceBY = by - this.#directionY * radiusB;
  }
}

/** 1つの軸で，相手の範囲に最も近い自分の座標を返す．重なる場合は重なりの中央を返す． */
function closestCoordinate(
  center: number,
  halfSize: number,
  otherCenter: number,
  otherHalfSize: number,
): number {
  const low = center - halfSize;
  const high = center + halfSize;
  const otherLow = otherCenter - otherHalfSize;
  const otherHigh = otherCenter + otherHalfSize;
  if (high < otherLow) {
    return high;
  }
  if (low > otherHigh) {
    return low;
  }
  return (Math.max(low, otherLow) + Math.min(high, otherHigh)) / 2;
}
