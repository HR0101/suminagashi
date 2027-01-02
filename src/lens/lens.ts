// 等間隔に並ぶ点で，ページの位置やドックの拡大を描く．

import { InkStage, clampFinite, mergeOptions } from "../core/backdrop.js";
import { toSpring, type SpringConfig } from "../core/springSolver.js";
import { SpringValue } from "../core/springValue.js";

/** Lensの描画スタイル． */
export type LensStyle = "dock" | "pips" | "worm";

/** Lensの現在の状態． */
export interface LensSnapshot {
  readonly count: number;
  readonly activeIndex: number;
  readonly focus: number | null;
  readonly active: boolean;
}

export interface LensOptions {
  /** 描画スタイル．既定は "dock"． */
  style?: LensStyle | undefined;
  /** 墨の色．既定は "#14181c"． */
  fill?: string | undefined;
  /** 点の数（1〜64）．既定は 5． */
  count?: number | undefined;
  /** 最初に選ばれている位置（0〜count-1）．小数で途中の位置も表せる．既定は 0． */
  activeIndex?: number | undefined;
  /** 最大の拡大倍率（1〜2.4）．既定は 1.65． */
  magnification?: number | undefined;
  /** 拡大が及ぶ広さ．点の間隔を1とする（0.3〜6）．既定は 1.35． */
  sigma?: number | undefined;
  /** 拡大していないときの点の半径（px）．既定は 7． */
  baseRadius?: number | undefined;
  /** ばねの設定． */
  spring?: Partial<SpringConfig> | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_COUNT = 5;
const MAX_COUNT = 64;
const DEFAULT_MAGNIFICATION = 1.65;
const DEFAULT_SIGMA = 1.35;
const DEFAULT_BASE_RADIUS = 7;
const MIN_SIGMA = 0.25;
const INDEX_REST = { restDistance: 0.001, restSpeed: 0.005 };
/** push で与える速さ．1秒あたりの，点の間隔や拡大の度合いに対する割合． */
const PUSH_SPEED = 16;
const DOCK_ALPHA = 0.9;
const IDLE_ALPHA = 0.34;
const WORM_SCALE = 1.15;
// 選ばれている位置からこの距離より近い点を，濃く描く．
const ACTIVE_RANGE = 0.6;

/** 点ごとの拡大倍率を求める．result を渡すと，それを使い回す． */
export function computeDockScales(
  count: number,
  focusIndex: number | null,
  magnification: number,
  sigma: number,
  result: number[] = [],
): number[] {
  result.length = count;
  for (let index = 0; index < count; index++) {
    const distance = focusIndex === null ? Infinity : index - focusIndex;
    const spread = Math.max(MIN_SIGMA, sigma);
    result[index] = 1 + (magnification - 1) * Math.exp(-(distance * distance) / (2 * spread * spread));
  }
  return result;
}

/** ページの位置や，ポインタに近い点の拡大を表す点の並び． */
export class Lens {
  readonly #stage: InkStage;
  readonly #active: SpringValue;
  readonly #focus: SpringValue;
  readonly #presence: SpringValue;
  readonly #springs: readonly SpringValue[];
  readonly #activeScales: number[] = [];
  readonly #focusScales: number[] = [];
  #options: LensOptions = {};
  #style: LensStyle = "dock";
  #fill = DEFAULT_FILL;
  #count = DEFAULT_COUNT;
  #magnification = DEFAULT_MAGNIFICATION;
  #sigma = DEFAULT_SIGMA;
  #baseRadius = DEFAULT_BASE_RADIUS;
  #hasFocus = false;

