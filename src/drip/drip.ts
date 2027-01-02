// 墨の雫が落ちて滲む様子や，入力中を示す3つの点を描く．

import { InkStage, clampFinite } from "../core/backdrop.js";
import { prefersReducedMotion } from "../core/motionPreference.js";

/** Dripの描画スタイル． */
export type DripStyle = "hang" | "typing" | "badge" | "trace";

/** Dripの現在の状態． */
export interface DripSnapshot {
  readonly activeDrops: number;
  readonly typing: boolean;
  readonly active: boolean;
}

export interface DripOptions {
  /**
   * 描画スタイル．既定は "hang"．
   * "badge" は上端の水滴からちぎれて落ち，"trace" は落ちた跡が輪になって広がる．
   * "typing" の点は，setTyping(true) の間だけ描く．
   */
  style?: DripStyle | undefined;
  /** 墨の色．既定は "#14181c"． */
  fill?: string | undefined;
  /** 雫の半径（px）．既定は 7． */
  radius?: number | undefined;
  /** 落ちる加速度（px/秒²）．既定は 780． */
  gravity?: number | undefined;
  /** 落ちた跡が消えるまでの時間（秒）．既定は 2.2． */
  traceDuration?: number | undefined;
}

/** 1滴分の状態．落とすたびに作らず，同じものを使い回す． */
interface DropSlot {
  isActive: boolean;
  isLanded: boolean;
  xRatio: number;
  y: number;
  velocity: number;
  radius: number;
  /** 落ちてからの時間（秒）． */
  age: number;
  duration: number;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_RADIUS = 7;
const DEFAULT_GRAVITY = 780;
const DEFAULT_TRACE_DURATION = 2.2;
const MAX_DROPS = 8;
const MIN_DROP_X = 0.05;
const MAX_DROP_X = 0.95;
const FLOOR_GAP = 1.4;
const MAX_STRETCH = 0.65;
const STRETCH_SPEED = 900;
const TYPING_SPEED = 5.2;
const TYPING_DELAY = 0.85;
const TYPING_SPACING = 3.1;
const TYPING_LIFT = 1.2;
const TYPING_DOT_SCALE = 0.75;
const TRACE_LINE_WIDTH = 1.5;
// 落ちた跡の輪の，始まりと終わりの半径（雫の半径に対する倍率）．
const RING_START = 1.2;
const RING_END = 2.6;
// ちぎれる雫：落ち始めてからこの長さ（半径に対する倍率）まで，根元の水滴とくびれでつながる．
const NECK_LENGTH = 5;
// 背の低い要素でも着地する前にちぎれるよう，落ちる距離に対する割合でも制限する．
const NECK_TRAVEL_RATIO = 0.7;
const NECK_WIDTH = 0.8;

function createSlot(): DropSlot {
  return {
    isActive: false,
    isLanded: false,
    xRatio: 0.5,
    y: 0,
    velocity: 0,
    radius: DEFAULT_RADIUS,
    age: 0,
    duration: DEFAULT_TRACE_DURATION,
  };
}

/** 墨の雫と，入力中を示す点． */
export class Drip {
  readonly #stage: InkStage;
  readonly #slots: readonly DropSlot[] = Array.from({ length: MAX_DROPS }, createSlot);
  #options: DripOptions = {};
  #style: DripStyle = "hang";
  #fill = DEFAULT_FILL;
  #radius = DEFAULT_RADIUS;
  #gravity = DEFAULT_GRAVITY;
  #traceDuration = DEFAULT_TRACE_DURATION;
  #nextSlot = 0;
  #isTyping = false;
  #typingPhase = 0;

  constructor(container: HTMLElement, options: DripOptions = {}) {
    this.#applyLook(options);
    this.#stage = new InkStage(container, {
      step: (deltaSeconds) => this.#step(deltaSeconds),
      settle: (isHidden) => (isHidden ? this.#removeAll() : this.#landAll()),
      isSettled: () => this.#isSettled(),
      hasArrived: () => !this.#hasDrops(),
      draw: (context, width, height) => this.#draw(context, width, height),
    });
    this.#stage.start();
  }

