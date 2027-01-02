// 音の大きさや測定値の列を，波形や棒の並びとして描く．値は利用者側から渡す．

import { InkStage, clampFinite } from "../core/backdrop.js";

/** Crestの描画スタイル． */
export type CrestStyle = "ribbon" | "bars" | "mirror";

/** Crestの現在の状態． */
export interface CrestSnapshot {
  readonly bands: number;
  readonly peak: number;
  readonly active: boolean;
}

export interface CrestOptions {
  /** 描画スタイル．既定は "ribbon"． */
  style?: CrestStyle | undefined;
  /** 墨の色．既定は "#14181c"． */
  fill?: string | undefined;
  /** 横に並べる値の数（3〜256）．既定は 24． */
  bands?: number | undefined;
  /** 値が上がるときの速さ（1/秒）．既定は 28． */
  attack?: number | undefined;
  /** 値が下がるときの速さ（1/秒）．既定は 7． */
  release?: number | undefined;
  /** これより小さい値は 0 とみなす（0〜0.5）．既定は 0.015． */
  noiseGate?: number | undefined;
  /** 高さに対する波の大きさ（0.1〜0.95）．既定は 0.8． */
  amplitude?: number | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_BANDS = 24;
const MIN_BANDS = 3;
const MAX_BANDS = 256;
const DEFAULT_ATTACK = 28;
const DEFAULT_RELEASE = 7;
const DEFAULT_NOISE_GATE = 0.015;
const DEFAULT_AMPLITUDE = 0.8;
const SETTLE_EPSILON = 0.001;
const DEFAULT_PUSH = 0.5;

/**
 * 数値の列を，target の長さに合わせて読み直す．新しい配列は作らない．
 */
export function resampleIntoBuffer(
  source: ArrayLike<number>,
  target: Float32Array,
  noiseGate: number,
): void {
  const targetLen = target.length;
  const sourceLen = source.length;
  if (targetLen === 0) {
    return;
  }
  if (sourceLen === 0) {
    target.fill(0);
    return;
  }

  for (let i = 0; i < targetLen; i++) {
    // 読み直した先が1つだけのときは，先頭の値を使う．
    const srcPos = targetLen === 1 ? 0 : (i / (targetLen - 1)) * (sourceLen - 1);
    const low = Math.floor(srcPos);
    const high = Math.min(sourceLen - 1, low + 1);
    const t = srcPos - low;

    const a = clampFinite(source[low] ?? 0, 0, 1, 0);
    const b = clampFinite(source[high] ?? 0, 0, 1, 0);
    const raw = a + (b - a) * t;
    target[i] = raw < noiseGate ? 0 : raw;
  }
}

/**
 * 値を1フレーム分進める．上がるときと下がるときで速さを変える．すべて目標に着いたら true を返す．
 */
export function stepEnvelopeBuffer(
  current: Float32Array,
  target: Float32Array,
  dt: number,
  attack: number,
  release: number,
): boolean {
  let settled = true;
  for (let i = 0; i < current.length; i++) {
    const tgt = target[i]!;
    const cur = current[i]!;
    const diff = tgt - cur;
    if (Math.abs(diff) <= SETTLE_EPSILON) {
      current[i] = tgt;
      continue;
    }
    const rate = diff > 0 ? attack : release;
    const factor = 1 - Math.exp(-rate * dt);
    const next = cur + diff * factor;
    if (Math.abs(tgt - next) <= SETTLE_EPSILON) {
      current[i] = tgt;
    } else {
      current[i] = next;
      settled = false;
    }
  }
  return settled;
}

/** 渡された値の列を，波形や棒の並びで表す． */
export class Crest {
  readonly #stage: InkStage;
  readonly #current: Float32Array;
  readonly #target: Float32Array;
  #options: CrestOptions = {};
  #style: CrestStyle = "ribbon";
  #fill = DEFAULT_FILL;
  #attack = DEFAULT_ATTACK;
  #release = DEFAULT_RELEASE;
  #noiseGate = DEFAULT_NOISE_GATE;
  #amplitude = DEFAULT_AMPLITUDE;
  #isSettled = true;

