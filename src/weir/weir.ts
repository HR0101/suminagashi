// 数値の列を，棒グラフ・折れ線・円弧のゲージとして，液面が上下するように描く．

import { InkStage, clampFinite } from "../core/backdrop.js";
import type { SpringConfig } from "../core/springSolver.js";
import { SpringValue } from "../core/springValue.js";

/** Weirの描画スタイル． */
export type WeirStyle = "bars" | "sparkline" | "arc";

/** Weirの現在の状態． */
export interface WeirSnapshot {
  /** 最大値を1とした，いま描いている値． */
  readonly values: readonly number[];
  readonly active: boolean;
}

export interface WeirOptions {
  /** 描画スタイル．既定は "bars"．"arc" は先頭の値だけを描く． */
  style?: WeirStyle | undefined;
  /** 墨の色．既定は "#14181c"． */
  fill?: string | undefined;
  /** 最初の値の列．負の値は0として扱い，129個目からは描かない．省くと何も描かない． */
  values?: readonly number[] | undefined;
  /** 満杯とみなす値．省くと，渡した値の中の最大値を使う． */
  maxValue?: number | undefined;
  /** ばねの行き過ぎで，0未満や最大値を超えた値を描かないようにする．既定は true． */
  clampOvershoot?: boolean | undefined;
  /** ばねの設定．既定は，ほとんど行き過ぎない response 0.42，dampingRatio 0.94． */
  spring?: Partial<SpringConfig> | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_LEVEL_SPRING = { response: 0.42, dampingRatio: 0.94 };
const LEVEL_REST = { restDistance: 0.001, restSpeed: 0.005 };
const MAX_POINTS = 128;
const BARS_PADDING = 8;
const BAR_WIDTH_RATIO = 0.62;
const MIN_BAR_WIDTH = 3;
const MAX_BAR_RADIUS = 6;
const SPARKLINE_PADDING = 10;
const SPARKLINE_WIDTH = 2.5;
const MIN_ARC_LENGTH = 4;
const ARC_THICKNESS_RATIO = 0.1;
const ARC_RADIUS_RATIO = 0.42;
const TOP_ANGLE = -Math.PI / 2;

function toAmount(value: number): number {
  return clampFinite(value, 0, Number.MAX_VALUE, 0);
}

/** 数値の列を，最大値を1とした割合に直す．explicitMax がなければ，列の中の最大値を使う． */
export function normalizeSeries(values: readonly number[], explicitMax?: number): number[] {
  const amounts = values.slice(0, MAX_POINTS).map(toAmount);
  const hasExplicitMax = explicitMax !== undefined && Number.isFinite(explicitMax) && explicitMax > 0;
  const max = hasExplicitMax ? explicitMax : Math.max(0, ...amounts);
  return amounts.map((amount) => (max > 0 ? Math.min(1, amount / max) : 0));
}

/** 数値の列を液面の高さで表すグラフ． */
export class Weir {
  readonly #stage: InkStage;
  #style: WeirStyle;
  #fill: string;
  #values: readonly number[];
  #maxValue: number | undefined;
  #isClamped: boolean;
  #spring: SpringConfig;
  #levels: SpringValue[];