  /** 横の位置（左端が0，右端が1）から1滴を落とす．同時に描くのは8滴までで，超えると古いものから消える． */
  drop(xRatio = 0.5): void {
    if (this.#stage.isDisposed) {
      return;
    }
    const slot = this.#slots[this.#nextSlot]!;
    this.#nextSlot = (this.#nextSlot + 1) % MAX_DROPS;
    slot.isActive = true;
    slot.isLanded = false;
    slot.xRatio = clampFinite(xRatio, MIN_DROP_X, MAX_DROP_X, 0.5);
    slot.y = this.#radius;
    slot.velocity = 0;
    slot.radius = this.#radius;
    slot.age = 0;
    slot.duration = this.#traceDuration;
    this.#stage.move();
  }

  /** 入力中を示す3つの点を，出すか消すかを切り替える． */
  setTyping(isTyping: boolean): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#isTyping = isTyping;
    this.#stage.update();
  }

  /** すべての雫と点を消す． */
  clear(): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#isTyping = false;
    this.#removeAll();
    this.#stage.completion.cancel();
    this.#stage.update();
  }

  /** 見た目の設定を変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る．半径と時間は，次に落とす雫から変わる． */
  configure(options: DripOptions): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#applyLook(options);
    this.#stage.update();
  }

  /** 現在の状態を返す． */
  getSnapshot(): DripSnapshot {
    return {
      activeDrops: this.#slots.filter((slot) => slot.isActive).length,
      typing: this.#isTyping,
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
    this.#isTyping = false;
    this.#removeAll();
  }

  #applyLook(changes: DripOptions): void {
    this.#options = { ...this.#options, ...changes };
    const { style, fill, radius, gravity, traceDuration } = this.#options;
    this.#style = style ?? "hang";
    this.#fill = fill ?? DEFAULT_FILL;
    this.#radius = clampFinite(radius, 2, 32, DEFAULT_RADIUS);
    this.#gravity = clampFinite(gravity, 80, 3000, DEFAULT_GRAVITY);
    this.#traceDuration = clampFinite(traceDuration, 0.3, 10, DEFAULT_TRACE_DURATION);
  }

  /** 雫が止まる高さ．"trace" では，広がりきった輪が下端からはみ出さない高さにする． */
  #getFloor({ radius }: DropSlot): number {
    const { height } = this.#stage;
    if (this.#style === "trace") {
      return height - this.#getRingRadius(radius) - TRACE_LINE_WIDTH / 2;
    }
    return Math.max(radius, height - radius * FLOOR_GAP);
  }

  /** 落ちた跡の輪が，広がりきったときの半径．背の低い要素では，高さに収まる大きさまでにする． */
  #getRingRadius(radius: number): number {
    const room = Math.max(0, this.#stage.height - TRACE_LINE_WIDTH) / 2;
    return Math.min(radius * RING_END, room);
  }

  /** 動きを減らす設定では，点を揺らさずに出したままにする．雫の跡は，時間がたてば消す． */
  #isSettled(): boolean {
    const isSwaying = this.#isTyping && !prefersReducedMotion();
    return !isSwaying && !this.#hasDrops();
  }

  #hasDrops(): boolean {
    return this.#slots.some((slot) => slot.isActive);
  }

  #landAll(): void {
    for (const slot of this.#slots) {
      slot.isLanded = true;
    }
  }

  #removeAll(): void {
    for (const slot of this.#slots) {
      slot.isActive = false;
    }
  }

  #step(deltaSeconds: number): boolean {
    if (this.#isTyping) {
      this.#typingPhase += deltaSeconds * TYPING_SPEED;
    }
    for (const slot of this.#slots) {
      if (slot.isActive) {
        this.#stepDrop(slot, deltaSeconds);
      }
    }
    return !this.#isSettled();
  }

  #stepDrop(slot: DropSlot, deltaSeconds: number): void {
    if (slot.isLanded) {
      slot.age += deltaSeconds;
      slot.isActive = slot.age < slot.duration;
      return;
    }
    slot.velocity += this.#gravity * deltaSeconds;
    slot.y += slot.velocity * deltaSeconds;
    slot.isLanded = slot.y >= this.#getFloor(slot);
  }

  #draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    context.fillStyle = this.#fill;
    context.strokeStyle = this.#fill;
    if (this.#isTyping) {
      this.#drawTyping(context, width, height);
    }
    for (const slot of this.#slots) {
      if (!slot.isActive) {
        continue;
      }
      const x = slot.xRatio * width;
      if (slot.isLanded) {
        this.#drawLanded(context, slot, x);
      } else {
        this.#drawFalling(context, slot, x);
      }
    }
  }

  #drawFalling(context: CanvasRenderingContext2D, slot: DropSlot, x: number): void {
    if (this.#style === "badge") {
      this.#drawRoot(context, slot, x);
    }
    const stretch = 1 + Math.min(MAX_STRETCH, slot.velocity / STRETCH_SPEED);
    context.beginPath();
    context.ellipse(
      x,
      slot.y,
      slot.radius / Math.sqrt(stretch),
      slot.radius * stretch,
      0,
      0,
      Math.PI * 2,
    );
    context.fill();
  }

  /** ちぎれる雫の，上端に残る水滴と，雫とつながるくびれを描く． */
  #drawRoot(context: CanvasRenderingContext2D, slot: DropSlot, x: number): void {
    const { radius, y } = slot;
    const travel = Math.max(1, this.#getFloor(slot) - radius);
    const fallen = y - radius;
    // 雫が離れるにつれて，残った水滴は引いていく．
    context.beginPath();
    context.arc(x, radius, radius * Math.max(0, 1 - fallen / travel), 0, Math.PI * 2);
    context.fill();
    const tension = fallen / Math.min(radius * NECK_LENGTH, travel * NECK_TRAVEL_RATIO);
    if (tension >= 1) {
      return;
    }
    const waist = radius * NECK_WIDTH * (1 - tension);
    const middle = (radius + y) / 2;
    const shoulder = radius * NECK_WIDTH;
    context.beginPath();
    context.moveTo(x - shoulder, radius);
    context.quadraticCurveTo(x - waist, middle, x - shoulder, y);
    context.lineTo(x + shoulder, y);
    context.quadraticCurveTo(x + waist, middle, x + shoulder, radius);
    context.closePath();
    context.fill();
  }

  #drawLanded(context: CanvasRenderingContext2D, slot: DropSlot, x: number): void {
    const { radius } = slot;
    const faded = clampFinite(slot.age / slot.duration, 0, 1, 1);
    const y = this.#getFloor(slot);
    context.globalAlpha = 1 - faded;
    context.beginPath();
    if (this.#style === "trace") {
      const end = this.#getRingRadius(radius);
      const start = Math.min(radius * RING_START, end);
      context.lineWidth = TRACE_LINE_WIDTH;
      context.arc(x, y, start + (end - start) * faded, 0, Math.PI * 2);
      context.stroke();
    } else {
      context.ellipse(x, y, radius * (1.1 + faded * 0.4), radius * 0.55, 0, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  #drawTyping(context: CanvasRenderingContext2D, width: number, height: number): void {
    const radius = this.#radius;
    for (let index = 0; index < 3; index++) {
      const wave = prefersReducedMotion()
        ? 0
        : Math.sin(this.#typingPhase - index * TYPING_DELAY);
      const x = width / 2 + (index - 1) * radius * TYPING_SPACING;
      const y = height / 2 - Math.max(0, wave) * radius * TYPING_LIFT;
      context.beginPath();
      context.arc(x, y, radius * TYPING_DOT_SCALE, 0, Math.PI * 2);
      context.fill();
    }
  }
}

/** 墨の雫と，入力中を示す点を描く表現を，要素に付ける． */
export function createDrip(container: HTMLElement, options?: DripOptions): Drip {
  return new Drip(container, options);
}
