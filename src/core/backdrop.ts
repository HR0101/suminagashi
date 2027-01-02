// 要素の背面（または前面）にCanvasを1枚置く．すべてのパターンから使う．

import { startTask, stopTask, type FrameTask } from "./frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "./motionPreference.js";

/** Canvasを置く場所．"back" は要素の中身の後ろ，"front" は中身の手前． */
export type CanvasLayer = "back" | "front";

export interface Backdrop {
  /** 大きさの変化を見張る．container のほかに監視したい要素があれば，これに加える． */
  readonly observer: ResizeObserver;
  /** Canvasを取り除き，container のスタイルを元に戻す． */
  remove(): void;
}

/** Canvasを置いている間だけ変えるスタイルの，元の値．1つの要素に複数のCanvasを置くことがある． */
interface HeldStyle {
  canvasCount: number;
  readonly original: { position: string; isolation: string };
}

// 要素の背後に置くため，重なりの順番を負にする．margin は，利用者側のCSSに影響されないように消す．
const CANVAS_STYLE =
  "position:absolute;inset:0;width:100%;height:100%;margin:0;z-index:-1;pointer-events:none";
// 重なりは container の中で完結するため，最大の値にしても container の外には影響しない．
const LAYER_ORDER: Readonly<Record<CanvasLayer, string>> = { back: "-1", front: "2147483647" };

// これより細かく描いても見た目がほとんど変わらないため，描く画素の数に上限を設ける．
const MAX_PIXEL_RATIO = 2;
const MAX_CANVAS_PIXELS = 4_096_000;

const heldStyles = new WeakMap<HTMLElement, HeldStyle>();

/** onResize は，監視を始めた直後にも1回呼ばれる． */
export function placeBackdrop(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  onResize: () => void,
): Backdrop {
  canvas.style.cssText = CANVAS_STYLE;
  canvas.setAttribute("aria-hidden", "true");
  holdStyle(container);
  container.append(canvas);
  const observer = new ResizeObserver(onResize);
  observer.observe(container);
  return {
    observer,
    remove() {
      observer.disconnect();
      canvas.remove();
      releaseStyle(container);
    },
  };
}

/**
 * 画面上の位置を，背面のCanvasの左上からの位置（px）に直す．
 * Canvasは枠線の内側から始まり，中身と一緒にスクロールする．
 */
export function toLocalPoint(
  container: HTMLElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const { left, top } = container.getBoundingClientRect();
  return {
    x: clientX - left - (container.clientLeft ?? 0) + (container.scrollLeft ?? 0),
    y: clientY - top - (container.clientTop ?? 0) + (container.scrollTop ?? 0),
  };
}

function holdStyle(container: HTMLElement): void {
  const { style } = container;
  const held = heldStyles.get(container) ?? {
    canvasCount: 0,
    original: { position: style.position, isolation: style.isolation },
  };
  held.canvasCount++;
  heldStyles.set(container, held);
  if (getComputedStyle(container).position === "static") {
    style.position = "relative";
  }
  // 重なりの順番を container の中で完結させ，Canvasが container の背景より奥に隠れるのを防ぐ．
  style.isolation = "isolate";
}

/** 最後の1枚が取り除かれたときに，元のスタイルへ戻す． */
function releaseStyle(container: HTMLElement): void {
  const held = heldStyles.get(container);
  if (held && --held.canvasCount === 0) {
    Object.assign(container.style, held.original);
    heldStyles.delete(container);
  }
}

