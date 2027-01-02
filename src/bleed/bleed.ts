// 文章の行に沿って墨が滲む，ハイライト・下線・打ち消し・黒塗りを描く．

import { InkStage, clampFinite, toLocalPoint, type CanvasLayer } from "../core/backdrop.js";
import { DEFAULT_SPRING, type SpringConfig } from "../core/springSolver.js";
import { SpringValue } from "../core/springValue.js";

/** Bleedの描画スタイル． */
export type BleedStyle = "marker" | "underline" | "strike" | "redact";

/** コンテナの中での，1行分の範囲（px）． */
export interface BleedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Bleedの現在の状態． */
export interface BleedSnapshot {
  readonly progress: number;
  readonly active: boolean;
  /** 見つかった行の数． */
  readonly rectCount: number;
}

export interface BleedOptions {
  /** 対象となるテキスト要素．省くと，コンテナの中のすべての文字を対象にする． */
  target?: HTMLElement | undefined;
  /**
   * 描画スタイル．既定は "marker"．
   * "redact" だけは文字の手前に描く．文字そのものはHTMLに残り，コピーや読み上げもできるため，
   * 機密情報を隠す目的には使えない．
   */
  style?: BleedStyle | undefined;
  /** 墨の色．既定は半透明の藍墨．"redact" の既定は，文字が透けない濃い墨． */
  fill?: string | undefined;
  /** 初期の滲み進捗（0〜1）．既定は 0． */
  progress?: number | undefined;
  /** 対象にする行数の上限（1〜1000）．既定は 200． */
  maxRects?: number | undefined;
  /** 線の太さ．行の高さに対する割合（underline / strike 用）．既定は 0.14． */
  thicknessRatio?: number | undefined;
  /** 縁の揺らぎの幅（px）．既定は 2.5． */
  roughness?: number | undefined;
  /** ばねの設定． */
  spring?: Partial<SpringConfig> | undefined;
}

const DEFAULT_FILL = "rgba(31, 75, 115, 0.22)";
const DEFAULT_REDACT_FILL = "#14181c";
const DEFAULT_MAX_RECTS = 200;
const DEFAULT_THICKNESS_RATIO = 0.14;
const DEFAULT_ROUGHNESS = 2.5;
const PROGRESS_REST = { restDistance: 0.001, restSpeed: 0.005 };
const MIN_RECT_SIZE = 0.5;
const INK_PADDING_X = 3;
const INK_PADDING_Y = 1;
const MIN_LINE_THICKNESS = 1.5;
const STRIKE_POSITION = 0.52;
// 縦にこの割合以上重なっている断片は，同じ行にあるとみなす．
const SAME_LINE_OVERLAP = 0.5;

/** 行をつなぐ間だけ書き換える，1行分の範囲． */
type MutableRect = { -readonly [Key in keyof BleedRect]: BleedRect[Key] };

/** 文字の断片が，すでに見つけた行の続きかどうか．離れた位置にある別の段の文字とはつながない． */
function isSameLine(line: BleedRect, piece: BleedRect): boolean {
  const height = Math.min(line.height, piece.height);
  const overlap =
    Math.min(line.y + line.height, piece.y + piece.height) - Math.max(line.y, piece.y);
  const gap = Math.max(line.x, piece.x) - Math.min(line.x + line.width, piece.x + piece.width);
  return overlap >= height * SAME_LINE_OVERLAP && gap <= height;
}

function extendLine(line: MutableRect, piece: BleedRect): void {
  const right = Math.max(line.x + line.width, piece.x + piece.width);
  const bottom = Math.max(line.y + line.height, piece.y + piece.height);
  line.x = Math.min(line.x, piece.x);
  line.y = Math.min(line.y, piece.y);
  line.width = right - line.x;
  line.height = bottom - line.y;
}

/** 文字の断片の，画面上での範囲を順に返す．文字がない要素（画像など）では，要素の枠を返す． */
function* listPieces(target: HTMLElement): Generator<DOMRect> {
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let hasText = false;
  while (walker.nextNode()) {
    // 要素ごとに測ると，段落全体の枠や，入れ子の要素との重なりが混ざる．
    range.selectNodeContents(walker.currentNode);
    for (const rect of range.getClientRects()) {
      hasText = true;
      yield rect;
    }
  }
  if (!hasText) {
    yield* target.getClientRects();
  }
}

