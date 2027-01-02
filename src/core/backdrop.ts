// 要素の背面（または前面）にCanvasを1枚置く．すべてのパターンから使う．

import { Completion } from "./completion.js";
import { startTask, stopTask, type FrameTask } from "./frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "./motionPreference.js";
import { toSpring, type SpringConfig } from "./springSolver.js";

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
  // 監視を使えない環境では，container に手を付ける前に失敗させる．
  const observer = new ResizeObserver(onResize);
  canvas.style.cssText = CANVAS_STYLE;
  canvas.setAttribute("aria-hidden", "true");
  holdStyle(container);
  container.append(canvas);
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

/** 画面上の位置と大きさを，Canvasの中での値に直すための基準． */
export interface LocalFrame {
  /** Canvasの左上の，画面上での位置（px）． */
  readonly left: number;
  readonly top: number;
  /** CSSの transform などによる，表示の倍率． */
  readonly scaleX: number;
  readonly scaleY: number;
}

/** Canvasの中での範囲（px）． */
export interface LocalRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * container に置いたCanvasの，画面上での位置と倍率を測る．
 * Canvasは枠線の内側から始まり，中身と一緒にスクロールする．
 */
export function measureFrame(container: HTMLElement): LocalFrame {
  const { left, top, width, height } = container.getBoundingClientRect();
  const scaleX = toScale(width, container.offsetWidth);
  const scaleY = toScale(height, container.offsetHeight);
  const { clientLeft = 0, clientTop = 0, scrollLeft = 0, scrollTop = 0 } = container;
  return {
    left: left + (clientLeft - scrollLeft) * scaleX,
    top: top + (clientTop - scrollTop) * scaleY,
    scaleX,
    scaleY,
  };
}

/** 表示中の長さと本来の長さから倍率を求める．本来の長さは整数に丸められるため，1px未満の差は無視する． */
function toScale(shown: number, actual: number): number {
  return shown > 0 && actual > 0 && Math.abs(shown - actual) >= 1 ? shown / actual : 1;
}

/** 画面上の範囲（getBoundingClientRect の結果など）を，Canvasの中での範囲に直す． */
export function toLocalRect(
  { left, top, scaleX, scaleY }: LocalFrame,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
): LocalRect {
  return {
    x: (rect.left - left) / scaleX,
    y: (rect.top - top) / scaleY,
    width: rect.width / scaleX,
    height: rect.height / scaleY,
  };
}

/** 画面上の位置を，container に置いたCanvasの左上からの位置（px）に直す． */
export function toLocalPoint(
  container: HTMLElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const { left, top, scaleX, scaleY } = measureFrame(container);
  return { x: (clientX - left) / scaleX, y: (clientY - top) / scaleY };
}