/** 有限の数値なら範囲に収め，そうでなければ fallback を返す． */
export function clampFinite(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** InkStage から呼ばれる，パターンごとの処理． */
export interface InkStageHooks {
  /** 値を1フレーム分進める．まだ動きが残っている間は true を返す． */
  step(deltaSeconds: number): boolean;
  /** 動きを減らす設定のときに呼ばれる．途中の動きを省き，行き先の状態にする． */
  settle(): void;
  /** これ以上，描き直す必要がないかどうか． */
  isSettled(): boolean;
  /** 消去済みのCanvasに描く．座標の単位は，CanvasのCSS上の大きさと同じ px． */
  draw(context: CanvasRenderingContext2D, width: number, height: number): void;
  /** 大きさが変わり，描き直す直前に呼ばれる． */
  measure?(): void;
}

export interface InkStageOptions {
  /** 既定は "back"． */
  layer?: CanvasLayer;
  /** container がスクロールしても，Canvasを見えている範囲に留める．既定は false． */
  isPinned?: boolean;
  /** container の角丸に合わせてCanvasを切り取る．既定は false． */
  isRounded?: boolean;
}

/**
 * 1枚のCanvasに描くパターンの，大きさ・見えているかどうか・動きを減らす設定・描画ループをまとめて扱う．
 * 作った直後は何も描かない．パターン側の準備が済んだら refresh を呼ぶ．
 */
export class InkStage {
  readonly #container: HTMLElement;
  readonly #canvas = document.createElement("canvas");
  readonly #context: CanvasRenderingContext2D;
  readonly #hooks: InkStageHooks;
  readonly #backdrop: Backdrop;
  readonly #visibility: IntersectionObserver;
  readonly #isPinned: boolean;
  readonly #forgetPreference: () => void;
  #width = 0;
  #height = 0;
  #sourceRatio = 0;
  #scrollX = 0;
  #scrollY = 0;
  #isVisible = true;
  #isRunning = false;
  #isDisposed = false;

  constructor(
    container: HTMLElement,
    hooks: InkStageHooks,
    { layer = "back", isPinned = false, isRounded = false }: InkStageOptions = {},
  ) {
    if (!container) {
      throw new TypeError("液体を描く要素が見つかりません");
    }
    const context = this.#canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，液体を描けません");
    }
    this.#container = container;
    this.#context = context;
    this.#hooks = hooks;
    this.#isPinned = isPinned;
    this.#backdrop = placeBackdrop(container, this.#canvas, () => this.refresh());
    this.setLayer(layer);
    if (isRounded) {
      this.#canvas.style.borderRadius = "inherit";
    }
    if (isPinned) {
      container.addEventListener("scroll", this.#handleScroll, { passive: true });
    }
    this.#forgetPreference = onReducedMotionChange(() => this.update());
    this.#visibility = new IntersectionObserver((entries) => {
      this.#isVisible = entries.at(-1)?.isIntersecting ?? true;
      this.update();
    });
    this.#visibility.observe(container);
  }

  /** 描画ループで動いている最中かどうか． */
  get isRunning(): boolean {
    return this.#isRunning;
  }

  get isDisposed(): boolean {
    return this.#isDisposed;
  }

  /** Canvasの，CSS上の高さ（px）． */
  get height(): number {
    return this.#height;
  }

  /** 見えている範囲に留めているときの，中身がスクロールした量（px）． */
  get scrollX(): number {
    return this.#scrollX;
  }

  get scrollY(): number {
    return this.#scrollY;
  }

  setLayer(layer: CanvasLayer): void {
    this.#canvas.style.zIndex = LAYER_ORDER[layer];
  }

  /** 値や行き先を変えたあとに呼ぶ．動きが残っていればループを始め，なければ1回だけ描く． */
  update(): void {
    if (this.#isDisposed) {
      return;
    }
    if (prefersReducedMotion()) {
      this.#hooks.settle();
    }
    this.#isRunning = this.#isVisible && !this.#hooks.isSettled();
    if (this.#isRunning) {
      startTask(this.#advance, "render");
    } else {
      stopTask(this.#advance);
      this.#draw();
    }
  }

  /** 大きさを測り直して描く． */
  refresh(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#fit();
    this.#pin();
    this.#hooks.measure?.();
    this.#draw();
  }

  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#isRunning = false;
    stopTask(this.#advance);
    this.#forgetPreference();
    this.#visibility.disconnect();
    if (this.#isPinned) {
      this.#container.removeEventListener("scroll", this.#handleScroll);
    }
    this.#backdrop.remove();
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    const isMoving = this.#hooks.step(deltaSeconds);
    if (devicePixelRatio !== this.#sourceRatio) {
      this.#fit();
    }
    this.#draw();
    this.#isRunning = isMoving || !this.#hooks.isSettled();
    return this.#isRunning;
  };

  readonly #handleScroll = (): void => {
    this.#pin();
    this.#draw();
  };

  #fit(): void {
    // Canvas自身の大きさを測ると，行内要素（span など）でも，拡大中の要素でも正しい値になる．
    this.#width = this.#canvas.clientWidth;
    this.#height = this.#canvas.clientHeight;
    this.#sourceRatio = devicePixelRatio;
    const ratio = clampFinite(devicePixelRatio, 1, MAX_PIXEL_RATIO, 1);
    const pixels = this.#width * this.#height * ratio * ratio;
    const scale = ratio * Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(pixels, 1)));
    this.#canvas.width = Math.round(this.#width * scale);
    this.#canvas.height = Math.round(this.#height * scale);
  }

  #pin(): void {
    if (!this.#isPinned) {
      return;
    }
    const { scrollLeft, scrollTop, scrollWidth, scrollHeight } = this.#container;
    // 端を越えて引っ張られている間にCanvasを動かすと，スクロールできる範囲が広がってしまう．
    this.#scrollX = clampScroll(scrollLeft, scrollWidth - this.#width);
    this.#scrollY = clampScroll(scrollTop, scrollHeight - this.#height);
    const isScrolled = this.#scrollX !== 0 || this.#scrollY !== 0;
    this.#canvas.style.transform = isScrolled
      ? `translate(${this.#scrollX}px, ${this.#scrollY}px)`
      : "";
  }

  #draw(): void {
    const { width, height } = this.#canvas;
    const context = this.#context;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    if (width === 0 || height === 0) {
      return;
    }
    context.setTransform(width / this.#width, 0, 0, height / this.#height, 0, 0);
    context.save();
    this.#hooks.draw(context, this.#width, this.#height);
    context.restore();
  }
}

/** 右から左へ書く言語では，スクロール量が負の値になる． */
function clampScroll(value: number, max: number): number {
  const limit = Math.max(max, 0);
  return Math.min(Math.max(value, -limit), limit);
}
