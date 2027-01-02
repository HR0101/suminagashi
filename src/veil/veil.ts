// 任意の 4 辺（top / bottom / left / right）から，たわみ・波打ち・せり出しを行う液体の膜を描く．
// pull-to-refresh，スワイプドロワー，シート端のオーバースクロール，画面遷移カーテン等に使う．

import { placeBackdrop, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { notifyListeners, startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** 液体の膜が生える辺． */
export type VeilEdge = "top" | "bottom" | "left" | "right";

export type VeilListener = (progress: number) => void;

export interface VeilSettings {
  /** 液体の塗り．文字列・グラデーション・パターンを指定できる．既定は "#14181c"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 表面の張り（0〜1）．大きいほど幅広くなだらかにたわむ．既定は 0.5． */
  tension?: number | undefined;
  /** せり出しの速さ（秒）．既定は 0.5． */
  response?: number | undefined;
  /** 減衰比．既定は 0.85． */
  dampingRatio?: number | undefined;
  /** OSの「視差効果を減らす」設定に従い，たわみと波を省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

export interface VeilOptions extends VeilSettings {
  /** 液体の膜が生える辺．既定は "top"． */
  edge?: VeilEdge | undefined;
  /** 初期のせり出し割合（0〜1）．既定は 0． */
  progress?: number | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_TENSION = 0.5;
const DEFAULT_RESPONSE = 0.5;
const DEFAULT_DAMPING_RATIO = 0.85;
const MAX_PIXEL_RATIO = 2;
const SEGMENT_COUNT = 24;
const WAVE_MODES = 5;
const WAVE_BASE_SPEED = 420;
const PULL_MIN_SIGMA = 0.14;
const PULL_MAX_SIGMA = 0.42;
const OVERSCAN = 1;
const PROGRESS_REST = { restDistance: 0.0005, restSpeed: 0.005 };
const PULL_REST = { restDistance: 0.2, restSpeed: 2 };
const PLACE_REST = { restDistance: 0.002, restSpeed: 0.02 };
const WAVE_REST = { restDistance: 0.15, restSpeed: 1.5 };
const HIDE_EPSILON = 0.05;

function clampUnit(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} には有限の数値を指定してください（受け取った値: ${value}）`);
  }
  return Math.min(Math.max(value, 0), 1);
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} には有限の数値を指定してください（受け取った値: ${value}）`);
  }
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function readPixelRatio(): number {
  const ratio =
    typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
      ? devicePixelRatio
      : 1;
  return Math.min(Math.max(ratio, 1), MAX_PIXEL_RATIO);
}

/** 任意の 4 辺からたわみ・せり出し・波打ちで動く液体の膜． */
export class Veil {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #stopReducedMotionWatch: () => void;
  readonly #edge: VeilEdge;
  readonly #progress: SpringValue;
  readonly #pullAmount: SpringValue;
  readonly #pullPlace: SpringValue;
  readonly #waves: SpringValue[];
  readonly #listeners = new Set<VeilListener>();
  readonly #completion = new Completion(
    () => this.#progress.isAtRest() && this.#pullAmount.isAtRest(),
    () => this.#waves.some((wave) => !wave.isAtRest()),
  );
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #tension = DEFAULT_TENSION;
  #response = DEFAULT_RESPONSE;
  #dampingRatio = DEFAULT_DAMPING_RATIO;
  #respectsReducedMotion = true;
  #isPulling = false;
  #width = 0;
  #height = 0;
  #across = 0;
  #along = 0;
  #pixelRatio = 0;
  #isDisposed = false;

  constructor(container: HTMLElement, options: VeilOptions = {}) {
    const initialProgress = clampUnit(options.progress ?? 0, "progress");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，液体カーテンを描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#edge = options.edge ?? "top";
    this.#progress = new SpringValue(initialProgress, {
      response: DEFAULT_RESPONSE,
      dampingRatio: DEFAULT_DAMPING_RATIO,
      ...PROGRESS_REST,
    });
    this.#pullAmount = new SpringValue(0, { response: 0.36, dampingRatio: 0.58, ...PULL_REST });
    this.#pullPlace = new SpringValue(0.5, { response: 0.25, dampingRatio: 0.9, ...PLACE_REST });
    this.#waves = Array.from(
      { length: WAVE_MODES },
      (_, order) =>
        new SpringValue(0, {
          response: 0.42 - order * 0.04,
          dampingRatio: 0.26 + order * 0.03,
          ...WAVE_REST,
        }),
    );
    this.configure(options);
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    canvas.style.borderRadius = "inherit";
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#wake());
    this.#fit();
  }

  /** 現在のせり出し割合（0〜1）． */
  get progress(): number {
    return Math.min(Math.max(this.#progress.current, 0), 1);
  }

  /**
   * せり出し割合を目標値へ動かす．
   * @param progress 目標割合（0〜1）．
   */
  to(progress: number): void {
    if (this.#isDisposed) {
      return;
    }
    const clamped = clampUnit(progress, "progress");
    if (this.#isReduced()) {
      // 同じ値を渡されるたびに描き直したり，引いている途中の状態を消したりしない．
      if (this.#progress.current !== clamped || this.#progress.target !== clamped) {
        this.#completion.begin();
        this.set(clamped);
      }
      return;
    }
    const delta = clamped - this.#progress.target;
    // 同じ割合を渡されるたびに起こすと，通知の中から呼ばれたときに止まらなくなる．
    if (delta === 0) {
      return;
    }
    this.#progress.target = clamped;
    this.#completion.begin();
    this.#injectWave(0.5, delta * WAVE_BASE_SPEED * 0.8);
    this.#wake();
  }

  /** 動きを伴わずにせり出し割合を設定する． */
  set(progress: number): void {
    if (this.#isDisposed) {
      return;
    }
    const clamped = clampUnit(progress, "progress");
    this.#isPulling = false;
    this.#completion.release();
    this.#progress.target = clamped;
    this.#settle();
    this.#draw(0);
    this.#notify();
  }

  /** コンテナ全体を覆う位置（1）へ動かす． */
  open(): void {
    this.to(1);
  }

  /** 辺に収まる位置（0）へ戻す． */
  close(): void {
    this.to(0);
  }

  /**
   * 辺の一部を引いてたわませる．release() で弾性的に戻り波打つ．
   * @param amountPx 内側へ引く量（px）．
   * @param place 辺に沿った位置（0〜1）．既定は中央（0.5）．
   */
  pull(amountPx: number, place = 0.5): void {
    if (this.#isDisposed) {
      return;
    }
    assertFinite(amountPx, "amountPx");
    const safePlace = clampUnit(place, "place");
    this.#isPulling = true;
    this.#completion.hold();
    this.#pullAmount.jumpTo(Math.max(amountPx, 0));
    this.#pullPlace.jumpTo(safePlace);
    this.#draw(0);
  }

  /** pull() で引いた液体を離し，表面張力で波打ちながら戻す． */
  release(): void {
    if (this.#isDisposed || !this.#isPulling) {
      return;
    }
    this.#isPulling = false;
    this.#completion.release();
    this.#completion.begin(true);
    const amount = this.#pullAmount.current;
    const place = this.#pullPlace.current;
    this.#pullAmount.target = 0;
    if (this.#isReduced()) {
      this.#pullAmount.jumpTo(0);
      this.#draw(0);
      return;
    }
    if (amount > 0) {
      this.#injectWave(place, -amount * 4.5);
    }
    this.#wake();
  }

  /** 辺に局所的な波を与える． */
  push(strength = 1, place = Math.random()): void {
    if (this.#isDisposed) {
      return;
    }
    assertFinite(strength, "strength");
    const safePlace = clampUnit(place, "place");
    if (this.#isReduced()) {
      return;
    }
    this.#injectWave(safePlace, strength * WAVE_BASE_SPEED);
    this.#completion.begin(true);
    this.#wake();
  }

  /** 塗り・張り・ばね速度などの設定を更新する． */
  configure(settings: VeilSettings): void {
    if (this.#isDisposed) {
      return;
    }
    if (settings.fill !== undefined) {
      this.#fill = settings.fill;
    }
    if (settings.tension !== undefined) {
      this.#tension = clampUnit(settings.tension, "tension");
    }
    if (settings.response !== undefined) {
      this.#response = positiveOr(settings.response, DEFAULT_RESPONSE);
    }
    if (settings.dampingRatio !== undefined) {
      this.#dampingRatio = positiveOr(settings.dampingRatio, DEFAULT_DAMPING_RATIO);
    }
    if (settings.respectReducedMotion !== undefined) {
      this.#respectsReducedMotion = settings.respectReducedMotion;
    }
    this.#progress.setSpring({ response: this.#response, dampingRatio: this.#dampingRatio });
    this.#draw(0);
  }

  /** 動作中に現在の progress を受け取るリスナーを登録する． */
  onUpdate(listener: VeilListener): () => void {
    if (this.#isDisposed) {
      return () => {};
    }
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** 膜を消し，コンテナのスタイルと監視を元に戻す． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#stopReducedMotionWatch();
    this.#backdrop.remove();
    this.#listeners.clear();
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  /** 動きを省き，目標の位置で静止した状態にする．引いている間は，引いた形を残す． */
  #settle(): void {
    this.#progress.jumpTo(this.#progress.target);
    if (!this.#isPulling) {
      this.#pullAmount.jumpTo(0);
    }
    for (const wave of this.#waves) {
      wave.jumpTo(0);
    }
  }

  #injectWave(place: number, speed: number): void {
    const sigma = PULL_MIN_SIGMA + this.#tension * (PULL_MAX_SIGMA - PULL_MIN_SIGMA);
    this.#waves.forEach((wave, order) => {
      const mode = order + 1;
      const weight = 1 / (mode * (1 + sigma * order));
      wave.velocity += speed * weight * Math.cos(mode * Math.PI * place);
    });
  }

  #fit(): void {
    if (this.#isDisposed) {
      return;
    }
    const width = this.#container.clientWidth;
    const height = this.#container.clientHeight;
    const ratio = readPixelRatio();
    if (width === this.#width && height === this.#height && ratio === this.#pixelRatio) {
      return;
    }
    this.#width = width;
    this.#height = height;
    this.#pixelRatio = ratio;
    const isHorizontal = this.#edge === "left" || this.#edge === "right";
    this.#across = isHorizontal ? width : height;
    this.#along = isHorizontal ? height : width;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    this.#applyTransform(ratio, width, height);
    this.#draw(0);
  }

  #applyTransform(ratio: number, width: number, height: number): void {
    const context = this.#context;
    switch (this.#edge) {
      case "left":
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        break;
      case "right":
        context.setTransform(-ratio, 0, 0, ratio, width * ratio, 0);
        break;
      case "top":
        context.setTransform(0, ratio, ratio, 0, 0, 0);
        break;
      case "bottom":
        context.setTransform(0, -ratio, ratio, 0, 0, height * ratio);
        break;
    }
  }

  #wake(): void {
    if (!this.#isDisposed) {
      startTask(this.#advance, "update");
    }
  }

  #notify(): void {
    notifyListeners(this.#listeners, this.progress);
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    if (this.#isDisposed) {
      return false;
    }
    if (this.#isReduced()) {
      // 動いている途中で設定が変わった場合も，残りの動きを省く．
      this.#settle();
    }
    let isMoving = this.#progress.step(deltaSeconds);
    if (!this.#isPulling) {
      isMoving = this.#pullAmount.step(deltaSeconds) || isMoving;
    }
    isMoving = this.#pullPlace.step(deltaSeconds) || isMoving;
    for (const wave of this.#waves) {
      isMoving = wave.step(deltaSeconds) || isMoving;
    }
    startTask(this.#draw, "render");
    this.#notify();
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed || this.#across <= 0 || this.#along <= 0) {
      return false;
    }
    const ratio = readPixelRatio();
    if (ratio !== this.#pixelRatio) {
      this.#fit();
      return false;
    }
    const context = this.#context;
    context.clearRect(-OVERSCAN, -OVERSCAN, this.#across + OVERSCAN * 2, this.#along + OVERSCAN * 2);

    const base = this.#progress.current * this.#across;
    const pull = this.#pullAmount.current;
    const hasWave = this.#waves.some((wave) => Math.abs(wave.current) > HIDE_EPSILON);
    if (base <= HIDE_EPSILON && pull <= HIDE_EPSILON && !hasWave) {
      return false;
    }
    if (this.#isReduced() && pull <= HIDE_EPSILON) {
      context.fillStyle = this.#fill;
      context.fillRect(0, 0, Math.min(Math.max(base, 0), this.#across), this.#along);
      return false;
    }
    this.#traceMembrane(base, pull, this.#pullPlace.current);
    context.fillStyle = this.#fill;
    context.fill();
    return false;
  };

  #traceMembrane(base: number, pull: number, place: number): void {
    const context = this.#context;
    const sigma = PULL_MIN_SIGMA + this.#tension * (PULL_MAX_SIGMA - PULL_MIN_SIGMA);
    const step = this.#along / SEGMENT_COUNT;
    const evaluate = (s: number): { x: number; slope: number } => {
      const diff = s - place;
      const gauss = Math.exp(-(diff * diff) / (sigma * sigma));
      let x = base + pull * gauss;
      let dxDs = pull * gauss * ((-2 * diff) / (sigma * sigma));
      for (let order = 0; order < this.#waves.length; order++) {
        const mode = order + 1;
        const amp = this.#waves[order]!.current;
        const angle = mode * Math.PI * s;
        x += amp * Math.cos(angle);
        dxDs += -amp * mode * Math.PI * Math.sin(angle);
      }
      return { x: Math.max(x, 0), slope: dxDs / SEGMENT_COUNT };
    };

    context.beginPath();
    context.moveTo(-OVERSCAN, 0);
    let previous = evaluate(0);
    context.lineTo(previous.x, 0);
    for (let index = 1; index <= SEGMENT_COUNT; index++) {
      const next = evaluate(index / SEGMENT_COUNT);
      const y = index * step;
      context.bezierCurveTo(
        previous.x + previous.slope / 3,
        y - (step * 2) / 3,
        next.x - next.slope / 3,
        y - step / 3,
        next.x,
        y,
      );
      previous = next;
    }
    context.lineTo(-OVERSCAN, this.#along);
    context.closePath();
  }
}

/**
 * container の任意の辺からたわみ・波打ち・せり出しを行う液体膜を作成する．
 * @param container 液体膜を配置する親要素．
 * @param options 辺・色・張り・速度などの設定．
 * @returns せり出し・たわみ制御と破棄を行う Veil インスタンス．
 */
export function createVeil(container: HTMLElement, options: VeilOptions = {}): Veil {
  return new Veil(container, options);
}