/** 画面の画素の細かさ．わからない環境では1とみなす． */
export function readPixelRatio(): number {
  return typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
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

/** 有限の数値なら範囲に収め，そうでなければ（省かれた場合も） fallback を返す． */
export function clampFinite(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  return value !== undefined && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

/**
 * 今の設定に変更を重ねる．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る．
 * ばねは，片方の値だけを渡したときに，もう片方を今の値のまま残す．
 * 不正なばねはここで断り，呼び出し側の今の設定に混ざらないようにする．
 */
export function mergeOptions<Options extends { spring?: Partial<SpringConfig> | undefined }>(
  current: Options,
  changes: Options,
): Options {
  const spring = changes.spring && { ...current.spring, ...changes.spring };
  if (spring) {
    toSpring(spring);
  }
  return { ...current, ...changes, ...(spring && { spring }) };
}

/** InkStage から呼ばれる，パターンごとの処理． */
export interface InkStageHooks {
  /** 値を1フレーム分進める．まだ動きが残っている間は true を返す． */
  step(deltaSeconds: number): boolean;
  /**
   * 動きを減らす設定のときと，見えていないときに呼ばれる．途中の動きを省き，行き先の状態にする．
   * isHidden は，見えていないときに true になる．
   */
  settle(isHidden: boolean): void;
  /** これ以上，描き直す必要がないかどうか． */
  isSettled(): boolean;
  /** 指示した行き先に着いたかどうか．isSettled と違うときだけ渡す． */
  hasArrived?(): boolean;
  /** 揺れが残っているかどうか．揺らすこと自体を指示できるパターンだけが渡す． */
  isSwaying?(): boolean;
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
 * 作った直後は何も描かない．パターン側の準備が済んだら start を呼ぶ．
 */
export class InkStage {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #hooks: InkStageHooks;
  readonly #backdrop: Backdrop;
  /** 指示した動きの終わりを知らせる役． */
  readonly completion = new Completion(
    () => this.#hooks.hasArrived?.() ?? this.#hooks.isSettled(),
    () => this.#hooks.isSwaying?.() ?? false,
  );
  readonly #isPinned: boolean;
  readonly #isRounded: boolean;
  #visibility: IntersectionObserver | undefined;
  #forgetPreference: (() => void) | undefined;
  #width = 0;
  #height = 0;
  #sourceRatio = 0;
  #scrollX = 0;
  #scrollY = 0;
  #scrollSigns: ScrollSigns = { x: 1, y: 1 };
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
    this.#canvas = document.createElement("canvas");
    const context = this.#canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，液体を描けません");
    }
    this.#container = container;
    this.#context = context;
    this.#hooks = hooks;
    this.#isPinned = isPinned;
    this.#isRounded = isRounded;
    this.#backdrop = placeBackdrop(container, this.#canvas, () => this.refresh());
    this.setLayer(layer);
    this.#runOrDispose(() => this.#listen());
  }

  /** パターン側の準備が済んだあとに1回だけ呼び，最初の絵を描く． */
  start(): void {
    this.#runOrDispose(() => this.refresh());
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

  /**
   * 画面上の位置を，コンテナの中身の左上からの位置に直すための基準．
   * Canvas自身を測るため，行内要素の枠線や折り返しがあっても，描く場所とずれない．
   */
  measureFrame(): LocalFrame {
    const { left, top, scaleX, scaleY } = measureFrame(this.#canvas);
    return {
      left: left - this.#scrollX * scaleX,
      top: top - this.#scrollY * scaleY,
      scaleX,
      scaleY,
    };
  }

  setLayer(layer: CanvasLayer): void {
    this.#canvas.style.zIndex = LAYER_ORDER[layer];
  }

  /**
   * 指示を受けて行き先を変えたあとに呼ぶ．update に加えて，動きの終わりを待てるようにする．
   * @param isSway 揺らすこと自体が指示のときに true を渡す．
   */
  move(isSway = false): void {
    if (isSway) {
      this.completion.begin(true);
    } else {
      this.completion.beginIfMoving();
    }
    this.update();
  }

  /** 値や行き先を変えたあとに呼ぶ．動きが残っていればループを始め，なければ1回だけ描く． */
  update(): void {
    if (this.#isDisposed) {
      return;
    }
    // 描画ループを使えない環境でも，行き先の状態だけは描く．
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      this.#hooks.settle(!this.#isVisible);
    }
    // 見えていなくても1フレームは動かし，その中で行き先の状態にする．表示と同時に指示を受けたときは，
    // 見えたという知らせがあとから届くため，ここで済ませると，見えるはずの動きまで省いてしまう．
    this.#isRunning = !this.#hooks.isSettled();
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
    this.completion.dispose();
    this.#isRunning = false;
    stopTask(this.#advance);
    this.#forgetPreference?.();
    this.#visibility?.disconnect();
    this.#container.removeEventListener("scroll", this.#handleScroll);
    this.#backdrop.remove();
  }

  /** 準備の途中で失敗したら，置いたCanvasや変えたスタイルを残さずに，失敗を知らせる． */
  #runOrDispose(prepare: () => void): void {
    try {
      prepare();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  /** スクロール，動きを減らす設定，見えているかどうかの変化を受け取る． */
  #listen(): void {
    const container = this.#container;
    if (this.#isPinned) {
      container.addEventListener("scroll", this.#handleScroll, { passive: true });
    }
    this.#forgetPreference = onReducedMotionChange(() => this.update());
    if (typeof IntersectionObserver === "function") {
      this.#visibility = new IntersectionObserver((entries) => {
        this.#isVisible = entries.at(-1)?.isIntersecting ?? true;
        this.update();
      });
      this.#visibility.observe(container);
    }
    // 行内要素は大きさの変化が通知されないため，折り返しを決めている親を見張る．
    if (isInline(container) && container.parentElement) {
      this.#backdrop.observer.observe(container.parentElement);
    }
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    const isMoving = this.#isVisible ? this.#hooks.step(deltaSeconds) : this.#skipToEnd();
    if (this.#isDisposed) {
      return false;
    }
    if (readPixelRatio() !== this.#sourceRatio) {
      this.#fit();
    }
    this.#draw();
    this.#isRunning = this.#isVisible && (isMoving || !this.#hooks.isSettled());
    return this.#isRunning;
  };

  /** 見えていない間の動きを省く．続きの動きは残らない． */
  #skipToEnd(): boolean {
    this.#hooks.settle(true);
    return false;
  }

  readonly #handleScroll = (): void => {
    this.#pin();
    this.#draw();
  };

  #fit(): void {
    this.#place();
    // Canvas自身の大きさを測ると，行内要素（span など）でも，拡大中の要素でも正しい値になる．
    this.#width = clampFinite(this.#canvas.clientWidth, 0, Infinity, 0);
    this.#height = clampFinite(this.#canvas.clientHeight, 0, Infinity, 0);
    this.#sourceRatio = readPixelRatio();
    const ratio = clampFinite(this.#sourceRatio, 1, MAX_PIXEL_RATIO, 1);
    const pixels = this.#width * this.#height * ratio * ratio;
    const scale = ratio * Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(pixels, 1)));
    this.#canvas.width = Math.round(this.#width * scale);
    this.#canvas.height = Math.round(this.#height * scale);
  }

  /** Canvasを置く範囲と角丸を，コンテナの今の形に合わせる． */
  #place(): void {
    const container = this.#container;
    const { style } = this.#canvas;
    if (this.#isRounded) {
      style.borderRadius = readInnerRadius(container);
    }
    if (this.#isPinned) {
      this.#scrollSigns = readScrollSigns(container);
    }
    if (isInline(container)) {
      coverFragments(container, this.#canvas);
    }
  }

  #pin(): void {
    if (!this.#isPinned) {
      return;
    }
    const container = this.#container;
    const { style } = this.#canvas;
    // 前にずらしたCanvasを残したまま測ると，それ自身が中身の大きさに含まれてしまう．
    style.transform = "";
    const maxX = container.scrollWidth - this.#width;
    const maxY = container.scrollHeight - this.#height;
    // 中身が縮んでいると，大きさを測った時点でスクロール量も変わるため，あとから読む．
    this.#scrollX = clampScroll(container.scrollLeft, maxX, this.#scrollSigns.x);
    this.#scrollY = clampScroll(container.scrollTop, maxY, this.#scrollSigns.y);
    if (this.#scrollX !== 0 || this.#scrollY !== 0) {
      style.transform = `translate(${this.#scrollX}px, ${this.#scrollY}px)`;
    }
  }

  #draw(): void {
    const { width, height } = this.#canvas;
    const context = this.#context;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    // 大きさを測る前のCanvasには，ブラウザの既定の画素数（300×150）が入っている．
    if (!(width > 0 && height > 0 && this.#width > 0 && this.#height > 0)) {
      return;
    }
    context.setTransform(width / this.#width, 0, 0, height / this.#height, 0, 0);
    context.save();
    this.#hooks.draw(context, this.#width, this.#height);
    context.restore();
  }
}

