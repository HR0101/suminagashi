// 注目させたい範囲だけを残して周りを暗くする照明や，要素の後ろの窪みを描く．

import {
  InkStage,
  clampFinite,
  mergeOptions,
  toLocalRect,
  type CanvasLayer,
  type LocalFrame,
} from "../core/backdrop.js";
import { toSpring, type SpringConfig } from "../core/springSolver.js";
import { SpringValue } from "../core/springValue.js";

/** Wellの描画スタイル． */
export type WellStyle = "spotlight" | "sink" | "crater";

/** コンテナの中での，注目する範囲（px）． */
export interface WellFocusRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius?: number | undefined;
}

/** Wellの現在の状態． */
export interface WellSnapshot {
  readonly open: boolean;
  readonly depth: number;
  readonly rect: WellFocusRect;
  readonly active: boolean;
}

export interface WellOptions {
  /**
   * 描画スタイル．既定は "spotlight"．
   * "spotlight" は中身の手前から周りを暗くし，"sink" と "crater" は対象の後ろに窪みを描く．
   */
  style?: WellStyle | undefined;
  /** 覆いや窪みの色．既定は半透明の墨． */
  fill?: string | undefined;
  /** 対象の周りに空ける余白（px）．既定は 10． */
  padding?: number | undefined;
  /** 範囲の角の丸み（px）．既定は 12． */
  radius?: number | undefined;
  /** 最初から開いておくかどうか．対象を指定するまでは全体を覆う．既定は false． */
  open?: boolean | undefined;
  /** ばねの設定． */
  spring?: Partial<SpringConfig> | undefined;
}

const DEFAULT_FILL = "rgba(20, 24, 28, 0.54)";
const DEFAULT_PADDING = 10;
const DEFAULT_RADIUS = 12;
const MAX_PADDING = 120;
const MAX_RADIUS = 200;
const MAX_LENGTH = 10_000;
const RECT_REST = { restDistance: 0.2, restSpeed: 0.5 };
const DEPTH_REST = { restDistance: 0.002, restSpeed: 0.01 };
const RIM_GAP = 4;
const RIM_WIDTH = 2;

/** 要素に余白を足した範囲を，コンテナの中での位置で求める． */
export function resolveFocusRect(
  frame: LocalFrame,
  target: HTMLElement,
  padding: number,
  radius: number,
): WellFocusRect {
  const { x, y, width, height } = toLocalRect(frame, target.getBoundingClientRect());
  return {
    x: x - padding,
    y: y - padding,
    width: width + padding * 2,
    height: height + padding * 2,
    radius,
  };
}

/** 覆いは中身の手前に，窪みは後ろに描く． */
function toLayer(style: WellStyle): CanvasLayer {
  return style === "spotlight" ? "front" : "back";
}

/** 注目させたい範囲を示す照明と窪み． */
export class Well {
  readonly #stage: InkStage;
  readonly #x: SpringValue;
  readonly #y: SpringValue;
  readonly #width: SpringValue;
  readonly #height: SpringValue;
  readonly #radius: SpringValue;
  readonly #depth: SpringValue;
  readonly #springs: readonly SpringValue[];
  #options: WellOptions = {};
  #style: WellStyle = "spotlight";
  #fill = DEFAULT_FILL;
  #padding = DEFAULT_PADDING;
  #defaultRadius = DEFAULT_RADIUS;
  #isOpen: boolean;
  #target: HTMLElement | null = null;

  constructor(container: HTMLElement, options: WellOptions = {}) {
    this.#applyLook(options);
    this.#isOpen = options.open ?? false;

    const spring = toSpring(options.spring ?? {});
    const createLength = (): SpringValue => new SpringValue(0, { ...spring, ...RECT_REST });
    this.#x = createLength();
    this.#y = createLength();
    this.#width = createLength();
    this.#height = createLength();
    this.#radius = createLength();
    this.#depth = new SpringValue(this.#isOpen ? 1 : 0, { ...spring, ...DEPTH_REST });
    this.#springs = [this.#x, this.#y, this.#width, this.#height, this.#radius, this.#depth];

    this.#stage = new InkStage(
      container,
      {
        step: (deltaSeconds) => this.#step(deltaSeconds),
        settle: () => this.#springs.forEach((spring) => spring.jumpTo(spring.target)),
        isSettled: () => this.#springs.every((spring) => spring.isAtRest()),
        measure: () => this.#followTarget(),
        draw: (context, width, height) => this.#draw(context, width, height),
      },
      { layer: toLayer(this.#style), isPinned: true, isRounded: true },
    );
    this.#stage.start();
  }

  /** 要素に注目させる．コンテナの大きさが変わると，要素の位置を測り直す． */
  focusElement(target: HTMLElement): void {
    if (this.#stage.isDisposed || !target) {
      return;
    }
    this.#target = target;
    this.#aim(this.#measureTarget(target));
    this.#show();
  }

  /** コンテナの中の範囲に注目させる． */
  focusRect(rect: WellFocusRect): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#target = null;
    this.#aim(rect);
    this.#show();
  }