  constructor(container: HTMLElement, options: CrestOptions = {}) {
    this.#applyLook(options);
    const bands = clampFinite(options.bands, MIN_BANDS, MAX_BANDS, DEFAULT_BANDS);
    this.#current = new Float32Array(Math.round(bands));
    this.#target = new Float32Array(Math.round(bands));
    this.#stage = new InkStage(container, {
      step: (deltaSeconds) => this.#step(deltaSeconds),
      settle: () => {
        this.#current.set(this.#target);
        this.#isSettled = true;
      },
      isSettled: () => this.#isSettled,
      draw: (context, width, height) => this.#draw(context, width, height),
    });
    this.#stage.start();
  }

  /** 値の列（それぞれ0〜1）を渡す．長さは bands と違ってもよい． */
  setValues(values: ArrayLike<number>): void {
    if (this.#stage.isDisposed) {
      return;
    }
    resampleIntoBuffer(values, this.#target, this.#noiseGate);
    this.#follow();
  }

  /** 1つの値（0〜1）を，中央が高い山の形で表す． */
  setLevel(level: number): void {
    if (this.#stage.isDisposed) {
      return;
    }
    const clamped = clampFinite(level, 0, 1, 0);
    const gated = clamped < this.#noiseGate ? 0 : clamped;
    const last = this.#target.length - 1;
    for (let i = 0; i <= last; i++) {
      this.#target[i] = gated * Math.sin((i / last) * Math.PI);
    }
    this.#follow();
  }

  /** 渡されている値を変えずに，いったん下げてから元の高さへ戻す．strength は下げる割合（0〜1）． */
  push(strength = DEFAULT_PUSH): void {
    if (this.#stage.isDisposed) {
      return;
    }
    const kept = 1 - clampFinite(strength, 0, 1, DEFAULT_PUSH);
    this.#current.forEach((value, index) => {
      this.#current[index] = value * kept;
    });
    this.#follow();
  }

  /** すべての値を0に戻す． */
  clear(): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#target.fill(0);
    this.#follow();
  }

  /** 見た目や速さを変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る． */
  configure(options: Omit<CrestOptions, "bands">): void {
    if (this.#stage.isDisposed) {
      return;
    }
    this.#applyLook(options);
    this.#stage.update();
  }

  /** 現在の状態を返す． */
  getSnapshot(): CrestSnapshot {
    return {
      bands: this.#current.length,
      peak: this.#current.reduce((peak, value) => Math.max(peak, value), 0),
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
  }

  #applyLook(changes: CrestOptions): void {
    this.#options = { ...this.#options, ...changes };
    const { style, fill, attack, release, noiseGate, amplitude } = this.#options;
    this.#style = style ?? "ribbon";
    this.#fill = fill ?? DEFAULT_FILL;
    this.#attack = clampFinite(attack, 1, 200, DEFAULT_ATTACK);
    this.#release = clampFinite(release, 0.5, 100, DEFAULT_RELEASE);
    this.#noiseGate = clampFinite(noiseGate, 0, 0.5, DEFAULT_NOISE_GATE);
    this.#amplitude = clampFinite(amplitude, 0.1, 0.95, DEFAULT_AMPLITUDE);
  }

  #follow(): void {
    this.#isSettled = this.#current.every(
      (value, index) => Math.abs(value - this.#target[index]!) <= SETTLE_EPSILON,
    );
    this.#stage.move();
  }

  #step(deltaSeconds: number): boolean {
    this.#isSettled = stepEnvelopeBuffer(
      this.#current,
      this.#target,
      deltaSeconds,
      this.#attack,
      this.#release,
    );
    return !this.#isSettled;
  }

  #draw(context: CanvasRenderingContext2D, width: number, height: number): void {
    context.fillStyle = this.#fill;
    context.strokeStyle = this.#fill;
    if (this.#style === "bars") {
      this.#drawBars(context, width, height);
    } else if (this.#style === "mirror") {
      this.#drawMirror(context, width, height);
    } else {
      this.#drawRibbon(context, width, height);
    }
  }

  #drawBars(context: CanvasRenderingContext2D, width: number, height: number): void {
    const len = this.#current.length;
    const slot = width / len;
    const barWidth = Math.max(2, slot * 0.56);
    const maxH = height * this.#amplitude;
    const centerY = height * 0.5;

    for (let i = 0; i < len; i++) {
      const h = Math.max(2, this.#current[i]! * maxH);
      const x = i * slot + (slot - barWidth) * 0.5;
      const y = centerY - h * 0.5;
      const r = Math.min(barWidth * 0.5, h * 0.5);
      context.beginPath();
      context.roundRect(x, y, barWidth, h, r);
      context.fill();
    }
  }

  #drawRibbon(context: CanvasRenderingContext2D, width: number, height: number): void {
    const len = this.#current.length;
    const stepX = len > 1 ? width / (len - 1) : width;
    const baseY = height * 0.5;
    const maxHalf = height * this.#amplitude * 0.48;

    context.beginPath();
    context.moveTo(0, baseY - this.#current[0]! * maxHalf);
    for (let i = 0; i < len - 1; i++) {
      const x0 = i * stepX;
      const x1 = (i + 1) * stepX;
      const midX = (x0 + x1) * 0.5;
      const y0 = baseY - this.#current[i]! * maxHalf;
      const y1 = baseY - this.#current[i + 1]! * maxHalf;
      context.quadraticCurveTo(x0, y0, midX, (y0 + y1) * 0.5);
    }
    context.lineTo(width, baseY - this.#current[len - 1]! * maxHalf);
    context.lineWidth = Math.max(2, height * 0.05);
    context.lineCap = "round";
    context.stroke();
  }

  #drawMirror(context: CanvasRenderingContext2D, width: number, height: number): void {
    const len = this.#current.length;
    const stepX = len > 1 ? width / (len - 1) : width;
    const centerY = height * 0.5;
    const maxHalf = height * this.#amplitude * 0.48;

    context.beginPath();
    context.moveTo(0, centerY - this.#current[0]! * maxHalf);
    for (let i = 1; i < len; i++) {
      context.lineTo(i * stepX, centerY - this.#current[i]! * maxHalf);
    }
    for (let i = len - 1; i >= 0; i--) {
      context.lineTo(i * stepX, centerY + this.#current[i]! * maxHalf);
    }
    context.closePath();
    context.fill();
  }
}

/** 値の列を波形や棒の並びで表す表現を，要素に付ける． */
export function createCrest(container: HTMLElement, options?: CrestOptions): Crest {
  return new Crest(container, options);
}
