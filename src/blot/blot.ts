// 指定した位置から墨が広がり，要素を覆う・現す遷移や，墨の染みを描く．

import { InkStage, clampFinite, mergeOptions, type CanvasLayer } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { toSpring, type SpringConfig } from "../core/springSolver.js";
import { SpringValue } from "../core/springValue.js";

/** Blotの描画スタイル． */
export type BlotStyle = "bleed" | "stamp" | "iris" | "wash";

/** 墨が広がり始める位置．左上が (0, 0)，右下が (1, 1)． */
export interface BlotOrigin {
  readonly x: number;
  readonly y: number;
}

/** Blotの現在の状態． */
export interface BlotSnapshot {
  readonly progress: number;
  readonly reveal: boolean;
  readonly active: boolean;
}

export interface BlotOptions {
  /** 描画スタイル．既定は "bleed"． */
  style?: BlotStyle | undefined;
  /** 墨の色．既定は "#14181c"． */
  fill?: string | undefined;
  /** true にすると，全体を覆った状態から始まり，広がった範囲だけ中身が現れる．既定は false． */
  reveal?: boolean | undefined;
  /**
   * 墨を描く場所．"front" は中身の手前に描いて覆い，"back" は背景として描く．
   * 既定は "front"．"stamp" だけは，文字が読めるように "back" になる．
   */
  layer?: CanvasLayer | undefined;
  /** 初期の進捗（0〜1）．既定は 0． */
  progress?: number | undefined;
  /** 墨が広がり始める位置．既定は中央（0.5, 0.5）． */
  origin?: BlotOrigin | undefined;
  /** 輪郭の揺らぎの大きさ（0〜0.25）．既定は 0.08． */
  irregularity?: number | undefined;
  /** ばねの設定． */
  spring?: Partial<SpringConfig> | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_IRREGULARITY = 0.08;
const CENTER = 0.5;
const PROGRESS_REST = { restDistance: 0.001, restSpeed: 0.005 };
const CONTOUR_SEGMENTS = 48;
const STAMP_SCALE = 0.52;
// 輪郭は線分で近似するため，円より少し内側を通る．その分だけ大きく描く．
const COVER_MARGIN = 1.02;
// 大きめに描く分だけ，広がりきる前に隅まで届く．線分で近似した輪郭が，円の内側を通る分は差し引く．
const COVERED_PROGRESS = 1 / (COVER_MARGIN * Math.cos(Math.PI / CONTOUR_SEGMENTS));
// "wash" は濃さも一緒に変わるため，濃くなりきるまで下が透けて見える．
const COVERED_WASH_PROGRESS = 1 - PROGRESS_REST.restDistance;
// これより弾むばねでは，一度覆ったあとに縁が戻って隅が見えるため，静止するまで待つ．
const MIN_STEADY_DAMPING = 0.75;

/** 起点から最も遠い隅までの距離． */
export function computeCoverRadius(width: number, height: number, origin: BlotOrigin): number {
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
    return 0;
  }
  const { x, y } = toOrigin(origin);
  return Math.hypot(Math.max(x, 1 - x) * width, Math.max(y, 1 - y) * height);
}

/** 位置を要素の中に収める．省いた場合は中央にする． */
function toOrigin(origin?: BlotOrigin): BlotOrigin {
  return { x: clampFinite(origin?.x, 0, 1, CENTER), y: clampFinite(origin?.y, 0, 1, CENTER) };
}

/** 指定した位置から墨が広がる表現． */
export class Blot {
  readonly #stage: InkStage;
  readonly #progress: SpringValue;
  #options: BlotOptions = {};
  #style: BlotStyle = "bleed";
  #fill = DEFAULT_FILL;
  #isReveal = false;
  #origin: BlotOrigin;
  #irregularity = DEFAULT_IRREGULARITY;
  /** covered で待っている間だけ見張る． */
  readonly #cover = new Completion(() => this.#isCovered() || !this.#willCover());