  constructor(container: HTMLElement, options: WeirOptions = {}) {
    this.#style = options.style ?? "bars";
    this.#fill = options.fill ?? DEFAULT_FILL;
    this.#values = [...(options.values ?? [])];
    this.#maxValue = options.maxValue;
    this.#isClamped = options.clampOvershoot ?? true;
    this.#spring = { ...DEFAULT_LEVEL_SPRING, ...options.spring, ...LEVEL_REST };
    this.#levels = normalizeSeries(this.#values, this.#maxValue).map(
      (ratio) => new SpringValue(ratio, this.#spring),
    );
    this.#stage = new InkStage(container, {
      step: (deltaSeconds) => this.#step(deltaSeconds),
      settle: () => this.#levels.forEach((level) => level.jumpTo(level.target)),
      isSettled: () => this.#levels.every((level) => level.isAtRest()),
      draw: (context, width, height) => this.#draw(context, width, height),
    });
    this.#stage.refresh();
  }

  /** 値の列を変える．空の配列を渡すと，何も描かなくなる． */
  setValues(values: readonly number[]): void {
    this.#values = [...values];
    this.#aim();
    this.#stage.update();
  }

  /** 見た目や最大値を変える．省いた項目は今の値のまま残る． */
  configure(options: Omit<WeirOptions, "values">): void {
    this.#style = options.style ?? this.#style;
    this.#fill = options.fill ?? this.#fill;
    this.#maxValue = options.maxValue ?? this.#maxValue;
    this.#isClamped = options.clampOvershoot ?? this.#isClamped;
    if (options.spring) {
      this.#spring = { ...this.#spring, ...options.spring, ...LEVEL_REST };
      for (const level of this.#levels) {
        level.setSpring(options.spring);
      }
    }
    this.#aim();
    this.#stage.update();
  }

  /** 現在の状態を返す． */
  getSnapshot(): WeirSnapshot {
    return {
      values: this.#levels.map((level) => this.#readLevel(level)),
      active: this.#stage.isRunning,
    };
  }

  /** 描くのをやめ，要素のスタイルを元に戻す．以後の指示は無視される． */
  dispose(): void {
    this.#stage.dispose();
    this.#levels = [];
  }

  /** 渡された値と最大値から，それぞれの行き先を決める．増えた分は0から伸びる． */
  #aim(): void {
    if (this.#stage.isDisposed) {
      return;
    }
    const ratios = normalizeSeries(this.#values, this.#maxValue);
    this.#levels.length = Math.min(this.#levels.length, ratios.length);
    ratios.forEach((ratio, index) => {
      this.#levels[index] ??= new SpringValue(0, this.#spring);
      this.#levels[index].target = ratio;
    });
  }

  #readLevel(level: SpringValue): number {
    return this.#isClamped ? clampFinite(level.current, 0, 1, 0) : level.current;
  }

  #step(deltaSeconds: number): boolean {
    let isMoving = false;
    for (const level of this.#levels) {
      isMoving = level.step(deltaSeconds) || isMoving;
    }
    return isMoving;
  }

  #draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    if (this.#levels.length === 0) {
      return;
    }
    context.fillStyle = this.#fill;
    context.strokeStyle = this.#fill;
    context.lineCap = "round";
    context.lineJoin = "round";
    if (this.#style === "sparkline") {
      this.#drawSparkline(context, width, height);
    } else if (this.#style === "arc") {
      this.#drawArc(context, width, height);
    } else {
      this.#drawBars(context, width, height);
    }
  }

  #drawBars(context: CanvasRenderingContext2D, width: number, height: number): void {
    const slot = Math.max(0, width - BARS_PADDING * 2) / this.#levels.length;
    const fullHeight = Math.max(0, height - BARS_PADDING * 2);
    const barWidth = Math.max(MIN_BAR_WIDTH, slot * BAR_WIDTH_RATIO);
    for (let index = 0; index < this.#levels.length; index++) {
      const barHeight = this.#readLevel(this.#levels[index]!) * fullHeight;
      if (barHeight <= 0) {
        continue;
      }
      const left = BARS_PADDING + index * slot + (slot - barWidth) / 2;
      const radius = Math.min(barWidth * 0.4, barHeight / 2, MAX_BAR_RADIUS);
      context.beginPath();
      context.roundRect(left, height - BARS_PADDING - barHeight, barWidth, barHeight, [
        radius,
        radius,
        0,
        0,
      ]);
      context.fill();
    }
  }

  #drawSparkline(context: CanvasRenderingContext2D, width: number, height: number): void {
    const fullWidth = Math.max(0, width - SPARKLINE_PADDING * 2);
    const fullHeight = Math.max(0, height - SPARKLINE_PADDING * 2);
    const interval = fullWidth / Math.max(1, this.#levels.length - 1);
    context.lineWidth = SPARKLINE_WIDTH;
    context.beginPath();
    if (this.#levels.length === 1) {
      // 値が1つだけでは線にならないため，点で示す．
      const y = height - SPARKLINE_PADDING - this.#readLevel(this.#levels[0]!) * fullHeight;
      context.arc(width / 2, y, SPARKLINE_WIDTH, 0, Math.PI * 2);
      context.fill();
      return;
    }
    for (let index = 0; index < this.#levels.length; index++) {
      const level = this.#readLevel(this.#levels[index]!);
      context.lineTo(
        SPARKLINE_PADDING + index * interval,
        height - SPARKLINE_PADDING - level * fullHeight,
      );
    }
    context.stroke();
  }

  #drawArc(context: CanvasRenderingContext2D, width: number, height: number): void {
    const level = this.#readLevel(this.#levels[0]!);
    if (level <= 0) {
      return;
    }
    const size = Math.min(width, height);
    const thickness = Math.max(MIN_ARC_LENGTH, size * ARC_THICKNESS_RATIO);
    const radius = Math.max(MIN_ARC_LENGTH, size * ARC_RADIUS_RATIO - thickness / 2);
    context.lineWidth = thickness;
    context.beginPath();
    context.arc(width / 2, height / 2, radius, TOP_ANGLE, TOP_ANGLE + level * Math.PI * 2);
    context.stroke();
  }
}

/** 数値の列を液面の高さで表すグラフを，要素に付ける． */
export function createWeir(container: HTMLElement, options?: WeirOptions): Weir {
  return new Weir(container, options);
}