/** 縦と横のスクロール量が，正と負のどちらへ増えるか． */
interface ScrollSigns {
  readonly x: 1 | -1;
  readonly y: 1 | -1;
}

/** 右から左へ書く文章，縦書き，逆順に並べる flex では，中身が逆側へあふれ，スクロール量が負になる． */
function readScrollSigns(container: HTMLElement): ScrollSigns {
  const { direction, writingMode = "", display = "", flexDirection } = getComputedStyle(container);
  const isFlex = display.includes("flex");
  const isInlineReversed = (direction === "rtl") !== (isFlex && flexDirection === "row-reverse");
  const isBlockReversed = writingMode.endsWith("-rl") !== (isFlex && flexDirection === "column-reverse");
  const inline = isInlineReversed ? -1 : 1;
  const block = isBlockReversed ? -1 : 1;
  return !writingMode || writingMode.startsWith("horizontal")
    ? { x: inline, y: block }
    : { x: block, y: inline };
}

/** 端を越えて引っ張られている間にCanvasを動かすと，スクロールできる範囲が広がるため，端に留める． */
function clampScroll(value: number, max: number, sign: 1 | -1): number {
  return clampFinite(value * sign, 0, Math.max(max, 0), 0) * sign || 0;
}

function isInline(container: HTMLElement): boolean {
  return getComputedStyle(container).display === "inline";
}