/** 文章を行に分け，コンテナの中での範囲を求める．半透明の色が濃くならないよう，同じ行は1つにまとめる． */
export function collectLineRects(
  container: HTMLElement,
  target: HTMLElement,
  maxRects: number,
): BleedRect[] {
  const origin = toLocalPoint(container, 0, 0);
  const lines: MutableRect[] = [];
  for (const { left, top, width, height } of listPieces(target)) {
    if (width < MIN_RECT_SIZE || height < MIN_RECT_SIZE) {
      continue;
    }
    const piece = { x: left + origin.x, y: top + origin.y, width, height };
    const line = lines.at(-1);
    if (line && isSameLine(line, piece)) {
      extendLine(line, piece);
    } else if (lines.length < maxRects) {
      lines.push(piece);
    } else {
      break;
    }
  }
  return lines;
}

/** 全体の進捗（0〜1）を，先頭の行から順に行ごとの進捗へ分ける．result を渡すと，それを使い回す． */
export function computeLineProgress(
  rects: readonly BleedRect[],
  totalProgress: number,
  result: number[] = [],
): number[] {
  const progress = clampFinite(totalProgress, 0, 1, 0);
  let remaining = 0;
  for (const { width } of rects) {
    remaining += width * progress;
  }
  result.length = rects.length;
  for (let index = 0; index < rects.length; index++) {
    const { width } = rects[index]!;
    // 進捗が1のときに，足し算の誤差で最後の行が欠けるのを防ぐ．
    result[index] = progress === 1 ? 1 : clampFinite(remaining / width, 0, 1, 0);
    remaining -= width;
  }
  return result;
}

/** 黒塗りだけは，文字が見えないように手前へ描く． */
function toLayer(style: BleedStyle): CanvasLayer {
  return style === "redact" ? "front" : "back";
}

/** 文章の行に沿って墨が滲む表現． */
export class Bleed {
  readonly #container: HTMLElement;
  readonly #target: HTMLElement;
  readonly #stage: InkStage;
  readonly #progress: SpringValue;
  readonly #lineProgress: number[] = [];
  #style: BleedStyle;
  #fill: string | undefined;
  #maxRects: number;
  #thicknessRatio: number;
  #roughness: number;
  #rects: BleedRect[] = [];

