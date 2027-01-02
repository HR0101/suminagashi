// 2つの領域の境目を，引くとたわみ，離すと戻る線として描く．領域そのものの大きさは変えない．

import { InkStage, clampFinite, mergeOptions } from "../core/backdrop.js";
import { toSpring, type SpringConfig } from "../core/springSolver.js";
import { SpringValue } from "../core/springValue.js";

/** Seamの描画スタイル． */
export type SeamStyle = "bow" | "pinch" | "notch";

/** 領域を並べる向き．"x" は左右（縦の線），"y" は上下（横の線）． */
export type SeamAxis = "x" | "y";

/** Seamの現在の状態． */
export interface SeamSnapshot {
  readonly ratio: number;
  readonly deflection: number;
  readonly active: boolean;
}

export interface SeamOptions {
  /** 領域を並べる向き．既定は "x"． */
  axis?: SeamAxis | undefined;
  /** 描画スタイル．既定は "bow"． */
  style?: SeamStyle | undefined;
  /** 墨の色．既定は "#14181c"． */
  fill?: string | undefined;
  /** 最初の境目の位置（0.05〜0.95）．既定は 0.5． */
  ratio?: number | undefined;
  /** 線の太さ（px）．既定は 2． */
  thickness?: number | undefined;
  /** たわみの上限（px）．既定は 28． */
  maxDeflection?: number | undefined;
  /** たわむ範囲の広さ．線の長さに対する割合（0.08〜0.6）．既定は 0.22． */
  spread?: number | undefined;
  /** ばねの設定． */
  spring?: Partial<SpringConfig> | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_RATIO = 0.5;
const MIN_RATIO = 0.05;
const MAX_RATIO = 0.95;
const DEFAULT_THICKNESS = 2;
const DEFAULT_MAX_DEFLECTION = 28;
const DEFAULT_SPREAD = 0.22;
const MIN_SPREAD = 0.05;
const RATIO_REST = { restDistance: 0.001, restSpeed: 0.005 };
const DEFLECTION_REST = { restDistance: 0.05, restSpeed: 0.1 };
// 境目が動く間のたわみ．残りの距離に比例させ，近づくほど真っすぐに戻す．
const BOW_PER_RATIO = 3.5;
const PUSH_SPEED = 320;
const CURVE_SAMPLES = 36;
const PINCH_SCALE = 0.65;
const MIN_HANDLE_RADIUS = 3;
const HANDLE_PER_THICKNESS = 1.9;

/** 線の上の位置 t（0〜1）での，たわみの大きさ（px）．つまんだ位置から離れるほど小さくなる． */
export function computeSeamDeflection(
  t: number,
  focus: number,
  deflection: number,
  spread: number,
): number {
  const distance = (t - focus) / Math.max(MIN_SPREAD, spread);
  return deflection * Math.exp((-distance * distance) / 2);
}

/** 引くとたわみ，離すと戻る境目． */
export class Seam {
  readonly #stage: InkStage;
  readonly #ratio: SpringValue;
  readonly #deflection: SpringValue;
  readonly #focus: SpringValue;
  #options: SeamOptions = {};
  #axis: SeamAxis = "x";
  #style: SeamStyle = "bow";
  #fill = DEFAULT_FILL;
  #thickness = DEFAULT_THICKNESS;
  #maxDeflection = DEFAULT_MAX_DEFLECTION;
  #spread = DEFAULT_SPREAD;
  /** pull から release までの間は，境目の位置が変わってもたわみを保つ． */
  #isHeld = false;