  /** 注目をやめて開き，全体を覆う． */
  cover(): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#target = null;
    const x = this.#x.target + this.#width.target / 2;
    const y = this.#y.target + this.#height.target / 2;
    this.#aim({ x, y, width: 0, height: 0 });
    this.#show();
  }

  /** 最後に注目した範囲のまま開く．まだ注目していなければ，全体を覆う． */
  open(): void {
    if (this.#stage.isDisposed) {
      return;
    }
    // 閉じている間に，要素が動いていることがある．
    this.#aimAtTarget();
    this.#show();
  }

  /** 覆いや窪みを閉じる． */
  clear(): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#isOpen = false;
    this.#depth.target = 0;
    this.#stage.move();
  }

  /** 見た目の設定を変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る． */
  configure(options: Omit<WellOptions, "open">): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#applyLook(options);
    const spring = toSpring(this.#options.spring ?? {});
    for (const value of this.#springs) {
      value.setSpring(spring);
    }
    this.#aimAtTarget();
    this.#stage.setLayer(toLayer(this.#style));
    this.#stage.update();
  }

  /** 現在の状態を返す． */
  getSnapshot(): WellSnapshot {
    return {
      open: this.#isOpen,
      depth: this.#depth.current,
      rect: {
        x: this.#x.current,
        y: this.#y.current,
        width: this.#width.current,
        height: this.#height.current,
        radius: this.#radius.current,
      },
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
    this.#target = null;
  }

  #applyLook(changes: WellOptions): void {
    this.#options = mergeOptions(this.#options, changes);
    const { style, fill, padding, radius } = this.#options;
    this.#style = style ?? "spotlight";
    this.#fill = fill ?? DEFAULT_FILL;
    this.#padding = clampFinite(padding, 0, MAX_PADDING, DEFAULT_PADDING);
    this.#defaultRadius = clampFinite(radius, 0, MAX_RADIUS, DEFAULT_RADIUS);
  }

  #show(): void {
    this.#isOpen = true;
    this.#depth.target = 1;
    this.#stage.move();
  }

  #measureTarget(target: HTMLElement): WellFocusRect {
    return resolveFocusRect(this.#stage.measureFrame(), target, this.#padding, this.#defaultRadius);
  }

  #aim({ x, y, width, height, radius }: WellFocusRect): void {
    this.#x.target = clampFinite(x, -MAX_LENGTH, MAX_LENGTH, 0);
    this.#y.target = clampFinite(y, -MAX_LENGTH, MAX_LENGTH, 0);
    this.#width.target = clampFinite(width, 0, MAX_LENGTH, 0);
    this.#height.target = clampFinite(height, 0, MAX_LENGTH, 0);
    this.#radius.target = clampFinite(radius, 0, MAX_RADIUS, this.#defaultRadius);
    const isHidden = this.#depth.current <= DEPTH_REST.restDistance;
    const hasHole = this.#width.current > 0 && this.#height.current > 0;
    if (isHidden) {
      // 見えていない間に前の位置から動かすと，開いた直後に別の場所から滑ってくる．
      this.#jumpToTarget();
    } else if (!hasHole) {
      // 全体を覆っている状態からは，対象の中心に穴を開けて広げる．
      this.#x.current = this.#x.target + this.#width.target / 2;
      this.#y.current = this.#y.target + this.#height.target / 2;
    }
  }

  #jumpToTarget(): void {
    for (const spring of this.#springs) {
      if (spring !== this.#depth) {
        spring.jumpTo(spring.target);
      }
    }
  }

  /** 大きさが変わったときに，注目している要素の位置を測り直す． */
  #followTarget(): void {
    const isMoving = this.#stage.isRunning;
    if (this.#aimAtTarget() && !isMoving) {
      this.#jumpToTarget();
    }
  }

  /** 注目している要素の位置を測り直す．文書から外れた要素は測れないため，最後の範囲を残す． */
  #aimAtTarget(): boolean {
    if (!this.#target?.isConnected) {
      return false;
    }
    this.#aim(this.#measureTarget(this.#target));
    return true;
  }

  #step(deltaSeconds: number): boolean {
    let isMoving = false;
    for (const spring of this.#springs) {
      isMoving = spring.step(deltaSeconds) || isMoving;
    }
    return isMoving;
  }

  #draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    const depth = clampFinite(this.#depth.current, 0, 1, 0);
    if (depth <= DEPTH_REST.restDistance) {
      return;
    }
    context.globalAlpha = depth;
    context.fillStyle = this.#fill;
    context.beginPath();
    if (this.#style === "spotlight") {
      context.rect(0, 0, width, height);
    }
    this.#traceHole(context, 0);
    context.fill("evenodd");
    if (this.#style === "crater") {
      context.strokeStyle = this.#fill;
      context.lineWidth = RIM_WIDTH;
      context.beginPath();
      this.#traceHole(context, RIM_GAP * depth);
      context.stroke();
    }
  }

  #traceHole(context: CanvasRenderingContext2D, outset: number): void {
    const width = this.#width.current;
    const height = this.#height.current;
    if (width <= 0 || height <= 0) {
      return;
    }
    const radius = clampFinite(this.#radius.current, 0, Math.min(width, height) / 2, 0);
    context.roundRect(
      this.#x.current - this.#stage.scrollX - outset,
      this.#y.current - this.#stage.scrollY - outset,
      width + outset * 2,
      height + outset * 2,
      radius + outset,
    );
  }
}

/** 注目させたい範囲を示す照明や窪みを，要素に付ける． */
export function createWell(container: HTMLElement, options?: WellOptions): Well {
  return new Well(container, options);
}
