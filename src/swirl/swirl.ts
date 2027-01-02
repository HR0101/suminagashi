// ローダー・進捗リング・AIオーブ・スケルトンシマーを，要素背面の墨流し表現として描く．
// ring は位相差付きの粘性回転と確定進捗へのシームレス移行，orb は低次フーリエ閉曲線，shimmer は波打つ墨帯を担当する．

import { placeBackdrop, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** Swirl の表示スタイル．"ring" はスピナー／進捗リング，"orb" は呼吸する墨滴，"shimmer" は波打つスケルトン帯． */
export type SwirlStyle = "ring" | "orb" | "shimmer";

export interface SwirlOptions {
  /** 表示スタイル．既定は "ring"． */
  style?: SwirlStyle | undefined;
  /** 墨の塗りまたは線の色．文字列・グラデーション・パターンを指定できる．既定は "#14181c"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 初期の動作状態．false を指定すると停止状態で生成し描画ループを回さない．既定は true． */
  active?: boolean | undefined;
  /** 進捗割合（0〜1）または不確定モード（null）．主に "ring" で使用する．既定は null． */
  progress?: number | null | undefined;
  /** 回転・脈動・通過の速さの倍率（0より大きい値）．既定は 1． */
  speed?: number | undefined;
  /** style が "ring" のときの基準線幅（px）．既定は 3． */
  lineWidth?: number | undefined;
  /** "ring" や "orb" の基準半径（px）．省略時はコンテナ短辺に合わせて自動調整する． */
  radius?: number | undefined;
  /** 粘性うねり・輪郭ゆらぎの強さ（0〜1）．既定は 0.45． */
  wobble?: number | undefined;
  /** 起動・停止・進捗切替に対するばねの応答時間（秒）．既定は 0.42． */
  response?: number | undefined;
  /** OSの「視差効果を減らす」設定に従い，回転やうねりを止めるかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

const DEFAULT_STYLE: SwirlStyle = "ring";
const DEFAULT_FILL = "#14181c";
const DEFAULT_SPEED = 1;
const DEFAULT_LINE_WIDTH = 3;
const DEFAULT_WOBBLE = 0.45;
const DEFAULT_RESPONSE = 0.42;

const TWO_PI = Math.PI * 2;
const TOP_ANGLE = -Math.PI / 2;
const MAX_PIXEL_RATIO = 2;
const AUTO_RADIUS_RATIO = 0.34;
const HIDE_EPSILON = 0.005;
const CATMULL_ROM_TENSION = 6;

const RING_SPIN_RATE = 3.4;
const RING_CYCLE_RATE = 2.6;
const RING_PHASE_LAG = 0.85;
const RING_MIN_SWEEP = 0.38;
const RING_MAX_SWEEP = 4.55;
const RING_MOD_GAIN = 0.42;
const RING_REDUCED_SWEEP = Math.PI * 1.35;
const RING_TRACK_ALPHA = 0.14;
const RING_TAIL_LAG = 0.22;
const RING_TAIL_RATIO = 0.42;
const RING_MIN_ARC = 0.001;
const RING_ALIGN_EPSILON = 0.05;
const RING_PULSE_SPIN = 1.1;

const ORB_SAMPLES = 24;
const ORB_BREATH_RATE = 1.9;
const ORB_BREATH_AMP = 0.055;
const ORB_HALO_SCALE = 1.13;
const ORB_HALO_ALPHA = 0.22;
const ORB_REDUCED_ALPHA = 0.72;
const ORB_FREQS = [2, 3, 4, 5] as const;
const ORB_RATES = [1.1, -1.45, 1.85, -2.35] as const;
const ORB_PHASES = [0, 1.7, 3.1, 4.8] as const;
const ORB_WOBBLE_SCALE = 0.13;

const SHIMMER_RATE = 0.72;
const SHIMMER_SEGMENTS = 8;
const SHIMMER_BASE_ALPHA = 0.09;
const SHIMMER_BAND_ALPHA = 0.15;
const SHIMMER_CORE_ALPHA = 0.17;
const SHIMMER_REDUCED_ALPHA = 0.14;
const SHIMMER_BAND_RATIO = 0.34;
const SHIMMER_MAX_BAND = 160;
const SHIMMER_MIN_BAND = 28;
const SHIMMER_SLANT_RATIO = 0.25;
const SHIMMER_WAVE_RATIO = 0.22;
const SHIMMER_MAX_WAVE = 18;

const REST = { restDistance: 0.002, restSpeed: 0.015 };
const MAX_PULSE_STRENGTH = 3;
const PULSE_IMPULSE = 5.5;

const SHIMMER_LAYERS = [
  [0.5, 1, 0, SHIMMER_BAND_ALPHA, 0.08],
  [0.22, 0.85, 0.5, SHIMMER_CORE_ALPHA, 0.1],
] as const;

function clampUnit(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function resolveProgress(value: number | null | undefined, fallback: number | null): number | null {
  if (value === undefined) {
    return fallback;
  }
  if (value === null) {
    return null;
  }
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
}

function readPixelRatio(): number {
  const ratio =
    typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
      ? devicePixelRatio
      : 1;
  return Math.min(Math.max(ratio, 1), MAX_PIXEL_RATIO);
}

function nearestTopAngle(angle: number): number {
  const offset = (((angle - TOP_ANGLE) % TWO_PI) + TWO_PI) % TWO_PI;
  return offset < RING_ALIGN_EPSILON ? angle - offset : angle + (TWO_PI - offset);
}

function strokeArc(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  start: number,
  end: number,
  alpha: number,
): void {
  context.globalAlpha = alpha;
  context.beginPath();
  context.arc(cx, cy, radius, start, end);
  context.stroke();
}

function pickIndex(index: number, count: number, closed: boolean): number {
  return closed ? ((index % count) + count) % count : Math.min(Math.max(index, 0), count - 1);
}

/** Catmull-Rom 補間で点列を滑らかな 3 次ベジェ曲線として接続する． */
function traceCatmullRom(
  context: CanvasRenderingContext2D,
  xs: Float64Array,
  ys: Float64Array,
  count: number,
  closed: boolean,
): void {
  const segments = closed ? count : count - 1;
  for (let i = 0; i < segments; i++) {
    const p0 = pickIndex(i - 1, count, closed);
    const p1 = pickIndex(i, count, closed);
    const p2 = pickIndex(i + 1, count, closed);
    const p3 = pickIndex(i + 2, count, closed);
    context.bezierCurveTo(
      xs[p1]! + (xs[p2]! - xs[p0]!) / CATMULL_ROM_TENSION,
      ys[p1]! + (ys[p2]! - ys[p0]!) / CATMULL_ROM_TENSION,
      xs[p2]! - (xs[p3]! - xs[p1]!) / CATMULL_ROM_TENSION,
      ys[p2]! - (ys[p3]! - ys[p1]!) / CATMULL_ROM_TENSION,
      xs[p2]!,
      ys[p2]!,
    );
  }
}

/** 要素の背面に，ローダー・進捗リング・オーブ・スケルトンシマーを描く． */
export class Swirl {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #visibility: IntersectionObserver | undefined;
  readonly #stopMotionWatch: () => void;

  readonly #presence: SpringValue;
  readonly #pulse: SpringValue;
  readonly #detBlend: SpringValue;
  readonly #detStart: SpringValue;
  readonly #detSweep: SpringValue;
  readonly #completion = new Completion(
    () => this.#hasArrived(),
    () => !this.#pulse.isAtRest(),
  );

  #style: SwirlStyle = DEFAULT_STYLE;
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #active: boolean;
  #progress: number | null;
  #speed = DEFAULT_SPEED;
  #lineWidth = DEFAULT_LINE_WIDTH;
  #radius: number | undefined;
  #wobble = DEFAULT_WOBBLE;
  #response = DEFAULT_RESPONSE;
  #respectsReducedMotion = true;

  #spinAngle = TOP_ANGLE;
  #elapsed = 0;
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  #isVisible = true;
  #isDisposed = false;

  constructor(container: HTMLElement, options: SwirlOptions = {}) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，Swirl を描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#active = options.active ?? true;
    this.#progress = resolveProgress(options.progress, null);

    const response = positiveOr(options.response, DEFAULT_RESPONSE);
    const initialSweep = (this.#progress ?? 0) * TWO_PI;
    this.#presence = new SpringValue(this.#active ? 1 : 0, { response, dampingRatio: 1, ...REST });
    this.#pulse = new SpringValue(0, { response: response * 0.9, dampingRatio: 0.44, ...REST });
    this.#detBlend = new SpringValue(this.#progress !== null ? 1 : 0, { response, dampingRatio: 1, ...REST });
    this.#detStart = new SpringValue(TOP_ANGLE, { response, dampingRatio: 0.95, ...REST });
    this.#detSweep = new SpringValue(initialSweep, { response, dampingRatio: 0.92, ...REST });

    this.#applySettings(options);
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    canvas.style.borderRadius = "inherit";
    this.#stopMotionWatch = onReducedMotionChange(() => this.#onMotionChange());
    if (typeof IntersectionObserver === "function") {
      this.#visibility = new IntersectionObserver((entries) => {
        const entry = entries.at(-1);
        if (entry) {
          this.#setVisible(entry.isIntersecting);
        }
      });
      this.#visibility.observe(container);
    }
    this.#fit();
    if (this.#needsLoop()) {
      this.#wake();
    }
  }

  /** 現在動作中（目標が表示状態）かどうか． */
  get active(): boolean {
    return this.#active;
  }

  /** 現在の進捗値（0〜1）．不確定モードの場合は null． */
  get progress(): number | null {
    return this.#progress;
  }

  /** ローダーを開始（または再表示）し，必要に応じて描画ループを起動する． */
  start(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#active = true;
    this.#presence.target = 1;
    this.#completion.beginIfMoving();
    if (this.#isReduced()) {
      this.#presence.jumpTo(1);
      this.#draw(0);
      return;
    }
    this.#wake();
  }

  /** 滑らかに収束・フェードさせた後，描画ループを完全に停止する． */
  stop(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#active = false;
    this.#presence.target = 0;
    this.#completion.beginIfMoving();
    if (this.#isReduced()) {
      this.#presence.jumpTo(0);
      this.#pulse.jumpTo(0);
      this.#draw(0);
      stopTask(this.#advance);
      return;
    }
    this.#wake();
  }

  /**
   * 進捗値を設定する．0〜1 の数値で確定進捗へシームレスに移行し，null で不確定回転へ戻る．
   * 非有限値（NaN / Infinity）は無視して現在の状態を保持する．
   */
  setProgress(value: number | null): void {
    if (this.#isDisposed) {
      return;
    }
    const inactive = !this.#active && this.#presence.current <= HIDE_EPSILON;
    if (value === null) {
      if (this.#progress === null) {
        return;
      }
      this.#progress = null;
      if (this.#isReduced() || inactive) {
        this.#detBlend.jumpTo(0);
        if (this.#active) {
          this.#completion.begin();
          this.#draw(0);
        }
        return;
      }
      const { start, sweep } = this.#readAngles();
      this.#detStart.jumpTo(start);
      this.#detSweep.jumpTo(sweep);
      this.#spinAngle = start - this.#wobble * RING_MOD_GAIN * Math.sin(this.#elapsed * RING_CYCLE_RATE);
      this.#detBlend.jumpTo(1);
      this.#detBlend.target = 0;
      this.#completion.beginIfMoving();
      this.#wake();
      return;
    }
    if (!Number.isFinite(value)) {
      return;
    }
    const clamped = Math.min(Math.max(value, 0), 1);
    const wasNull = this.#progress === null;
    const isChanged = clamped !== this.#progress;
    this.#progress = clamped;
    if (this.#isReduced() || inactive) {
      this.#detStart.jumpTo(TOP_ANGLE);
      this.#detSweep.jumpTo(clamped * TWO_PI);
      this.#detBlend.jumpTo(1);
      if (this.#active) {
        if (isChanged) {
          this.#completion.begin();
        }
        this.#draw(0);
      }
      return;
    }
    if (wasNull || this.#detBlend.current < 1) {
      const { start, sweep } = this.#readAngles();
      this.#detStart.jumpTo(start);
      this.#detSweep.jumpTo(sweep);
      this.#detBlend.jumpTo(1);
      this.#detStart.target = nearestTopAngle(start);
    }
    this.#detSweep.target = clamped * TWO_PI;
    this.#completion.beginIfMoving();
    this.#wake();
  }

  /** 一時的な脈動（墨の揺らぎ・強調）を与える． */
  pulse(strength = 1): void {
    if (this.#isDisposed || !Number.isFinite(strength)) {
      return;
    }
    if (!this.#active && this.#presence.current <= HIDE_EPSILON) {
      return;
    }
    const clamped = Math.min(Math.max(strength, -MAX_PULSE_STRENGTH), MAX_PULSE_STRENGTH);
    if (clamped === 0 || this.#isReduced()) {
      return;
    }
    this.#pulse.velocity += clamped * PULSE_IMPULSE;
    this.#completion.begin(true);
    this.#wake();
  }

  /** スタイルや塗り，速度などの設定を更新する．省いた項目は今の値のまま残る． */
  configure(options: SwirlOptions): void {
    if (this.#isDisposed) {
      return;
    }
    this.#applySettings(options);
    if (options.progress !== undefined) {
      this.setProgress(options.progress);
    }
    if (options.active !== undefined && options.active !== this.#active) {
      if (options.active) {
        this.start();
      } else {
        this.stop();
      }
    }
    if (this.#isReduced()) {
      this.#snapReduced();
    }
    this.#refreshLoop();
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** 描画を止め，Observer・リスナー・Canvas を完全に解放する．以後の操作は無害となる． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#visibility?.disconnect();
    this.#stopMotionWatch();
    this.#backdrop.remove();
  }

  #applySettings(options: SwirlOptions): void {
    if (options.style !== undefined) {
      this.#style = options.style;
    }
    if (options.fill !== undefined) {
      this.#fill = options.fill;
    }
    if (options.speed !== undefined) {
      this.#speed = positiveOr(options.speed, this.#speed);
    }
    if (options.lineWidth !== undefined) {
      this.#lineWidth = positiveOr(options.lineWidth, this.#lineWidth);
    }
    if ("radius" in options) {
      if (options.radius === undefined) {
        this.#radius = undefined;
      } else if (Number.isFinite(options.radius) && options.radius > 0) {
        this.#radius = options.radius;
      }
    }
    if (options.wobble !== undefined) {
      this.#wobble = clampUnit(options.wobble, this.#wobble);
    }
    if (options.response !== undefined) {
      const next = positiveOr(options.response, this.#response);
      if (next !== this.#response) {
        this.#response = next;
        for (const spring of [this.#presence, this.#detBlend, this.#detStart, this.#detSweep]) {
          spring.setSpring({ response: next });
        }
        this.#pulse.setSpring({ response: next * 0.9 });
      }
    }
    if (options.respectReducedMotion !== undefined) {
      this.#respectsReducedMotion = options.respectReducedMotion;
    }
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  #snapReduced(): void {
    this.#presence.jumpTo(this.#active ? 1 : 0);
    this.#pulse.jumpTo(0);
    this.#detBlend.jumpTo(this.#progress !== null ? 1 : 0);
    this.#detStart.jumpTo(TOP_ANGLE);
    this.#detSweep.jumpTo((this.#progress ?? 0) * TWO_PI);
  }

  #setVisible(visible: boolean): void {
    if (this.#isDisposed || this.#isVisible === visible) {
      return;
    }
    this.#isVisible = visible;
    if (!visible && !this.#needsLoop()) {
      stopTask(this.#advance);
      stopTask(this.#draw);
      return;
    }
    this.#refreshLoop();
  }

  #onMotionChange(): void {
    if (this.#isDisposed) {
      return;
    }
    if (this.#isReduced()) {
      this.#snapReduced();
      stopTask(this.#advance);
      this.#draw(0);
      return;
    }
    this.#refreshLoop();
  }

  #refreshLoop(): void {
    if (this.#needsLoop()) {
      this.#wake();
    } else {
      stopTask(this.#advance);
      this.#draw(0);
    }
  }

  /** 回転や揺れなど，動き続ける分は含めない． */
  #hasArrived(): boolean {
    const springs = this.#active
      ? [this.#presence, this.#detBlend, this.#detStart, this.#detSweep]
      : [this.#presence];
    return springs.every((spring) => spring.isAtRest());
  }

  #needsLoop(): boolean {
    if (this.#isDisposed || this.#isReduced()) {
      return false;
    }
    if (!this.#isVisible) {
      // 見えていない間は回さない．途中の動きがあるときだけ，1フレームで行き先の状態にする．
      return !this.#hasArrived() || !this.#pulse.isAtRest();
    }
    if (!this.#active) {
      return !this.#presence.isAtRest() || this.#presence.current > HIDE_EPSILON;
    }
    if (this.#style === "ring" && this.#progress !== null) {
      return [this.#presence, this.#pulse, this.#detBlend, this.#detStart, this.#detSweep].some(
        (spring) => !spring.isAtRest(),
      );
    }
    return true;
  }

  #wake(): void {
    if (!this.#isDisposed) {
      startTask(this.#advance, "update");
    }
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
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#draw(0);
  }

  #readAngles(): { start: number; sweep: number } {
    const cycle = this.#elapsed * RING_CYCLE_RATE;
    const sweepRatio = 0.5 * (1 - Math.cos(cycle - RING_PHASE_LAG));
    const indetStart = this.#spinAngle + this.#wobble * RING_MOD_GAIN * Math.sin(cycle);
    const indetSweep = RING_MIN_SWEEP + (RING_MAX_SWEEP - RING_MIN_SWEEP) * sweepRatio;
    const blend = clampUnit(this.#detBlend.current, 0);
    return {
      start: indetStart + (this.#detStart.current - indetStart) * blend,
      sweep: indetSweep + (this.#detSweep.current - indetSweep) * blend,
    };
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    if (this.#isDisposed) {
      return false;
    }
    if (this.#isReduced() || !this.#isVisible) {
      this.#snapReduced();
      startTask(this.#draw, "render");
      return false;
    }

    const presenceMoving = this.#presence.step(deltaSeconds);
    const pulseMoving = this.#pulse.step(deltaSeconds);
    const detBlendMoving = this.#detBlend.step(deltaSeconds);
    const detStartMoving = this.#detStart.step(deltaSeconds);
    const detSweepMoving = this.#detSweep.step(deltaSeconds);

    if (!this.#active && !presenceMoving && this.#presence.current <= HIDE_EPSILON) {
      this.#presence.jumpTo(0);
      this.#pulse.jumpTo(0);
      startTask(this.#draw, "render");
      return false;
    }

    const dt = deltaSeconds * this.#speed;
    if (this.#style !== "ring" || this.#progress === null || this.#detBlend.current < 1) {
      this.#elapsed += dt;
      this.#spinAngle += dt * RING_SPIN_RATE + this.#pulse.current * RING_PULSE_SPIN * deltaSeconds;
    }

    startTask(this.#draw, "render");
    if (!this.#active) {
      return true;
    }
    if (this.#style === "ring" && this.#progress !== null) {
      return presenceMoving || pulseMoving || detBlendMoving || detStartMoving || detSweepMoving;
    }
    return true;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed || this.#width <= 0 || this.#height <= 0) {
      return false;
    }
    const ratio = readPixelRatio();
    if (ratio !== this.#pixelRatio) {
      this.#fit();
      return false;
    }
    const context = this.#context;
    context.clearRect(0, 0, this.#width, this.#height);
    const presence = clampUnit(this.#presence.current, 0);
    if (presence <= HIDE_EPSILON) {
      return false;
    }
    const isReduced = this.#isReduced();
    const baseRadius =
      this.#radius ?? Math.max(Math.min(this.#width, this.#height) * AUTO_RADIUS_RATIO, 4);

    context.save();
    if (this.#style === "ring") {
      this.#drawRing(presence, baseRadius, isReduced);
    } else if (this.#style === "orb") {
      this.#drawOrb(presence, baseRadius, isReduced);
    } else {
      this.#drawShimmer(presence, isReduced);
    }
    context.restore();
    return false;
  };

  #drawRing(presence: number, baseRadius: number, isReduced: boolean): void {
    const context = this.#context;
    const cx = this.#width / 2;
    const cy = this.#height / 2;
    const pulse = isReduced ? 0 : this.#pulse.current;
    const radius = Math.max(baseRadius * (0.86 + 0.14 * presence) * (1 + pulse * 0.08), 1);
    const lineWidth = Math.max(
      this.#lineWidth * (0.5 + 0.5 * presence) * (1 + Math.max(pulse, -0.5) * 0.25),
      0.5,
    );

    context.strokeStyle = this.#fill;
    context.lineWidth = lineWidth;
    context.lineCap = "round";

    if (isReduced) {
      if (this.#progress !== null) {
        strokeArc(context, cx, cy, radius, 0, TWO_PI, presence * RING_TRACK_ALPHA);
        const reducedSweep = this.#progress * TWO_PI;
        if (reducedSweep > RING_MIN_ARC) {
          strokeArc(context, cx, cy, radius, TOP_ANGLE, TOP_ANGLE + reducedSweep, presence);
        }
      } else {
        strokeArc(
          context,
          cx,
          cy,
          radius,
          TOP_ANGLE,
          TOP_ANGLE + RING_REDUCED_SWEEP,
          presence * ORB_REDUCED_ALPHA,
        );
      }
      return;
    }

    const blend = clampUnit(this.#detBlend.current, 0);
    if (blend > 0.01) {
      strokeArc(context, cx, cy, radius, 0, TWO_PI, presence * RING_TRACK_ALPHA * blend);
    }

    const { start, sweep } = this.#readAngles();
    if (sweep > RING_MIN_ARC) {
      const viscosity = this.#wobble * (1 - blend);
      if (viscosity > 0.02 && sweep > 0.2) {
        context.lineWidth = lineWidth * (1 + 0.35 * viscosity);
        strokeArc(
          context,
          cx,
          cy,
          radius,
          start - RING_TAIL_LAG * viscosity,
          start + Math.min(sweep * RING_TAIL_RATIO, 0.95),
          presence * 0.28 * viscosity,
        );
      }
      context.lineWidth = lineWidth;
      strokeArc(context, cx, cy, radius, start, start + sweep, presence);
    }
  }

  #drawOrb(presence: number, baseRadius: number, isReduced: boolean): void {
    const context = this.#context;
    const cx = this.#width / 2;
    const cy = this.#height / 2;
    const pulse = isReduced ? 0 : this.#pulse.current;
    const radius = Math.max(baseRadius * (0.75 + 0.25 * presence) * (1 + pulse * 0.12), 1);

    context.fillStyle = this.#fill;
    if (isReduced) {
      context.globalAlpha = presence * ORB_REDUCED_ALPHA;
      context.beginPath();
      context.arc(cx, cy, radius, 0, TWO_PI);
      context.fill();
      return;
    }

    const breath = 1 + ORB_BREATH_AMP * Math.sin(this.#elapsed * ORB_BREATH_RATE);
    if (this.#wobble > 0 || Math.abs(pulse) > 0.01) {
      context.globalAlpha = presence * ORB_HALO_ALPHA;
      this.#traceOrb(cx, cy, radius * breath * ORB_HALO_SCALE, pulse, 0.85);
      context.fill();
    }
    context.globalAlpha = presence;
    this.#traceOrb(cx, cy, radius * breath, pulse, 0);
    context.fill();
  }

  #traceOrb(cx: number, cy: number, radius: number, pulse: number, phaseOffset: number): void {
    const xs = new Float64Array(ORB_SAMPLES);
    const ys = new Float64Array(ORB_SAMPLES);
    const wobbleScale = (this.#wobble + Math.abs(pulse) * 0.45) * ORB_WOBBLE_SCALE;

    for (let i = 0; i < ORB_SAMPLES; i++) {
      const angle = (i / ORB_SAMPLES) * TWO_PI;
      let distortion = 0;
      for (let mode = 0; mode < ORB_FREQS.length; mode++) {
        const freq = ORB_FREQS[mode]!;
        const phase = ORB_PHASES[mode]! + phaseOffset;
        const sign = mode % 2 === 0 ? 1 : -1;
        distortion +=
          (wobbleScale / (mode + 1)) *
          Math.cos(freq * angle + this.#elapsed * ORB_RATES[mode]! + phase) *
          (1 + sign * pulse * 0.35);
      }
      const r = Math.max(radius * (1 + distortion), 0.5);
      xs[i] = cx + Math.cos(angle) * r;
      ys[i] = cy + Math.sin(angle) * r;
    }

    this.#context.beginPath();
    this.#context.moveTo(xs[0]!, ys[0]!);
    traceCatmullRom(this.#context, xs, ys, ORB_SAMPLES, true);
    this.#context.closePath();
  }

  #drawShimmer(presence: number, isReduced: boolean): void {
    const context = this.#context;
    const width = this.#width;
    const height = this.#height;
    context.fillStyle = this.#fill;

    if (isReduced) {
      context.globalAlpha = presence * SHIMMER_REDUCED_ALPHA;
      context.fillRect(0, 0, width, height);
      return;
    }

    const pulseBoost = Math.max(this.#pulse.current, 0);
    context.globalAlpha = presence * (SHIMMER_BASE_ALPHA + pulseBoost * 0.04);
    context.fillRect(0, 0, width, height);

    const bandWidth = Math.min(Math.max(width * SHIMMER_BAND_RATIO, SHIMMER_MIN_BAND), SHIMMER_MAX_BAND);
    const slant = Math.min(height * SHIMMER_SLANT_RATIO, bandWidth * 0.9);
    const waveAmp =
      Math.min(bandWidth * SHIMMER_WAVE_RATIO, SHIMMER_MAX_WAVE) *
      this.#wobble *
      (1 + pulseBoost * 0.6);
    const margin = bandWidth + slant + waveAmp;
    const progress = this.#elapsed * SHIMMER_RATE;
    const centerX = -margin + (((progress % 1) + 1) % 1) * (width + margin * 2);
    const phase = progress * TWO_PI;

    for (const [widthScale, waveScale, phaseOffset, baseAlpha, pulseAlpha] of SHIMMER_LAYERS) {
      context.globalAlpha = presence * (baseAlpha + pulseBoost * pulseAlpha);
      this.#fillWavyBand(
        centerX,
        bandWidth * widthScale,
        slant,
        waveAmp * waveScale,
        phase + phaseOffset,
      );
    }
  }

  #fillWavyBand(
    centerX: number,
    halfWidth: number,
    slant: number,
    waveAmp: number,
    phase: number,
  ): void {
    const count = SHIMMER_SEGMENTS + 1;
    const stepY = this.#height / SHIMMER_SEGMENTS;
    const rightXs = new Float64Array(count);
    const leftXs = new Float64Array(count);
    const rightYs = new Float64Array(count);
    const leftYs = new Float64Array(count);

    for (let i = 0; i < count; i++) {
      const s = i / SHIMMER_SEGMENTS;
      const wave =
        waveAmp *
        (Math.sin(s * TWO_PI + phase) * 0.65 + Math.cos(s * Math.PI * 3 - phase * 1.4) * 0.35);
      const midX = centerX + (0.5 - s) * slant + wave;
      rightXs[i] = midX + halfWidth;
      rightYs[i] = i * stepY;
      const rev = count - 1 - i;
      leftXs[rev] = midX - halfWidth;
      leftYs[rev] = i * stepY;
    }

    const context = this.#context;
    context.beginPath();
    context.moveTo(rightXs[0]!, rightYs[0]!);
    traceCatmullRom(context, rightXs, rightYs, count, false);
    context.lineTo(leftXs[0]!, leftYs[0]!);
    traceCatmullRom(context, leftXs, leftYs, count, false);
    context.closePath();
    context.fill();
  }
}

/**
 * container の背面に，渦・墨滴オーブ・波打つシマーなどのローダー表現を作成する．
 * @param container ローダーCanvasを配置する親要素．
 * @param options スタイル・塗り・進捗・速度などの設定．
 * @returns 進捗更新・脈動・停止と破棄を行う Swirl インスタンス．
 */
export function createSwirl(container: HTMLElement, options: SwirlOptions = {}): Swirl {
  return new Swirl(container, options);
}