  constructor(container: HTMLElement, options: SeamOptions = {}) {
    this.#applyLook(options);
    const spring = toSpring(options.spring ?? {});
    const ratio = clampFinite(options.ratio, MIN_RATIO, MAX_RATIO, DEFAULT_RATIO);
    this.#ratio = new SpringValue(ratio, { ...spring, ...RATIO_REST });
    this.#deflection = new SpringValue(0, { ...spring, ...DEFLECTION_REST });
    this.#focus = new SpringValue(0.5, { ...spring, ...RATIO_REST });
    this.#stage = new InkStage(container, {
      step: (deltaSeconds) => this.#step(deltaSeconds),
      settle: () => this.#settle(),
      isSettled: () =>
        this.#ratio.isAtRest() && this.#deflection.isAtRest() && this.#focus.isAtRest(),
      hasArrived: () => this.#ratio.isAtRest(),
      isSwaying: () => !this.#deflection.isAtRest(),
      draw: (context, width, height) => this.#draw(context, width, height),
    });
    this.#stage.start();
  }

  /** 境目の位置（0.05〜0.95）を変える．focus は，線の上で最もたわむ位置（0〜1）． */
  setRatio(ratio: number, focus = 0.5): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#ratio.target = clampFinite(ratio, MIN_RATIO, MAX_RATIO, this.#ratio.target);
    if (!this.#isHeld) {
      this.#focus.target = clampFinite(focus, 0, 1, 0.5);
    }
    this.#stage.move();
  }

  /** 境目を引いてたわませる（px）．release を呼ぶまで，たわんだまま保つ． */
  pull(deflectionPx: number, focus = 0.5): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#isHeld = true;
    this.#stage.completion.hold();
    this.#deflection.target = this.#limitDeflection(deflectionPx);
    this.#focus.target = clampFinite(focus, 0, 1, 0.5);
    this.#stage.update();
  }

  /** 引くのをやめ，弾みながら真っすぐに戻す． */
  release(): void {
    if (this.#stage.isDisposed) {
      return;
    }
    const wasHeld = this.#isHeld;
    this.#isHeld = false;
    this.#deflection.target = 0;
    if (wasHeld) {
      this.#stage.completion.release();
      this.#stage.move(true);
    } else {
      this.#stage.update();
    }
  }

  /** 境目を軽くはじいて震わせる．位置は変わらない． */
  push(strength = 1, focus = 0.5): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#deflection.velocity += PUSH_SPEED * clampFinite(strength, -4, 4, 1);
    this.#focus.target = clampFinite(focus, 0, 1, 0.5);
    this.#stage.move(true);
  }

  /** 見た目の設定を変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る． */
  configure(options: Omit<SeamOptions, "ratio">): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#applyLook(options);
    const spring = toSpring(this.#options.spring ?? {});
    for (const value of [this.#ratio, this.#deflection, this.#focus]) {
      value.setSpring(spring);
    }
    // 引いている間に上限が下がったときは，その上限まで戻す．
    this.#deflection.target = this.#limitDeflection(this.#deflection.target);
    this.#stage.update();
  }

  /** 現在の状態を返す． */
  getSnapshot(): SeamSnapshot {
    return {
      ratio: this.#ratio.current,
      deflection: this.#deflection.current,
      active: this.#stage.isRunning,
    };
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#stage.completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#stage.completion.onComplete(listener);
  }

  /** 描くのをやめ，要素のスタイルを元に戻す．以後の指示は無視される． */
  dispose(): void {
    this.#stage.dispose();
  }

  #applyLook(changes: SeamOptions): void {
    this.#options = mergeOptions(this.#options, changes);
    const { axis, style, fill, thickness, maxDeflection, spread } = this.#options;
    this.#axis = axis ?? "x";
    this.#style = style ?? "bow";
    this.#fill = fill ?? DEFAULT_FILL;
    this.#thickness = clampFinite(thickness, 1, 16, DEFAULT_THICKNESS);
    this.#maxDeflection = clampFinite(maxDeflection, 0, 120, DEFAULT_MAX_DEFLECTION);
    this.#spread = clampFinite(spread, 0.08, 0.6, DEFAULT_SPREAD);
  }

  #limitDeflection(value: number): number {
    return clampFinite(value, -this.#maxDeflection, this.#maxDeflection, 0);
  }

  #settle(): void {
    this.#ratio.jumpTo(this.#ratio.target);
    this.#focus.jumpTo(this.#focus.target);
    // 引いている間のたわみは，動きではなく利用者が決めた形なので残す．
    this.#deflection.jumpTo(this.#isHeld ? this.#deflection.target : 0);
  }

  #step(deltaSeconds: number): boolean {
    const isRatioMoving = this.#ratio.step(deltaSeconds);
    if (!this.#isHeld) {
      const rest = this.#ratio.target - this.#ratio.current;
      this.#deflection.target = this.#limitDeflection(rest * this.#maxDeflection * BOW_PER_RATIO);
    }
    const isBending = this.#deflection.step(deltaSeconds);
    const isFocusMoving = this.#focus.step(deltaSeconds);
    return isRatioMoving || isBending || isFocusMoving;
  }

  #draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    const isVertical = this.#axis === "x";
    const base = this.#ratio.current * (isVertical ? width : height);
    const length = isVertical ? height : width;
    const focus = this.#focus.current;
    const scale = this.#style === "pinch" ? PINCH_SCALE : 1;
    const deflection = this.#limitDeflection(this.#deflection.current) * scale;

    context.strokeStyle = this.#fill;
    context.fillStyle = this.#fill;
    context.lineWidth = this.#thickness;
    context.lineCap = "round";
    context.beginPath();
    for (let index = 0; index <= CURVE_SAMPLES; index++) {
      const t = index / CURVE_SAMPLES;
      const across = base + computeSeamDeflection(t, focus, deflection, this.#spread);
      context.lineTo(isVertical ? across : t * length, isVertical ? t * length : across);
    }
    context.stroke();
    if (this.#style === "bow") {
      return;
    }
    const along = focus * length;
    const across = base + deflection;
    const radius = Math.max(MIN_HANDLE_RADIUS, this.#thickness * HANDLE_PER_THICKNESS);
    context.beginPath();
    context.arc(isVertical ? across : along, isVertical ? along : across, radius, 0, Math.PI * 2);
    context.fill();
  }
}

/** 引くとたわむ境目を，要素に付ける． */
export function createSeam(container: HTMLElement, options?: SeamOptions): Seam {
  return new Seam(container, options);
}