  constructor(container: HTMLElement, options: LensOptions = {}) {
    this.#applyLook(options);
    const spring = { ...toSpring(options.spring ?? {}), ...INDEX_REST };
    const activeIndex = this.#limitIndex(options.activeIndex ?? 0);
    this.#active = new SpringValue(activeIndex, spring);
    this.#focus = new SpringValue(activeIndex, spring);
    this.#presence = new SpringValue(0, spring);
    this.#springs = [this.#active, this.#focus, this.#presence];
    this.#stage = new InkStage(container, {
      step: (deltaSeconds) => this.#step(deltaSeconds),
      settle: () => this.#springs.forEach((value) => value.jumpTo(value.target)),
      isSettled: () => this.#springs.every((value) => value.isAtRest()),
      draw: (context, width, height) => this.#draw(context, width, height),
    });
    this.#stage.start();
  }

  /** 選ばれている位置（0〜count-1）を変える．小数で途中の位置も表せる． */
  setActive(index: number): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#active.target = this.#limitIndex(index);
    this.#stage.move();
  }

  /** ポインタに近い位置（0〜count-1）を拡大する．null を渡すと元の大きさに戻す． */
  setFocus(index: number | null): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#hasFocus = index !== null && Number.isFinite(index);
    this.#presence.target = this.#hasFocus ? 1 : 0;
    if (this.#hasFocus) {
      this.#focus.target = this.#limitIndex(index!);
      if (this.#presence.current <= INDEX_REST.restDistance) {
        // 拡大していない間は，前の位置から滑らせない．
        this.#focus.jumpTo(this.#focus.target);
      }
    }
    this.#stage.move();
  }

  /** 選ばれている位置を変えずに，1回だけ動かす．"dock" では拡大し，ほかでは横に揺らす． */
  push(strength = 1): void {
    if (this.#stage.isDisposed) {
      return;
    }
    const speed = PUSH_SPEED * clampFinite(strength, -4, 4, 1);
    if (this.#style !== "dock") {
      this.#active.velocity += speed;
    } else if (this.#hasFocus) {
      // すでに拡大しているため，いったん縮めてから戻す．
      this.#presence.velocity -= speed;
    } else {
      this.#focus.jumpTo(this.#active.target);
      this.#presence.velocity += speed;
    }
    this.#stage.move();
  }

  /** 見た目の設定を変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る． */
  configure(options: Omit<LensOptions, "activeIndex">): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#applyLook(options);
    this.#active.target = this.#limitIndex(this.#active.target);
    this.#focus.target = this.#limitIndex(this.#focus.target);
    const spring = toSpring(this.#options.spring ?? {});
    for (const value of this.#springs) {
      value.setSpring(spring);
    }
    this.#stage.update();
  }

  /** 現在の状態を返す． */
  getSnapshot(): LensSnapshot {
    return {
      count: this.#count,
      activeIndex: this.#active.current,
      focus: this.#hasFocus ? this.#focus.current : null,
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

  #applyLook(changes: LensOptions): void {
    this.#options = mergeOptions(this.#options, changes);
    const { style, fill, count, magnification, sigma, baseRadius } = this.#options;
    this.#style = style ?? "dock";
    this.#fill = fill ?? DEFAULT_FILL;
    this.#count = Math.round(clampFinite(count, 1, MAX_COUNT, DEFAULT_COUNT));
    this.#magnification = clampFinite(magnification, 1, 2.4, DEFAULT_MAGNIFICATION);
    this.#sigma = clampFinite(sigma, 0.3, 6, DEFAULT_SIGMA);
    this.#baseRadius = clampFinite(baseRadius, 2, 40, DEFAULT_BASE_RADIUS);
  }

  #limitIndex(index: number): number {
    return clampFinite(index, 0, this.#count - 1, 0);
  }

  #step(deltaSeconds: number): boolean {
    let isMoving = false;
    for (const spring of this.#springs) {
      isMoving = spring.step(deltaSeconds) || isMoving;
    }
    return isMoving;
  }

  #draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    const isDock = this.#style === "dock";
    const active = this.#active.current;
    const centerY = height / 2;
    const interval = width / (this.#count + 1);
    const presence = clampFinite(this.#presence.current, 0, 1, 0);
    const focusScales = computeDockScales(
      this.#count,
      this.#focus.current,
      1 + (this.#magnification - 1) * presence,
      this.#sigma,
      this.#focusScales,
    );
    const activeScales = computeDockScales(
      this.#count,
      isDock ? null : active,
      this.#magnification,
      this.#sigma,
      this.#activeScales,
    );

    context.fillStyle = this.#fill;
    for (let index = 0; index < this.#count; index++) {
      const isActive = Math.abs(index - active) < ACTIVE_RANGE;
      context.globalAlpha = isDock ? DOCK_ALPHA : isActive ? 1 : IDLE_ALPHA;
      const radius = this.#baseRadius * Math.max(focusScales[index]!, activeScales[index]!);
      context.beginPath();
      context.arc(interval * (index + 1), centerY, radius, 0, Math.PI * 2);
      context.fill();
    }
    if (this.#style === "worm") {
      const radius = this.#baseRadius * WORM_SCALE;
      const start = interval * (Math.min(active, this.#active.target) + 1);
      const end = interval * (Math.max(active, this.#active.target) + 1);
      context.globalAlpha = 1;
      context.beginPath();
      context.roundRect(start - radius, centerY - radius, end - start + radius * 2, radius * 2, radius);
      context.fill();
    }
  }
}

/** ページの位置やドックの拡大を表す点の並びを，要素に付ける． */
export function createLens(container: HTMLElement, options?: LensOptions): Lens {
  return new Lens(container, options);
}
