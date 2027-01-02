// ポインタの連続移動に追従して，墨跡リボンまたは引き寄せられる液滴スポットを要素の背面に描く．

import { placeBackdrop, toLocalPoint, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** 航跡の見た目．"trail" は先細る墨跡リボン，"magnet" は速度方向へ伸び歪む液滴スポット． */
export type WakeStyle = "trail" | "magnet";

/** 自動追従させる入力の種類．"manual" は API からのみ操作する． */
export type WakeTrigger = "pointer" | "manual";

export interface WakeOptions {
  /** 液体の塗り．文字列・グラデーション・パターンを指定できる．既定は "rgba(20, 24, 28, 0.18)"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 見た目．既定は "trail"． */
  style?: WakeStyle | undefined;
  /** 自動でポインタに追従する入力．既定は "pointer"． */
  trigger?: WakeTrigger | undefined;
  /** 基準となる半径（px）．"trail" の収束円および "magnet" のスポット半径．既定は 18． */
  radius?: number | undefined;
  /** 連結ばね鎖の節点数．既定は 8，上限は 16． */
  length?: number | undefined;
  /** 追従の速さ（秒）．小さいほど機敏に追従する．既定は 0.16． */
  response?: number | undefined;
  /** 減衰比．1で弾まなくなる．既定は 0.85． */
  dampingRatio?: number | undefined;
  /** 出現・離脱時のフェードおよび半径収束の速さ（秒）．既定は 0.25． */
  fadeResponse?: number | undefined;
  /** 粘り気（0〜1）．高いほど後尾の遅れと伸びが強調される．既定は 0.55． */
  viscosity?: number | undefined;
  /** OSの「視差効果を減らす」設定に従い，尾ひれと歪みを省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

interface ChainNode {
  readonly x: SpringValue;
  readonly y: SpringValue;
}

const DEFAULT_FILL = "rgba(20, 24, 28, 0.18)";
const DEFAULT_STYLE: WakeStyle = "trail";
const DEFAULT_TRIGGER: WakeTrigger = "pointer";
const DEFAULT_RADIUS = 18;
const DEFAULT_LENGTH = 8;
const MIN_CHAIN_LENGTH = 2;
const MAX_CHAIN_LENGTH = 16;
const DEFAULT_RESPONSE = 0.16;
const DEFAULT_DAMPING_RATIO = 0.85;
const DEFAULT_FADE_RESPONSE = 0.25;
const DEFAULT_VISCOSITY = 0.55;
const MAX_PIXEL_RATIO = 2;
const HEAD_RESPONSE_FACTOR = 0.55;
const TAIL_BUDGET_BASE = 0.4;
const TAIL_BUDGET_VISCOSITY = 1.4;
const MIN_LINK_RESPONSE = 0.025;
const SPEED_THIN_REF = 900;
const BASE_THIN_FACTOR = 0.2;
const VISCOSITY_THIN_FACTOR = 0.35;
const STRETCH_WIDTH_RATIO = 6;
const STRETCH_THIN_WEIGHT = 0.65;
const MIN_TIP_RATIO = 0.08;
const TAPER_POWER = 1.15;
const MAGNET_SAMPLE_COUNT = 24;
const MAGNET_VELOCITY_WEIGHT = 0.045;
const MAGNET_STRETCH_BASE = 0.35;
const MAGNET_STRETCH_VISCOSITY = 0.75;
const MAGNET_STRETCH_DIVISOR = 2.2;
const MAGNET_ELLIPSE_WEIGHT = 0.42;
const MAGNET_TEAR_WEIGHT = 0.14;
const MAGNET_TAIL_WEIGHT = 0.08;
const MAX_MAGNET_STRETCH = 0.85;
const MAX_CONTOUR_POINTS = MAX_CHAIN_LENGTH * 2 + 2;
const CATMULL_ROM_TENSION = 6;
const ALPHA_HIDE_THRESHOLD = 0.002;
const MIN_VISIBLE_RADIUS = 0.2;
const MAX_SCALE = 1.2;
const TANGENT_EPSILON = 1e-4;
const DIR_UPDATE_DISTANCE = 0.25;
const POSITION_REST = { restDistance: 0.05, restSpeed: 0.5 };
const ALPHA_REST = { restDistance: 0.002, restSpeed: 0.01 };
const SCALE_REST = { restDistance: 0.002, restSpeed: 0.01 };

function clampUnit(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function clampLength(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(Math.max(Math.round(value), MIN_CHAIN_LENGTH), MAX_CHAIN_LENGTH);
}

function readPixelRatio(): number {
  const ratio =
    typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
      ? devicePixelRatio
      : 1;
  return Math.min(Math.max(ratio, 1), MAX_PIXEL_RATIO);
}

/** 要素の背面に，ポインタへ連続追従する墨跡トレイルまたはマグネットスポットを描く． */
export class Wake {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #stopReducedMotionWatch: () => void;
  readonly #completion = new Completion(() => !this.isActive);
  readonly #nodes: ChainNode[] = [];
  readonly #alpha: SpringValue;
  readonly #scale: SpringValue;
  readonly #xs = new Float64Array(MAX_CONTOUR_POINTS);
  readonly #ys = new Float64Array(MAX_CONTOUR_POINTS);
  readonly #txs = new Float64Array(MAX_CHAIN_LENGTH);
  readonly #tys = new Float64Array(MAX_CHAIN_LENGTH);
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #style: WakeStyle = DEFAULT_STYLE;
  #trigger: WakeTrigger = DEFAULT_TRIGGER;
  #boundTrigger: WakeTrigger = "manual";
  #radius = DEFAULT_RADIUS;
  #length = DEFAULT_LENGTH;
  #response = DEFAULT_RESPONSE;
  #dampingRatio = DEFAULT_DAMPING_RATIO;
  #fadeResponse = DEFAULT_FADE_RESPONSE;
  #viscosity = DEFAULT_VISCOSITY;
  #respectsReducedMotion = true;
  #pointerX = 0;
  #pointerY = 0;
  #dirX = 1;
  #dirY = 0;
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  #isEntered = false;
  #isDisposed = false;

  constructor(container: HTMLElement, options: WakeOptions = {}) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，航跡を描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#alpha = new SpringValue(0, {
      response: DEFAULT_FADE_RESPONSE,
      dampingRatio: 1,
      ...ALPHA_REST,
    });
    this.#scale = new SpringValue(0, {
      response: DEFAULT_FADE_RESPONSE,
      dampingRatio: 1,
      ...SCALE_REST,
    });
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    canvas.style.borderRadius = "inherit";
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#handleReducedMotionChange());
    this.configure(options);
    this.#fit();
  }

  /** 航跡またはスポットが現在表示中（フェードアウト中を含む）かどうか． */
  get isActive(): boolean {
    return !this.#isDisposed && (this.#isEntered || this.#alpha.current > ALPHA_HIDE_THRESHOLD);
  }

  /**
   * 指定座標（コンテナ内 px）へ追従先を更新する．非有限座標は安全に無視する．
   * @param x 追従先の X 座標（px）．
   * @param y 追従先の Y 座標（px）．
   */
  move(x: number, y: number): void {
    if (this.#isDisposed || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    this.#pointerX = x;
    this.#pointerY = y;
    const isReduced = this.#isReduced();
    if (!this.#isEntered || isReduced) {
      // 未進入からの出現時および省モーション時は，旧位置から線が飛ばないよう座標を揃える．
      this.#collapseChain(x, y);
    } else {
      const head = this.#nodes[0]!;
      head.x.target = x;
      head.y.target = y;
    }
    this.#isEntered = true;
    this.#completion.hold();
    this.#alpha.target = 1;
    if (isReduced) {
      this.#scale.jumpTo(1);
    } else {
      this.#scale.target = 1;
    }
    this.#wake();
  }

  /** 離脱状態へ移り，不透明度と半径を滑らかに 0 へ収束させて消す． */
  leave(): void {
    if (this.#isDisposed || !this.#isEntered) {
      return;
    }
    this.#isEntered = false;
    this.#completion.release();
    this.#alpha.target = 0;
    if (this.#isReduced()) {
      this.#scale.jumpTo(1);
    } else {
      this.#scale.target = 0;
    }
    this.#wake();
  }

  /** 航跡を即座に消去し，描画ループを停止する． */
  clear(): void {
    if (this.#isDisposed) {
      return;
    }
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#isEntered = false;
    this.#alpha.jumpTo(0);
    this.#scale.jumpTo(0);
    this.#collapseChain(this.#pointerX, this.#pointerY);
    this.#completion.cancel();
    this.#context.clearRect(0, 0, this.#width, this.#height);
  }

  /**
   * 見た目や追従特性などの設定を変更する．省いた項目は今の値のまま残る．
   * @param options 更新するオプション．
   */
  configure(options: WakeOptions): void {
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
    if (options.radius !== undefined) {
      this.#radius = positiveOr(options.radius, this.#radius);
    }
    if (options.length !== undefined) {
      this.#length = clampLength(options.length, this.#length);
    }
    if (options.response !== undefined) {
      this.#response = positiveOr(options.response, this.#response);
    }
    if (options.dampingRatio !== undefined) {
      this.#dampingRatio = positiveOr(options.dampingRatio, this.#dampingRatio);
    }
    if (options.fadeResponse !== undefined) {
      this.#fadeResponse = positiveOr(options.fadeResponse, this.#fadeResponse);
    }
    if (options.viscosity !== undefined) {
      this.#viscosity = clampUnit(options.viscosity, this.#viscosity);
    }
    if (options.respectReducedMotion !== undefined) {
      this.#respectsReducedMotion = options.respectReducedMotion;
    }
    this.#syncChainLength();
    this.#syncSprings();
    this.#syncListeners();
    if (this.isActive) {
      this.#applyReducedState();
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

  /** 航跡を消し，イベント購読・ループ・コンテナのスタイルを元に戻す． */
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
    this.#isEntered = false;
    this.#alpha.jumpTo(0);
    this.#scale.jumpTo(0);
    this.#nodes.length = 0;
    this.#backdrop.remove();
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  #applyReducedState(): void {
    if (this.#isReduced()) {
      this.#collapseChain(this.#pointerX, this.#pointerY);
      if (this.#isEntered) {
        this.#scale.jumpTo(1);
      }
    }
  }

  #handleReducedMotionChange(): void {
    if (this.#isDisposed || !this.isActive) {
      return;
    }
    this.#applyReducedState();
    this.#wake();
  }

  #computeSpringConfigs(): {
    head: { response: number; dampingRatio: number };
    link: { response: number; dampingRatio: number };
  } {
    const headResponse = Math.max(this.#response * HEAD_RESPONSE_FACTOR, MIN_LINK_RESPONSE);
    const tailBudget = this.#response * (TAIL_BUDGET_BASE + this.#viscosity * TAIL_BUDGET_VISCOSITY);
    const linkResponse = Math.max(tailBudget / (this.#length - 1), MIN_LINK_RESPONSE);
    return {
      head: { response: headResponse, dampingRatio: this.#dampingRatio },
      link: { response: linkResponse, dampingRatio: this.#dampingRatio },
    };
  }

  #syncChainLength(): void {
    const { link } = this.#computeSpringConfigs();
    while (this.#nodes.length < this.#length) {
      const tail = this.#nodes[this.#nodes.length - 1];
      const seedX = tail ? tail.x.current : this.#pointerX;
      const seedY = tail ? tail.y.current : this.#pointerY;
      this.#nodes.push({
        x: new SpringValue(seedX, { ...link, ...POSITION_REST }),
        y: new SpringValue(seedY, { ...link, ...POSITION_REST }),
      });
    }
    if (this.#nodes.length > this.#length) {
      this.#nodes.length = this.#length;
    }
  }

  #syncSprings(): void {
    const { head, link } = this.#computeSpringConfigs();
    for (let index = 0; index < this.#nodes.length; index++) {
      const node = this.#nodes[index]!;
      const spring = index === 0 ? head : link;
      node.x.setSpring(spring);
      node.y.setSpring(spring);
    }
    this.#alpha.setSpring({ response: this.#fadeResponse, dampingRatio: 1 });
    this.#scale.setSpring({ response: this.#fadeResponse, dampingRatio: 1 });
  }

  #collapseChain(x: number, y: number): void {
    for (const node of this.#nodes) {
      node.x.jumpTo(x);
      node.y.jumpTo(y);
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
    if (this.isActive) {
      this.#draw(0);
    }
  }

  readonly #handlePointerMove = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (!Number.isFinite(pointer.clientX) || !Number.isFinite(pointer.clientY)) {
      return;
    }
    const { x, y } = toLocalPoint(this.#container, pointer.clientX, pointer.clientY);
    this.move(x, y);
  };

  readonly #handlePointerLeave = (): void => {
    this.leave();
  };

  #syncListeners(): void {
    if (this.#boundTrigger === this.#trigger) {
      return;
    }
    this.#unbindListeners();
    this.#boundTrigger = this.#trigger;
    if (this.#trigger === "pointer") {
      this.#container.addEventListener("pointermove", this.#handlePointerMove);
      this.#container.addEventListener("pointerleave", this.#handlePointerLeave);
      this.#container.addEventListener("pointercancel", this.#handlePointerLeave);
    }
  }

  #unbindListeners(): void {
    this.#container.removeEventListener("pointermove", this.#handlePointerMove);
    this.#container.removeEventListener("pointerleave", this.#handlePointerLeave);
    this.#container.removeEventListener("pointercancel", this.#handlePointerLeave);
    this.#boundTrigger = "manual";
  }

  #wake(): void {
    if (!this.#isDisposed) {
      startTask(this.#advance, "update");
    }
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    if (this.#isDisposed) {
      return false;
    }
    let isMoving = this.#alpha.step(deltaSeconds);
    isMoving = this.#scale.step(deltaSeconds) || isMoving;
    if (this.#isReduced()) {
      this.#collapseChain(this.#pointerX, this.#pointerY);
    } else {
      for (let index = 0; index < this.#nodes.length; index++) {
        const node = this.#nodes[index]!;
        if (index > 0) {
          const previous = this.#nodes[index - 1]!;
          node.x.target = previous.x.current;
          node.y.target = previous.y.current;
        }
        isMoving = node.x.step(deltaSeconds) || isMoving;
        isMoving = node.y.step(deltaSeconds) || isMoving;
      }
    }
    if (!this.#isEntered && !isMoving && this.#alpha.current <= ALPHA_HIDE_THRESHOLD) {
      this.#scale.jumpTo(0);
    }
    startTask(this.#draw, "render");
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed || this.#width <= 0 || this.#height <= 0 || this.#nodes.length === 0) {
      return false;
    }
    const ratio = readPixelRatio();
    if (ratio !== this.#pixelRatio) {
      this.#fit();
      return false;
    }
    const context = this.#context;
    context.clearRect(0, 0, this.#width, this.#height);
    const alpha = Math.min(Math.max(this.#alpha.current, 0), 1);
    if (alpha <= ALPHA_HIDE_THRESHOLD) {
      return false;
    }
    const scale = Math.min(Math.max(this.#scale.current, 0), MAX_SCALE);
    const baseRadius = this.#radius * scale;
    if (baseRadius <= MIN_VISIBLE_RADIUS) {
      return false;
    }
    context.save();
    context.globalAlpha = alpha;
    context.fillStyle = this.#fill;
    if (this.#isReduced()) {
      const head = this.#nodes[0]!;
      this.#fillCircle(head.x.current, head.y.current, baseRadius);
    } else if (this.#style === "magnet") {
      this.#drawMagnet(baseRadius);
    } else {
      this.#drawTrail(baseRadius);
    }
    context.restore();
    return false;
  };

  #fillCircle(x: number, y: number, radius: number): void {
    const context = this.#context;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }

  #computeTangents(count: number): number {
    let spineLength = 0;
    for (let index = 1; index < count; index++) {
      const prev = this.#nodes[index - 1]!;
      const curr = this.#nodes[index]!;
      spineLength += Math.hypot(prev.x.current - curr.x.current, prev.y.current - curr.y.current);
    }
    for (let index = 0; index < count; index++) {
      const forward = this.#nodes[Math.max(index - 1, 0)]!;
      const backward = this.#nodes[Math.min(index + 1, count - 1)]!;
      let dx = forward.x.current - backward.x.current;
      let dy = forward.y.current - backward.y.current;
      let length = Math.hypot(dx, dy);
      if (length <= TANGENT_EPSILON && index > 0) {
        const prev = this.#nodes[index - 1]!;
        const curr = this.#nodes[index]!;
        dx = prev.x.current - curr.x.current;
        dy = prev.y.current - curr.y.current;
        length = Math.hypot(dx, dy);
      }
      if (length > TANGENT_EPSILON) {
        const inv = 1 / length;
        this.#txs[index] = dx * inv;
        this.#tys[index] = dy * inv;
        if (index === 0 && length > DIR_UPDATE_DISTANCE) {
          this.#dirX = dx * inv;
          this.#dirY = dy * inv;
        }
      } else if (index === 0) {
        this.#txs[0] = this.#dirX;
        this.#tys[0] = this.#dirY;
      } else {
        this.#txs[index] = this.#txs[index - 1]!;
        this.#tys[index] = this.#tys[index - 1]!;
      }
    }
    return spineLength;
  }

  #drawTrail(baseRadius: number): void {
    const count = this.#nodes.length;
    const head = this.#nodes[0]!;
    const spineLength = this.#computeTangents(count);
    const headSpeed = Math.hypot(head.x.velocity, head.y.velocity);
    const speedFactor = Math.min(headSpeed / SPEED_THIN_REF, 1);
    const stretchFactor = Math.min(spineLength / (baseRadius * STRETCH_WIDTH_RATIO), 1);
    const thinDrive = Math.max(speedFactor, stretchFactor * STRETCH_THIN_WEIGHT);
    const thinAmount = (BASE_THIN_FACTOR + VISCOSITY_THIN_FACTOR * this.#viscosity) * thinDrive;
    const headRadius = baseRadius * (1 - thinAmount);
    const rawBlend = Math.min(Math.max(spineLength / (baseRadius * 2), 0), 1);
    const ribbonBlend = rawBlend * rawBlend * (3 - 2 * rawBlend);
    if (ribbonBlend <= TANGENT_EPSILON) {
      this.#fillCircle(head.x.current, head.y.current, headRadius);
      return;
    }

    const headTx = this.#txs[0]!;
    const headTy = this.#tys[0]!;
    const headNx = -headTy;
    const headNy = headTx;
    const tail = this.#nodes[count - 1]!;
    const tailWidth = headRadius * MIN_TIP_RATIO;
    const pointCount = count * 2 + 2;
    const xs = this.#xs;
    const ys = this.#ys;

    const widthAt = (nodeIndex: number): number => {
      const ratio = nodeIndex / (count - 1);
      return headRadius * (Math.pow(1 - ratio, TAPER_POWER) * (1 - MIN_TIP_RATIO) + MIN_TIP_RATIO);
    };

    for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
      const circleAngle = (pointIndex / (count + 1)) * Math.PI;
      const cosAngle = Math.cos(circleAngle);
      const sinAngle = Math.sin(circleAngle);
      const circleX = head.x.current + headRadius * (cosAngle * headTx + sinAngle * headNx);
      const circleY = head.y.current + headRadius * (cosAngle * headTy + sinAngle * headNy);

      let ribbonX: number;
      let ribbonY: number;
      if (pointIndex === 0) {
        ribbonX = head.x.current + headRadius * headTx;
        ribbonY = head.y.current + headRadius * headTy;
      } else if (pointIndex === count + 1) {
        ribbonX = tail.x.current - tailWidth * this.#txs[count - 1]!;
        ribbonY = tail.y.current - tailWidth * this.#tys[count - 1]!;
      } else {
        const isLeftSide = pointIndex <= count;
        const nodeIndex = isLeftSide ? pointIndex - 1 : pointCount - 1 - pointIndex;
        const sideSign = isLeftSide ? 1 : -1;
        const node = this.#nodes[nodeIndex]!;
        const width = widthAt(nodeIndex);
        ribbonX = node.x.current - sideSign * width * this.#tys[nodeIndex]!;
        ribbonY = node.y.current + sideSign * width * this.#txs[nodeIndex]!;
      }

      xs[pointIndex] = circleX + (ribbonX - circleX) * ribbonBlend;
      ys[pointIndex] = circleY + (ribbonY - circleY) * ribbonBlend;
    }

    this.#traceClosedSpline(pointCount);
    this.#context.fill();
  }

  #drawMagnet(baseRadius: number): void {
    const head = this.#nodes[0]!;
    const tail = this.#nodes[this.#nodes.length - 1]!;
    const cx = head.x.current;
    const cy = head.y.current;
    const dx = head.x.velocity * MAGNET_VELOCITY_WEIGHT + (cx - tail.x.current);
    const dy = head.y.velocity * MAGNET_VELOCITY_WEIGHT + (cy - tail.y.current);
    const magnitude = Math.hypot(dx, dy);
    const stretch = Math.min(
      (magnitude / (baseRadius * MAGNET_STRETCH_DIVISOR)) *
        (MAGNET_STRETCH_BASE + this.#viscosity * MAGNET_STRETCH_VISCOSITY),
      MAX_MAGNET_STRETCH,
    );
    if (stretch <= ALPHA_HIDE_THRESHOLD || magnitude <= TANGENT_EPSILON) {
      this.#fillCircle(cx, cy, baseRadius);
      return;
    }

    const directionAngle = Math.atan2(dy, dx);
    const xs = this.#xs;
    const ys = this.#ys;
    for (let index = 0; index < MAGNET_SAMPLE_COUNT; index++) {
      const angle = (index / MAGNET_SAMPLE_COUNT) * Math.PI * 2;
      const delta = angle - directionAngle;
      // 前方を控えめに・後尾をやや豊かに引き伸ばし，側面をくびれさせて液滴の有機的な歪みを表す．
      const distortion =
        MAGNET_ELLIPSE_WEIGHT * Math.cos(2 * delta) -
        MAGNET_TEAR_WEIGHT * Math.cos(delta) +
        MAGNET_TAIL_WEIGHT * Math.cos(3 * delta);
      const radius = baseRadius * (1 + stretch * distortion);
      xs[index] = cx + Math.cos(angle) * radius;
      ys[index] = cy + Math.sin(angle) * radius;
    }

    this.#traceClosedSpline(MAGNET_SAMPLE_COUNT);
    this.#context.fill();
  }

  #traceClosedSpline(count: number): void {
    const xs = this.#xs;
    const ys = this.#ys;
    const context = this.#context;
    context.beginPath();
    context.moveTo(xs[0]!, ys[0]!);
    for (let index = 0; index < count; index++) {
      const p0 = (index - 1 + count) % count;
      const p1 = index;
      const p2 = (index + 1) % count;
      const p3 = (index + 2) % count;
      const c1x = xs[p1]! + (xs[p2]! - xs[p0]!) / CATMULL_ROM_TENSION;
      const c1y = ys[p1]! + (ys[p2]! - ys[p0]!) / CATMULL_ROM_TENSION;
      const c2x = xs[p2]! - (xs[p3]! - xs[p1]!) / CATMULL_ROM_TENSION;
      const c2y = ys[p2]! - (ys[p3]! - ys[p1]!) / CATMULL_ROM_TENSION;
      context.bezierCurveTo(c1x, c1y, c2x, c2y, xs[p2]!, ys[p2]!);
    }
    context.closePath();
  }
}

/**
 * container の背面に，ポインタへ連続追従する墨跡トレイルまたはマグネットスポットを作成する．
 * @param container 航跡Canvasを配置する親要素．
 * @param options 見た目・追従トリガー・長さ・色などの設定．
 * @returns 追従制御と破棄を行う Wake インスタンス．
 */
export function createWake(container: HTMLElement, options: WakeOptions = {}): Wake {
  return new Wake(container, options);
}