  constructor(container: HTMLElement, options: BleedOptions = {}) {
    this.#container = container;
    this.#target = options.target ?? container;
    this.#style = options.style ?? "marker";
    this.#fill = options.fill;
    this.#maxRects = toMaxRects(options.maxRects);
    this.#thicknessRatio = toThicknessRatio(options.thicknessRatio);
    this.#roughness = toRoughness(options.roughness);
    this.#progress = new SpringValue(clampFinite(options.progress ?? 0, 0, 1, 0), {
      ...DEFAULT_SPRING,
      ...options.spring,
      ...PROGRESS_REST,
    });
    this.#stage = new InkStage(
      container,
      {
        step: (deltaSeconds) => this.#progress.step(deltaSeconds),
        settle: () => this.#progress.jumpTo(this.#progress.target),
        isSettled: () => this.#progress.isAtRest(),
        measure: () => this.#measure(),
        draw: (context) => this.#draw(context),
      },
      { layer: toLayer(this.#style), isPinned: true },
    );
    this.#stage.refresh();
  }

  /** 滲みの進捗（0〜1）を変える． */
  setProgress(progress: number): void {
    this.#progress.target = clampFinite(progress, 0, 1, 0);
    this.#stage.update();
  }

  /** 最後まで滲ませる． */
  reveal(): void {
    this.setProgress(1);
  }

  /** 滲みを引く． */
  clear(): void {
    this.setProgress(0);
  }

  /** 見た目の設定を変える．省いた項目は今の値のまま残る． */
  configure(options: Omit<BleedOptions, "target" | "progress">): void {
    this.#style = options.style ?? this.#style;
    this.#fill = options.fill ?? this.#fill;
    this.#thicknessRatio = toThicknessRatio(options.thicknessRatio, this.#thicknessRatio);
    this.#roughness = toRoughness(options.roughness, this.#roughness);
    if (options.spring) {
      this.#progress.setSpring(options.spring);
    }
    const maxRects = toMaxRects(options.maxRects, this.#maxRects);
    if (maxRects !== this.#maxRects) {
      this.#maxRects = maxRects;
      this.refreshRects();
    }
    this.#stage.setLayer(toLayer(this.#style));
    this.#stage.update();
  }

  /** 大きさが変わらずに文章や折り返しだけが変わったときに，行を測り直す． */
  refreshRects(): void {
    this.#stage.refresh();
  }

  /** 現在の状態を返す． */
  getSnapshot(): BleedSnapshot {
    return {
      progress: this.#progress.current,
      active: this.#stage.isRunning,
      rectCount: this.#rects.length,
    };
  }

  /** 描くのをやめ，要素のスタイルを元に戻す．以後の指示は無視される． */
  dispose(): void {
    this.#stage.dispose();
    this.#rects = [];
  }

  #measure(): void {
    this.#rects = collectLineRects(this.#container, this.#target, this.#maxRects);
  }

  #draw(context: CanvasRenderingContext2D): void {
    const progress = this.#progress.current;
    if (progress <= PROGRESS_REST.restDistance) {
      return;
    }
    context.fillStyle =
      this.#fill ?? (this.#style === "redact" ? DEFAULT_REDACT_FILL : DEFAULT_FILL);
    context.translate(-this.#stage.scrollX, -this.#stage.scrollY);
    const lineProgress = computeLineProgress(this.#rects, progress, this.#lineProgress);
    for (let index = 0; index < this.#rects.length; index++) {
      if (lineProgress[index]! > 0) {
        this.#drawLine(context, this.#rects[index]!, lineProgress[index]!, index);
      }
    }
  }

  #drawLine(
    context: CanvasRenderingContext2D,
    rect: BleedRect,
    progress: number,
    index: number,
  ): void {
    const { top, bottom } = this.#resolveBand(rect);
    const left = rect.x - INK_PADDING_X;
    const right = rect.x + (rect.width + INK_PADDING_X) * progress;
    const middleX = (left + right) / 2;
    const wave = Math.sin((index + 1) * 1.7 + progress * Math.PI);
    // 黒塗りの縁が内側へ揺れると文字の上下が見えるため，外側にだけ揺らす．
    const wobble = this.#roughness * 0.45 * (this.#style === "redact" ? Math.abs(wave) : wave);
    const bulge = this.#roughness * 0.6 * (1 - progress);

    context.beginPath();
    context.moveTo(left, top);
    context.quadraticCurveTo(middleX, top - wobble, right, top + bulge * 0.3);
    context.quadraticCurveTo(right + bulge, (top + bottom) / 2, right, bottom - bulge * 0.3);
    context.quadraticCurveTo(middleX, bottom + wobble, left, bottom);
    context.closePath();
    context.fill();
  }

  /** スタイルごとの，塗る帯の上端と下端． */
  #resolveBand({ y, height }: BleedRect): { top: number; bottom: number } {
    const thickness = Math.max(MIN_LINE_THICKNESS, height * this.#thicknessRatio);
    switch (this.#style) {
      case "underline":
        return { top: y + height - thickness, bottom: y + height };
      case "strike": {
        const middle = y + height * STRIKE_POSITION;
        return { top: middle - thickness / 2, bottom: middle + thickness / 2 };
      }
      default:
        return { top: y - INK_PADDING_Y, bottom: y + height + INK_PADDING_Y };
    }
  }
}

function toMaxRects(value: number | undefined, fallback = DEFAULT_MAX_RECTS): number {
  return Math.floor(clampFinite(value ?? fallback, 1, 1000, fallback));
}

function toThicknessRatio(value: number | undefined, fallback = DEFAULT_THICKNESS_RATIO): number {
  return clampFinite(value ?? fallback, 0.04, 0.5, fallback);
}

function toRoughness(value: number | undefined, fallback = DEFAULT_ROUGHNESS): number {
  return clampFinite(value ?? fallback, 0, 12, fallback);
}

/** 文章の行に沿って墨が滲む表現を，要素に付ける． */
export function createBleed(container: HTMLElement, options?: BleedOptions): Bleed {
  return new Bleed(container, options);
}
