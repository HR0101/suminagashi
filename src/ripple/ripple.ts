// ボタン・カード・リスト等のタップやホバーに反応して，有機的な墨滴・波紋・塗りを広げる．

import { placeBackdrop, toLocalPoint, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** 波紋の見た目．"ink" は広がる墨滴，"ring" は広がる輪，"fill" は満ちて留まる液体． */
export type RippleStyle = "ink" | "ring" | "fill";

/** 自動発火させる入力の種類．"manual" は API からのみ発火する． */
export type RippleTrigger = "pointerdown" | "click" | "manual";

export interface RippleOptions {
  /** 液体の塗りまたは輪の色．既定は "rgba(20, 24, 28, 0.18)"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 見た目．既定は "ink"． */
  style?: RippleStyle | undefined;
  /** 自動で波紋を出す入力．既定は "pointerdown"． */
  trigger?: RippleTrigger | undefined;
  /** 輪郭の有機的なゆらぎの強さ（0〜1）．既定は 0.45． */
  wobble?: number | undefined;
  /** 広がりの速さ（秒）．既定は 0.55． */
  response?: number | undefined;
  /** 消える速さ（秒）．既定は 0.45． */
  fadeResponse?: number | undefined;
  /** style が "ring" のときの基準線幅（px）．既定は 3． */
  lineWidth?: number | undefined;
  /** 波紋が広がる最大半径（px）．省略時は四隅までの最大距離． */
  maxRadius?: number | undefined;
  /** OSの「視差効果を減らす」設定に従い，広がりとゆらぎを省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

export interface RippleDropOptions {
  /** この波紋だけの最大半径（px）． */
  maxRadius?: number | undefined;
  /** この波紋を満ちたまま保持するかどうか． */
  hold?: boolean | undefined;
}

interface HarmonicMode {
  readonly frequency: number;
  readonly phase: number;
  readonly amplitude: SpringValue;
}

interface Droplet {
  readonly x: number;
  readonly y: number;
  readonly radius: SpringValue;
  readonly alpha: SpringValue;
  readonly harmonics: HarmonicMode[];
  /** 個別に指定された最大半径．なければ，コンテナの隅まで届く大きさにする． */
  readonly maxRadius: number | undefined;
  hold: boolean;
}

const DEFAULT_FILL = "rgba(20, 24, 28, 0.18)";
const DEFAULT_STYLE: RippleStyle = "ink";
const DEFAULT_TRIGGER: RippleTrigger = "pointerdown";
const DEFAULT_WOBBLE = 0.45;
const DEFAULT_RESPONSE = 0.55;
const DEFAULT_FADE_RESPONSE = 0.45;
const DEFAULT_LINE_WIDTH = 3;
const MAX_PIXEL_RATIO = 2;
const MAX_DROPLETS = 12;
const SAMPLE_COUNT = 24;
const HARMONIC_FREQUENCIES = [2, 3, 4, 5] as const;
const WOBBLE_AMPLITUDE_SCALE = 0.14;
const WOBBLE_IMPULSE_BASE = 2.4;
const ALPHA_REMOVE_THRESHOLD = 0.002;
const CATMULL_ROM_TENSION = 6;
const MIN_RING_WIDTH = 0.5;
const RADIUS_REST = { restDistance: 0.4, restSpeed: 4 };
const ALPHA_REST = { restDistance: 0.002, restSpeed: 0.01 };
const WOBBLE_REST = { restDistance: 0.001, restSpeed: 0.01 };

function clampUnit(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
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

/** 要素の背面に，有機的な墨滴・波紋・塗りを広げるフィードバック． */
export class Ripple {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #stopReducedMotionWatch: () => void;
  readonly #droplets: Droplet[] = [];
  readonly #completion = new Completion(() =>
    // 満ちたまま保つ波紋は，広がりきったときに終わりとする．ほかの波紋は，消えると取り除かれる．
    this.#droplets.every(({ hold, radius, alpha }) => hold && radius.isAtRest() && alpha.isAtRest()),
  );
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #style: RippleStyle = DEFAULT_STYLE;
  #trigger: RippleTrigger = DEFAULT_TRIGGER;
  #boundTrigger: RippleTrigger = "manual";
  #wobble = DEFAULT_WOBBLE;
  #response = DEFAULT_RESPONSE;
  #fadeResponse = DEFAULT_FADE_RESPONSE;
  #lineWidth = DEFAULT_LINE_WIDTH;
  #maxRadius: number | undefined;
  #respectsReducedMotion = true;
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  #isDisposed = false;

  constructor(container: HTMLElement, options: RippleOptions = {}) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，波紋を描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    canvas.style.borderRadius = "inherit";
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#wake());
    this.configure(options);
    this.#fit();
  }

  /** 現在表示中の波紋の数． */
  get activeCount(): number {
    return this.#droplets.length;
  }

  /**
   * 指定座標（コンテナ内 px）から波紋を広げる．省略時は中央から広がる．
   * @param x 発生位置の X 座標（px）．
   * @param y 発生位置の Y 座標（px）．
   * @param options 最大半径や保持指定．
   */
  drop(
    x = this.#width / 2,
    y = this.#height / 2,
    options: RippleDropOptions = {},
  ): void {
    if (this.#isDisposed) {
      return;
    }
    const safeX = Number.isFinite(x) ? x : this.#width / 2;
    const safeY = Number.isFinite(y) ? y : this.#height / 2;
    const targetRadius = this.#resolveMaxRadius(safeX, safeY, options.maxRadius);
    const hold = options.hold ?? this.#style === "fill";
    if (this.#droplets.length >= MAX_DROPLETS) {
      this.#droplets.shift();
    }
    const isReduced = this.#isReduced();
    const radius = new SpringValue(isReduced ? targetRadius : 0, {
      response: this.#response,
      dampingRatio: 0.92,
      ...RADIUS_REST,
    });
    radius.target = targetRadius;
    const alpha = new SpringValue(isReduced ? 0 : 1, {
      response: this.#fadeResponse,
      dampingRatio: 1,
      ...ALPHA_REST,
    });
    if (isReduced) {
      alpha.jumpTo(1);
      alpha.target = hold ? 1 : 0;
    } else {
      alpha.target = hold ? 1 : 0;
    }
    const harmonics: HarmonicMode[] = HARMONIC_FREQUENCIES.map((frequency, index) => {
      const amplitude = new SpringValue(0, {
        response: this.#response * (0.6 + index * 0.12),
        dampingRatio: 0.48,
        ...WOBBLE_REST,
      });
      if (!isReduced && this.#wobble > 0) {
        const direction = Math.random() < 0.5 ? -1 : 1;
        amplitude.velocity = direction * WOBBLE_IMPULSE_BASE * (1 / (index + 1));
      }
      return { frequency, phase: Math.random() * Math.PI * 2, amplitude };
    });
    this.#droplets.push({
      x: safeX,
      y: safeY,
      radius,
      alpha,
      harmonics,
      maxRadius: options.maxRadius,
      hold,
    });
    this.#completion.begin();
    this.#wake();
  }

  /** コンテナ全体へ液体を満たして保持する．drain() で引く． */
  fill(x = this.#width / 2, y = this.#height / 2): void {
    this.drop(x, y, { hold: true });
  }

  /** 保持している波紋（fill モード等）をフェードさせて引く． */
  drain(): void {
    if (this.#isDisposed) {
      return;
    }
    for (const droplet of this.#droplets) {
      droplet.hold = false;
      droplet.alpha.target = 0;
    }
    this.#completion.beginIfMoving();
    this.#wake();
  }

  /** すべての波紋を即座に消去する． */
  clear(): void {
    if (this.#isDisposed) {
      return;
    }
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#droplets.length = 0;
    this.#completion.cancel();
    this.#context.clearRect(0, 0, this.#width, this.#height);
  }

  /**
   * 見た目や発火条件などを変更する．省いた項目は今の値のまま残る．
   * @param options 更新するオプション．
   */
  configure(options: RippleOptions): void {
    if (this.#isDisposed) {
      return;
    }
    if (options.fill !== undefined) {
      this.#fill = options.fill;
    }
    if (options.style !== undefined) {
      this.#style = options.style;
    }
    if (options.trigger !== undefined) {
      this.#trigger = options.trigger;
    }
    if (options.wobble !== undefined) {
      this.#wobble = clampUnit(options.wobble, DEFAULT_WOBBLE);
    }
    if (options.response !== undefined) {
      this.#response = positiveOr(options.response, DEFAULT_RESPONSE);
    }
    if (options.fadeResponse !== undefined) {
      this.#fadeResponse = positiveOr(options.fadeResponse, DEFAULT_FADE_RESPONSE);
    }
    if (options.lineWidth !== undefined) {
      this.#lineWidth = positiveOr(options.lineWidth, DEFAULT_LINE_WIDTH);
    }
    if ("maxRadius" in options) {
      this.#maxRadius =
        options.maxRadius !== undefined && Number.isFinite(options.maxRadius) && options.maxRadius > 0
          ? options.maxRadius
          : undefined;
    }
    if (options.respectReducedMotion !== undefined) {
      this.#respectsReducedMotion = options.respectReducedMotion;
    }
    this.#syncListeners();
    // 満ちたまま止まっている波紋には，次のフレームが来ない．変えた色などをここで反映する．
    if (this.#droplets.length > 0) {
      this.#draw(0);
    }
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** 波紋を消し，イベント購読とコンテナのスタイルを元に戻す． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#unbindListeners();
    this.#stopReducedMotionWatch();
    this.#droplets.length = 0;
    this.#backdrop.remove();
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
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
    if (this.#droplets.length > 0) {
      this.#retargetRadii();
      this.#draw(0);
    }
  }

  /** 大きさが変わったコンテナの隅まで，表示中の波紋を届かせる． */
  #retargetRadii(): void {
    const isReduced = this.#isReduced();
    for (const droplet of this.#droplets) {
      const maxRadius = this.#resolveMaxRadius(droplet.x, droplet.y, droplet.maxRadius);
      if (isReduced) {
        droplet.radius.jumpTo(maxRadius);
      } else {
        droplet.radius.target = maxRadius;
      }
    }
    this.#wake();
  }

  #resolveMaxRadius(x: number, y: number, override: number | undefined): number {
    if (override !== undefined && Number.isFinite(override) && override > 0) {
      return override;
    }
    if (this.#maxRadius !== undefined) {
      return this.#maxRadius;
    }
    const farthestX = Math.max(x, Math.max(this.#width - x, 0));
    const farthestY = Math.max(y, Math.max(this.#height - y, 0));
    return Math.max(Math.hypot(farthestX, farthestY), 1);
  }

  readonly #handlePointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    const { x, y } = toLocalPoint(this.#container, pointer.clientX, pointer.clientY);
    this.drop(x, y);
  };

  readonly #handleRelease = (): void => {
    if (this.#style === "fill") {
      this.drain();
    }
  };

  readonly #handleClick = (event: Event): void => {
    const mouse = event as MouseEvent;
    if (mouse.detail === 0) {
      this.drop(this.#width / 2, this.#height / 2);
      return;
    }
    const { x, y } = toLocalPoint(this.#container, mouse.clientX, mouse.clientY);
    this.drop(x, y);
  };

  #syncListeners(): void {
    if (this.#boundTrigger === this.#trigger) {
      return;
    }
    this.#unbindListeners();
    this.#boundTrigger = this.#trigger;
    if (this.#trigger === "pointerdown") {
      this.#container.addEventListener("pointerdown", this.#handlePointerDown);
      this.#container.addEventListener("pointerup", this.#handleRelease);
      this.#container.addEventListener("pointercancel", this.#handleRelease);
      this.#container.addEventListener("pointerleave", this.#handleRelease);
    } else if (this.#trigger === "click") {
      this.#container.addEventListener("click", this.#handleClick);
    }
  }

  #unbindListeners(): void {
    this.#container.removeEventListener("pointerdown", this.#handlePointerDown);
    this.#container.removeEventListener("pointerup", this.#handleRelease);
    this.#container.removeEventListener("pointercancel", this.#handleRelease);
    this.#container.removeEventListener("pointerleave", this.#handleRelease);
    this.#container.removeEventListener("click", this.#handleClick);
    this.#boundTrigger = "manual";
  }

  #wake(): void {
    if (!this.#isDisposed && this.#droplets.length > 0) {
      startTask(this.#advance, "update");
    }
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    if (this.#isDisposed) {
      return false;
    }
    const isReduced = this.#isReduced();
    let isMoving = false;
    for (let index = this.#droplets.length - 1; index >= 0; index--) {
      const droplet = this.#droplets[index]!;
      if (isReduced) {
        settleShape(droplet);
      }
      const radiusMoving = droplet.radius.step(deltaSeconds);
      const alphaMoving = droplet.alpha.step(deltaSeconds);
      let wobbleMoving = false;
      for (const mode of droplet.harmonics) {
        wobbleMoving = mode.amplitude.step(deltaSeconds) || wobbleMoving;
      }
      const dropletMoving = radiusMoving || alphaMoving || wobbleMoving;
      if (!droplet.hold && !alphaMoving && droplet.alpha.current <= ALPHA_REMOVE_THRESHOLD) {
        this.#droplets.splice(index, 1);
      } else {
        isMoving = dropletMoving || isMoving;
      }
    }
    startTask(this.#draw, "render");
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed) {
      return false;
    }
    const ratio = readPixelRatio();
    if (ratio !== this.#pixelRatio && this.#width > 0) {
      this.#fit();
      return false;
    }
    const context = this.#context;
    context.clearRect(0, 0, this.#width, this.#height);
    const isReduced = this.#isReduced();
    for (const droplet of this.#droplets) {
      const alpha = Math.min(Math.max(droplet.alpha.current, 0), 1);
      if (alpha <= 0) {
        continue;
      }
      context.save();
      context.globalAlpha = alpha;
      if (isReduced) {
        context.fillStyle = this.#fill;
        context.fillRect(0, 0, this.#width, this.#height);
      } else {
        this.#traceDroplet(droplet);
        if (this.#style === "ring") {
          context.strokeStyle = this.#fill;
          context.lineWidth = Math.max(this.#lineWidth * alpha, MIN_RING_WIDTH);
          context.stroke();
        } else {
          context.fillStyle = this.#fill;
          context.fill();
        }
      }
      context.restore();
    }
    return false;
  };

  #traceDroplet(droplet: Droplet): void {
    const baseRadius = Math.max(droplet.radius.current, 0);
    const wobbleScale = this.#wobble * WOBBLE_AMPLITUDE_SCALE;
    const xs = new Float64Array(SAMPLE_COUNT);
    const ys = new Float64Array(SAMPLE_COUNT);
    for (let index = 0; index < SAMPLE_COUNT; index++) {
      const angle = (index / SAMPLE_COUNT) * Math.PI * 2;
      let distortion = 0;
      if (wobbleScale > 0) {
        for (const mode of droplet.harmonics) {
          distortion += mode.amplitude.current * Math.cos(mode.frequency * angle + mode.phase);
        }
      }
      const radius = Math.max(baseRadius * (1 + wobbleScale * distortion), 0);
      xs[index] = droplet.x + Math.cos(angle) * radius;
      ys[index] = droplet.y + Math.sin(angle) * radius;
    }
    const context = this.#context;
    context.beginPath();
    context.moveTo(xs[0]!, ys[0]!);
    for (let index = 0; index < SAMPLE_COUNT; index++) {
      const p0 = (index - 1 + SAMPLE_COUNT) % SAMPLE_COUNT;
      const p1 = index;
      const p2 = (index + 1) % SAMPLE_COUNT;
      const p3 = (index + 2) % SAMPLE_COUNT;
      const c1x = xs[p1]! + (xs[p2]! - xs[p0]!) / CATMULL_ROM_TENSION;
      const c1y = ys[p1]! + (ys[p2]! - ys[p0]!) / CATMULL_ROM_TENSION;
      const c2x = xs[p2]! - (xs[p3]! - xs[p1]!) / CATMULL_ROM_TENSION;
      const c2y = ys[p2]! - (ys[p3]! - ys[p1]!) / CATMULL_ROM_TENSION;
      context.bezierCurveTo(c1x, c1y, c2x, c2y, xs[p2]!, ys[p2]!);
    }
    context.closePath();
  }
}

/** 広がりとゆらぎを省き，広がりきった形にする．薄れて消える動きは残す． */
function settleShape({ radius, harmonics }: Droplet): void {
  radius.jumpTo(radius.target);
  for (const { amplitude } of harmonics) {
    amplitude.jumpTo(0);
  }
}

/**
 * container の背面に，有機的な墨滴・波紋・塗りフィードバックを作成する．
 * @param container 波紋Canvasを配置する親要素．
 * @param options 見た目・発火条件・ゆらぎ・色などの設定．
 * @returns 波紋制御と破棄を行う Ripple インスタンス．
 */
export function createRipple(container: HTMLElement, options: RippleOptions = {}): Ripple {
  return new Ripple(container, options);
}