/**
 * 行の途中で折り返した行内要素では，Canvasの範囲が最初の行の左端から最後の行の右端までになり，
 * 幅がなくなることがある．すべての行を囲む範囲に広げる．
 */
function coverFragments(container: HTMLElement, canvas: HTMLCanvasElement): void {
  const { style } = canvas;
  Object.assign(style, { left: "0", top: "0", width: "100%", height: "100%" });
  if (container.getClientRects().length <= 1) {
    return;
  }
  const { scaleX, scaleY } = measureFrame(container);
  const base = { ...measureFrame(canvas), scaleX, scaleY };
  const { x, y, width, height } = toLocalRect(base, container.getBoundingClientRect());
  Object.assign(style, {
    left: `${x}px`,
    top: `${y}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
}

/**
 * 枠線の内側の角丸を求める．枠線があると内側の角は外側より小さく曲がるため，
 * 外側の値をそのまま使うと四隅に隙間が残る．
 */
function readInnerRadius(container: HTMLElement): string {
  const style = getComputedStyle(container);
  const readBorder = (side: "Top" | "Right" | "Bottom" | "Left"): number =>
    Number.parseFloat(style[`border${side}Width`]) || 0;
  const top = readBorder("Top");
  const right = readBorder("Right");
  const bottom = readBorder("Bottom");
  const left = readBorder("Left");
  const { offsetWidth, offsetHeight } = container;
  if (top + right + bottom + left === 0) {
    return "inherit";
  }
  const corners = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((radius) => {
    const [x = "", y = x] = radius.split(" ");
    return [toRadiusPixels(x, offsetWidth), toRadiusPixels(y, offsetHeight)] as const;
  });
  const [topLeft, topRight, bottomRight, bottomLeft] = corners as [Corner, Corner, Corner, Corner];
  // 隣り合う角丸の合計が辺より長いとき，ブラウザはすべての角丸を同じ割合で縮める．
  const shrink = Math.min(
    1,
    offsetWidth / (topLeft[0] + topRight[0]),
    offsetWidth / (bottomLeft[0] + bottomRight[0]),
    offsetHeight / (topLeft[1] + bottomLeft[1]),
    offsetHeight / (topRight[1] + bottomRight[1]),
  );
  if (!Number.isFinite(shrink)) {
    return "inherit";
  }
  const toInner = (radius: number, border: number): string =>
    `${Math.max(radius * shrink - border, 0)}px`;
  const horizontal = [left, right, right, left].map((border, i) => toInner(corners[i]![0], border));
  const vertical = [top, top, bottom, bottom].map((border, i) => toInner(corners[i]![1], border));
  return `${horizontal.join(" ")} / ${vertical.join(" ")}`;
}

/** 角丸の，横と縦の半径（px）． */
type Corner = readonly [x: number, y: number];

function toRadiusPixels(value: string, length: number): number {
  const parsed = Number.parseFloat(value);
  return value.endsWith("%") ? (parsed / 100) * length : parsed;
}