  constructor(container: HTMLElement, options: BlotOptions = {}) {
    this.#applyLook(options);
    this.#origin = toOrigin(options.origin);
    this.#progress = new SpringValue(clampFinite(options.progress, 0, 1, 0), {
      ...options.spring,
      ...PROGRESS_REST,
    });
    this.#stage = new InkStage(
      container,
      {
        step: (deltaSeconds) => this.#progress.step(deltaSeconds),
        settle: () => this.#progress.jumpTo(this.#progress.target),
        isSettled: () => this.#progress.isAtRest(),
        draw: (context, width, height) => this.#draw(context, width, height),
      },
      { layer: this.#resolveLayer(), isPinned: true, isRounded: true },
    );
    this.#stage.start();
  }

  /** 墨を広げる．origin を渡すと，その位置から広がる． */
  spread(origin: BlotOrigin = this.#origin): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#origin = toOrigin(origin);
    this.setProgress(1);
  }

  /** 墨を縮める．origin を渡すと，その位置へ縮む． */
  retract(origin: BlotOrigin = this.#origin): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#origin = toOrigin(origin);
    this.setProgress(0);
  }

  /** 進捗（0〜1）を変える． */
  setProgress(progress: number): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#progress.target = clampFinite(progress, 0, 1, 0);
    this.#stage.move();
  }

  /** 広がり始める位置を変える． */
  setOrigin(origin: BlotOrigin): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#origin = toOrigin(origin);
    this.#stage.update();
  }

  /** 見た目の設定を変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る． */
  configure(options: Omit<BlotOptions, "progress">): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#applyLook(options);
    if ("origin" in options) {
      this.#origin = toOrigin(options.origin);
    }
    this.#progress.setSpring(toSpring(this.#options.spring ?? {}));
    this.#stage.setLayer(this.#resolveLayer());
    this.#stage.update();
  }

  /** 現在の状態を返す． */
  getSnapshot(): BlotSnapshot {
    return {
      progress: this.#progress.current,
      reveal: this.#isReveal,
      active: this.#stage.isRunning,
    };
  }

  /**
   * 墨が要素全体を覆うまで待つ．静止するまで待つ settled より早く終わるため，覆った裏で画面を切り替えられる．
   * 途中で縮めたとき，破棄したとき，全体を覆わない使い方（style が "stamp"，または reveal）では false になる．
   */
  async covered(): Promise<boolean> {
    if (this.#willCover() && !this.#isCovered()) {
      this.#cover.begin();
    }
    return (await this.#cover.settled()) && this.#willCover() && this.#isCovered();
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
    this.#cover.dispose();
    this.#stage.dispose();
  }

  #applyLook(changes: BlotOptions): void {
    this.#options = mergeOptions(this.#options, changes);
    const { style, fill, reveal, irregularity } = this.#options;
    this.#style = style ?? "bleed";
    this.#fill = fill ?? DEFAULT_FILL;
    this.#isReveal = reveal ?? false;
    this.#irregularity = clampFinite(irregularity, 0, 0.25, DEFAULT_IRREGULARITY);
  }

  get #isStamp(): boolean {
    return this.#style === "stamp" && !this.#isReveal;
  }

  get #coveredProgress(): number {
    return this.#style === "wash" ? COVERED_WASH_PROGRESS : COVERED_PROGRESS;
  }

  #willCover(): boolean {
    const isCovering = !this.#isReveal && this.#style !== "stamp";
    return isCovering && this.#progress.target >= this.#coveredProgress;
  }

  #isCovered(): boolean {
    const { dampingRatio } = toSpring(this.#options.spring ?? {});
    const isSteady = dampingRatio >= MIN_STEADY_DAMPING || this.#progress.isAtRest();
    return isSteady && this.#progress.current >= this.#coveredProgress;
  }

  #resolveLayer(): CanvasLayer {
    return this.#options.layer ?? (this.#isStamp ? "back" : "front");
  }

  #draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    const progress = clampFinite(this.#progress.current, 0, 1, 0);
    context.fillStyle = this.#fill;
    if (this.#isReveal) {
      context.fillRect(0, 0, width, height);
      context.globalCompositeOperation = "destination-out";
      // 半透明の墨でも完全に取り除けるよう，くり抜く側は不透明にする．
      context.fillStyle = "#000";
    }
    if (progress <= PROGRESS_REST.restDistance) {
      return;
    }
    if (this.#style === "wash" && !this.#isReveal) {
      context.globalAlpha = progress;
    }
    this.#traceBlot(context, width, height, progress);
    context.fill();
  }

  #traceBlot(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    progress: number,
  ): void {
    const isStamp = this.#isStamp;
    const wobble =
      this.#style === "iris" ? 0 : this.#irregularity * (isStamp ? 1.25 : 1 - progress * 0.45);
    // 広がりきったときに隅が残らないよう，輪郭の最もへこんだ部分が隅に届く大きさにする．
    const scale = isStamp ? STAMP_SCALE : COVER_MARGIN / (1 - wobble);
    const radius = computeCoverRadius(width, height, this.#origin) * scale * progress;
    const centerX = this.#origin.x * width;
    const centerY = this.#origin.y * height;
    context.beginPath();
    if (wobble === 0) {
      context.arc(centerX, centerY, radius, 0, Math.PI * 2);
      return;
    }
    for (let index = 0; index < CONTOUR_SEGMENTS; index++) {
      const angle = (index / CONTOUR_SEGMENTS) * Math.PI * 2;
      // 係数の合計が1なので，波の高さは -1〜1 に収まる．
      const wave =
        Math.sin(angle * 3 + progress * 2.1) * 0.55 +
        Math.cos(angle * 5 - progress * 1.4) * 0.3 +
        Math.sin(angle * 7 + 0.8) * 0.15;
      const reach = radius * (1 + wobble * wave);
      context.lineTo(centerX + Math.cos(angle) * reach, centerY + Math.sin(angle) * reach);
    }
    context.closePath();
  }
}

/** 指定した位置から墨が広がる表現を，要素に付ける． */
export function createBlot(container: HTMLElement, options?: BlotOptions): Blot {
  return new Blot(container, options);
}
