// 要素の外周（縁）に沿って，フォーカスリングやホバー発光を 1D 周期液体ボーダーとして描く．
// 角丸矩形の弧長パラメータ s ∈ [0, 1) で位置と内向き法線を求め，背面 Canvas の内周に沿って描画する．

import { placeBackdrop, toLocalPoint, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue, type SpringValueOptions } from "../core/springValue.js";

/** 自動応答させる入力の種類．"manual" は API からのみ発火する． */
export type BrimTrigger = "hover" | "focus" | "both" | "manual";

export interface BrimOptions {
  /** 液体の塗り．文字列・グラデーション・パターンを指定できる．既定は "#14181c"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 基本の線幅（px）．既定は 2.5． */
  lineWidth?: number | undefined;
  /** 角の丸み（px）．省略時はコンテナの borderTopLeftRadius から自動取得する． */
  radius?: number | undefined;
  /** 自動で反応する入力．既定は "both"． */
  trigger?: BrimTrigger | undefined;
  /** ホバー時にポインタ付近へ内向きに膨らむ量（px）．既定は 4． */
  swell?: number | undefined;
  /** 展開や追従の速さ（秒）．既定は 0.35． */
  response?: number | undefined;
  /** 減衰比．既定は 0.82． */
  dampingRatio?: number | undefined;
  /** OSの「視差効果を減らす」設定に従い，流し込みや波打ちを省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_LINE_WIDTH = 2.5;
const DEFAULT_TRIGGER: BrimTrigger = "both";
const DEFAULT_SWELL = 4;
const DEFAULT_RESPONSE = 0.35;
const DEFAULT_DAMPING_RATIO = 0.82;
const DEFAULT_ORIGIN = 0.5;
const DEFAULT_PULSE = 1;
const MAX_PULSE = 4;
const MAX_PIXEL_RATIO = 2;
const PERCENT = 100;
const SAMPLES = 120;
const WAVE_MODES = 3;
const RIGHT_ARM_LAG = 1.06;
const TIP_TAPER = 0.035;
const MERGE_THRESHOLD = 0.94;
const MERGE_WAVE_SPEED = 24;
const PULSE_BOOST_SPEED = 120;
const PULSE_WAVE_SPEED = 55;
const HOVER_ARC_SIGMA = 0.11;
const REDUCED_HOVER_ALPHA = 0.45;
const HIDE_EPSILON = 0.02;
const ARC_EPSILON = 0.002;
const ARC_REST = { restDistance: 0.001, restSpeed: 0.01 };
const PULSE_REST = { restDistance: 0.015, restSpeed: 0.15 };

const ARC_L = 0;
const ARC_R = 1;
const HOVER_S = 2;
const HOVER_P = 3;
const PULSE_I = 4;
const WAVE_START = 5;

const FOCUS_EVENTS = ["focusin", "focusout", "pointerdown"] as const;
const HOVER_EVENTS = ["pointermove", "pointerenter", "pointerleave", "pointercancel"] as const;

function wrapUnit(v: number): number {
  const w = v % 1;
  return w < 0 ? w + 1 : w;
}

function periodicDelta(from: number, to: number): number {
  return ((((to - from) % 1) + 1.5) % 1) - 0.5;
}

function clampUnit(v: number): number {
  return Math.min(Math.max(v, 0), 1);
}

function smoothstep(edge: number, x: number): number {
  const t = clampUnit(x / edge);
  return t * t * (3 - 2 * t);
}

function positiveOr(v: number | undefined, fallback: number): number {
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : fallback;
}

function isNonNegative(v: number | undefined): v is number {
  return v !== undefined && Number.isFinite(v) && v >= 0;
}

function readPixelRatio(): number {
  const r = typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  return Math.min(Math.max(r, 1), MAX_PIXEL_RATIO);
}

function readCornerRadius(el: HTMLElement, w: number, h: number): number {
  const raw = getComputedStyle(el).borderTopLeftRadius;
  if (typeof raw !== "string") {
    return 0;
  }
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? (raw.includes("%") ? (n / PERCENT) * Math.min(w, h) : n) : 0;
}

function makeSpring(
  initial: number,
  response: number,
  dampingRatio: number,
  rest: SpringValueOptions = ARC_REST,
): SpringValue {
  return new SpringValue(initial, { response, dampingRatio, ...rest });
}

/** 角丸矩形の縁に沿って，フォーカスリングやホバー発光の液体ボーダーを描く． */
export class Brim {
  readonly #el: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #stopMotion: () => void;
  readonly #springs: SpringValue[];
  // PULSE_I から後ろは，脈動と波のばね．
  readonly #completion = new Completion(
    () => this.#springs.every((spring, index) => index >= PULSE_I || spring.isAtRest()),
    () => this.#springs.some((spring, index) => index >= PULSE_I && !spring.isAtRest()),
  );
  readonly #baseX = new Float64Array(SAMPLES);
  readonly #baseY = new Float64Array(SAMPLES);
  readonly #normX = new Float64Array(SAMPLES);
  readonly #normY = new Float64Array(SAMPLES);
  readonly #thick = new Float64Array(SAMPLES);
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #lineW = DEFAULT_LINE_WIDTH;
  #radius: number | undefined;
  #trigger: BrimTrigger = DEFAULT_TRIGGER;
  #bound: BrimTrigger = "manual";
  #swell = DEFAULT_SWELL;
  #response = DEFAULT_RESPONSE;
  #damping = DEFAULT_DAMPING_RATIO;
  #respectMotion = true;
  #focused = false;
  #hovered = false;
  #origin = DEFAULT_ORIGIN;
  #ptrS: number | undefined;
  #merged = false;
  #w = 0;
  #h = 0;
  #dpr = 0;
  #inset = 0;
  #r = 0;
  #hx = 0;
  #hy = 0;
  #perim = 0;
  #disposed = false;

  constructor(container: HTMLElement, options: BrimOptions = {}) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D を利用できないため，液体ボーダーを描けません");
    }
    this.#el = container;
    this.#canvas = canvas;
    this.#ctx = ctx;
    this.#springs = [
      makeSpring(0, DEFAULT_RESPONSE, DEFAULT_DAMPING_RATIO),
      makeSpring(0, DEFAULT_RESPONSE * RIGHT_ARM_LAG, DEFAULT_DAMPING_RATIO),
      makeSpring(DEFAULT_ORIGIN, 0.22, 0.9),
      makeSpring(0, 0.26, 0.92),
      makeSpring(0, 0.36, 0.95, PULSE_REST),
      ...Array.from({ length: WAVE_MODES * 2 }, (_, i) => {
        const order = i >> 1;
        return makeSpring(0, 0.38 - order * 0.03, 0.32 + order * 0.04, PULSE_REST);
      }),
    ];
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    canvas.style.borderRadius = "inherit";
    this.#stopMotion = onReducedMotionChange(() => this.#onMotion());
    this.configure(options);
    this.#fit();
  }

  /** 現在フォーカス状態にあるかどうか． */
  get isFocused(): boolean {
    return this.#focused;
  }

  /**
   * 起点から左右へ液体リングを回り込ませてフォーカス状態にする．
   * @param place 展開を始める外周位置（0〜1）．省略時は直近のポインタ位置または下端中央．
   */
  focus(place?: number): void {
    if (this.#disposed) {
      return;
    }
    const valid = place !== undefined && Number.isFinite(place) ? wrapUnit(place) : undefined;
    if (!this.#focused || valid !== undefined) {
      this.#origin = valid ?? this.#ptrS ?? DEFAULT_ORIGIN;
    }
    this.#focused = true;
    if (Math.min(this.#springs[ARC_L]!.current, this.#springs[ARC_R]!.current) < MERGE_THRESHOLD) {
      this.#merged = false;
    }
    this.#springs[ARC_L]!.target = 1;
    this.#springs[ARC_R]!.target = 1;
    this.#commit();
  }

  /** フォーカスリングを起点へ向かって滑らかに退かせる． */
  blur(): void {
    if (this.#disposed) {
      return;
    }
    this.#focused = false;
    this.#merged = false;
    this.#springs[ARC_L]!.target = 0;
    this.#springs[ARC_R]!.target = 0;
    this.#commit();
  }

  /**
   * 指定座標（コンテナ内 px）に最も近い外周点へ膨らみとハイライト弧を追従させる．
   * @param x X 座標（px）．
   * @param y Y 座標（px）．
   */
  hover(x: number, y: number): void {
    if (this.#disposed || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    const s = this.#project(x, y);
    this.#ptrS = s;
    const hoverS = this.#springs[HOVER_S]!;
    const hoverP = this.#springs[HOVER_P]!;
    const idle = !this.#hovered && hoverP.current <= ARC_EPSILON;
    this.#hovered = true;
    if (idle) {
      hoverS.jumpTo(s);
    } else {
      hoverS.target = hoverS.current + periodicDelta(hoverS.current, s);
    }
    hoverP.target = 1;
    this.#commit();
  }

  /** ホバー状態の膨らみとハイライト弧を収束させる． */
  leave(): void {
    if (this.#disposed) {
      return;
    }
    this.#hovered = false;
    this.#ptrS = undefined;
    this.#springs[HOVER_P]!.target = 0;
    this.#commit();
  }

  /**
   * バリデーション通知や完了演出のため，外周全体へ瞬間的な太さ波紋パルスを伝播させる．
   * @param strength パルスの強さ．既定は 1．
   * @param place 発生させる外周位置（0〜1）．省略時はホバー位置またはフォーカス起点．
   */
  pulse(strength = DEFAULT_PULSE, place?: number): void {
    if (this.#disposed || !Number.isFinite(strength) || strength <= 0 || this.#reduced()) {
      return;
    }
    const clamped = Math.min(strength, MAX_PULSE);
    const origin =
      place !== undefined && Number.isFinite(place)
        ? wrapUnit(place)
        : this.#hovered
          ? wrapUnit(this.#springs[HOVER_S]!.current)
          : this.#origin;
    this.#springs[PULSE_I]!.velocity += clamped * PULSE_BOOST_SPEED;
    this.#wave(origin, clamped * PULSE_WAVE_SPEED);
    this.#completion.begin(true);
    this.#wake();
  }

  /** 塗り・線幅・角丸・発火条件などの設定を更新する． */
  configure(options: BrimOptions): void {
    if (this.#disposed) {
      return;
    }
    if (options.fill !== undefined) {
      this.#fill = options.fill;
    }
    this.#lineW = positiveOr(options.lineWidth, this.#lineW);
    if ("radius" in options) {
      if (options.radius === undefined) {
        this.#radius = undefined;
      } else if (isNonNegative(options.radius)) {
        this.#radius = options.radius;
      }
    }
    if (options.trigger !== undefined) {
      this.#trigger = options.trigger;
    }
    if (isNonNegative(options.swell)) {
      this.#swell = options.swell;
    }
    this.#response = positiveOr(options.response, this.#response);
    this.#damping = positiveOr(options.dampingRatio, this.#damping);
    if (options.respectReducedMotion !== undefined) {
      this.#respectMotion = options.respectReducedMotion;
    }
    this.#springs[ARC_L]!.setSpring({ response: this.#response, dampingRatio: this.#damping });
    this.#springs[ARC_R]!.setSpring({ response: this.#response * RIGHT_ARM_LAG, dampingRatio: this.#damping });
    this.#syncGeom();
    this.#syncBind(true);
    this.#onMotion();
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** ボーダーを消し，イベント購読・ループ・Backdrop を確実に解放する． */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#completion.dispose();
    stopTask(this.#step);
    stopTask(this.#draw);
    this.#syncBind(false);
    this.#stopMotion();
    this.#backdrop.remove();
    this.#focused = false;
    this.#hovered = false;
    this.#ptrS = undefined;
    this.#snap();
  }

  #reduced(): boolean {
    return this.#respectMotion && prefersReducedMotion();
  }

  #commit(): void {
    this.#completion.beginIfMoving();
    if (this.#reduced()) {
      this.#snap();
      this.#draw(0);
      return;
    }
    this.#wake();
  }

  #syncGeom(): void {
    const w = this.#w;
    const h = this.#h;
    const inset = Math.min(this.#lineW * 0.5, w * 0.25, h * 0.25);
    const cssR = this.#radius ?? (w > 0 && h > 0 ? readCornerRadius(this.#el, w, h) : 0);
    const outerR = Math.min(Math.max(cssR, 0), w * 0.5, h * 0.5);
    const iw = Math.max(w - inset * 2, 0);
    const ih = Math.max(h - inset * 2, 0);
    const r = Math.min(Math.max(outerR - inset, 0), iw * 0.5, ih * 0.5);
    const hx = Math.max(iw * 0.5 - r, 0);
    const hy = Math.max(ih * 0.5 - r, 0);
    const arc = Math.PI * 0.5 * r;
    const perim = (hx + hy + arc) * 4;
    this.#inset = inset;
    this.#r = r;
    this.#hx = hx;
    this.#hy = hy;
    this.#perim = perim;
    if (perim <= 0) {
      return;
    }
    const mx = w * 0.5;
    const my = h * 0.5;
    for (let i = 0; i < SAMPLES; i++) {
      const s = i / SAMPLES;
      const sx = s < 0.5 ? 1 : -1;
      const sy = s >= 0.25 && s < 0.75 ? 1 : -1;
      const d = Math.abs(((s + 0.25) % 0.5) - 0.25) * perim;
      const a = d <= hx ? 0 : r > 0 && d - hx < arc ? (d - hx) / r : Math.PI * 0.5;
      const lnx = -Math.sin(a);
      const lny = -Math.cos(a);
      const lx = d <= hx ? d : d - hx < arc ? hx - r * lnx : hx + r;
      const ly = d <= hx ? hy + r : d - hx < arc ? hy - r * lny : Math.max(hy - (d - hx - arc), 0);
      this.#baseX[i] = mx + sx * lx;
      this.#baseY[i] = my + sy * ly;
      this.#normX[i] = sx * lnx;
      this.#normY[i] = sy * lny;
    }
  }

  #project(px: number, py: number): number {
    if (this.#perim <= 0) {
      return DEFAULT_ORIGIN;
    }
    const dx = px - this.#w * 0.5;
    const dy = py - this.#h * 0.5;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    const ux = Math.max(ax - this.#hx, 0);
    const uy = Math.max(ay - this.#hy, 0);
    const qPos =
      ux > 0 && uy > 0
        ? this.#hx + Math.atan2(ux, uy) * this.#r
        : ux === 0 && (uy > 0 || this.#hy + this.#r - ay <= this.#hx + this.#r - ax)
          ? ax
          : this.#hx + Math.PI * 0.5 * this.#r + (this.#hy - ay);
    const u = qPos / this.#perim;
    return dx >= 0 ? (dy < 0 ? u : 0.5 - u) : dy >= 0 ? 0.5 + u : 1 - u;
  }

  #snap(): void {
    this.#springs[ARC_L]!.jumpTo(this.#focused ? 1 : 0);
    this.#springs[ARC_R]!.jumpTo(this.#focused ? 1 : 0);
    this.#springs[HOVER_P]!.jumpTo(this.#hovered ? 1 : 0);
    this.#springs[HOVER_S]!.jumpTo(wrapUnit(this.#springs[HOVER_S]!.target));
    for (let i = PULSE_I; i < this.#springs.length; i++) {
      this.#springs[i]!.jumpTo(0);
    }
    this.#merged = this.#focused;
  }

  #wave(place: number, speed: number): void {
    for (let order = 0; order < WAVE_MODES; order++) {
      const mode = order + 1;
      const angle = mode * Math.PI * 2 * place;
      const amp = speed / mode;
      this.#springs[WAVE_START + order * 2]!.velocity += amp * Math.cos(angle);
      this.#springs[WAVE_START + order * 2 + 1]!.velocity += amp * Math.sin(angle);
    }
  }

  #fit(): void {
    if (this.#disposed) {
      return;
    }
    const w = this.#el.clientWidth;
    const h = this.#el.clientHeight;
    const dpr = readPixelRatio();
    if (w === this.#w && h === this.#h && dpr === this.#dpr) {
      return;
    }
    this.#w = w;
    this.#h = h;
    this.#dpr = dpr;
    this.#syncGeom();
    this.#canvas.width = Math.round(w * dpr);
    this.#canvas.height = Math.round(h * dpr);
    this.#ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.#draw(0);
  }

  #onMotion(): void {
    if (this.#disposed) {
      return;
    }
    if (this.#reduced()) {
      this.#snap();
      stopTask(this.#step);
    }
    this.#draw(0);
  }

  readonly #onEvent = (event: Event): void => {
    const type = event.type;
    if (type === "focusin") {
      if (!this.#focused) {
        this.focus();
      }
      return;
    }
    if (type === "focusout") {
      const related = (event as FocusEvent).relatedTarget as Node | null | undefined;
      if (!related || typeof this.#el.contains !== "function" || !this.#el.contains(related)) {
        this.blur();
      }
      return;
    }
    if (type === "pointerleave" || type === "pointercancel") {
      this.leave();
      return;
    }
    const { clientX, clientY } = event as PointerEvent;
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return;
    }
    const { x, y } = toLocalPoint(this.#el, clientX, clientY);
    if (type === "pointerdown") {
      this.#ptrS = this.#project(x, y);
      return;
    }
    this.hover(x, y);
  };

  #syncBind(bind: boolean): void {
    const mode = bind ? this.#trigger : "manual";
    if (this.#bound === mode) {
      return;
    }
    const set = (on: boolean, names: readonly string[]): void => {
      for (const name of names) {
        if (on) {
          this.#el.addEventListener(name, this.#onEvent);
        } else {
          this.#el.removeEventListener(name, this.#onEvent);
        }
      }
    };
    set(mode === "focus" || mode === "both", FOCUS_EVENTS);
    set(mode === "hover" || mode === "both", HOVER_EVENTS);
    this.#bound = mode;
  }

  #wake(): void {
    if (!this.#disposed) {
      startTask(this.#step, "update");
    }
  }

  readonly #step: FrameTask = (dt) => {
    if (this.#disposed) {
      return false;
    }
    if (this.#reduced()) {
      this.#snap();
      startTask(this.#draw, "render");
      return false;
    }
    let moving = false;
    for (const spring of this.#springs) {
      moving = spring.step(dt) || moving;
    }
    if (
      this.#focused &&
      !this.#merged &&
      Math.min(this.#springs[ARC_L]!.current, this.#springs[ARC_R]!.current) >= MERGE_THRESHOLD
    ) {
      this.#merged = true;
      this.#wave(wrapUnit(this.#origin + 0.5), MERGE_WAVE_SPEED);
      moving = true;
    }
    const hoverS = this.#springs[HOVER_S]!;
    if (!moving && hoverS.isAtRest()) {
      hoverS.jumpTo(wrapUnit(hoverS.current));
    }
    startTask(this.#draw, "render");
    return moving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#disposed || this.#w <= 0 || this.#h <= 0 || this.#perim <= 0) {
      return false;
    }
    if (readPixelRatio() !== this.#dpr) {
      this.#fit();
      return false;
    }
    const ctx = this.#ctx;
    ctx.clearRect(0, 0, this.#w, this.#h);
    if (this.#reduced()) {
      if (!this.#focused && !this.#hovered) {
        return false;
      }
      ctx.save();
      if (!this.#focused) {
        ctx.globalAlpha = REDUCED_HOVER_ALPHA;
      }
      this.#ring();
      ctx.restore();
      return false;
    }

    const left = clampUnit(this.#springs[ARC_L]!.current);
    const right = clampUnit(this.#springs[ARC_R]!.current);
    const hover = clampUnit(this.#springs[HOVER_P]!.current);
    const pulse = Math.max(this.#springs[PULSE_I]!.current, 0);
    let hasWave = false;
    for (let i = WAVE_START; i < this.#springs.length; i++) {
      if (Math.abs(this.#springs[i]!.current) > HIDE_EPSILON) {
        hasWave = true;
        break;
      }
    }
    const calm = hover <= ARC_EPSILON && pulse <= HIDE_EPSILON && !hasWave;
    if (left <= ARC_EPSILON && right <= ARC_EPSILON && calm) {
      return false;
    }
    if (left >= 1 - ARC_EPSILON && right >= 1 - ARC_EPSILON && calm) {
      this.#ring();
      return false;
    }
    this.#ribbon(left, right, hover, pulse, hasWave);
    return false;
  };

  #ring(): void {
    const ctx = this.#ctx;
    ctx.beginPath();
    for (let i = 0; i < SAMPLES; i++) {
      if (i === 0) {
        ctx.moveTo(this.#baseX[0]!, this.#baseY[0]!);
      } else {
        ctx.lineTo(this.#baseX[i]!, this.#baseY[i]!);
      }
    }
    ctx.closePath();
    ctx.strokeStyle = this.#fill;
    ctx.lineWidth = this.#lineW;
    ctx.stroke();
  }

  #ribbon(left: number, right: number, hover: number, pulse: number, hasWave: boolean): void {
    const reachL = left > ARC_EPSILON ? left * (0.5 + TIP_TAPER) : 0;
    const reachR = right > ARC_EPSILON ? right * (0.5 + TIP_TAPER) : 0;
    const hoverPos = wrapUnit(this.#springs[HOVER_S]!.current);
    const maxThick = Math.min(this.#w, this.#h) * 0.45;
    const pulseUnit = clampUnit(pulse / Math.max(this.#lineW * 0.4, 1));
    let firstZero = -1;

    for (let i = 0; i < SAMPLES; i++) {
      const s = i / SAMPLES;
      const dCw = wrapUnit(s - this.#origin);
      const focusCov = smoothstep(
        TIP_TAPER,
        Math.max(reachR - dCw, reachL - (dCw === 0 ? 0 : 1 - dCw)),
      );

      let arcEnv = 0;
      let swellEnv = 0;
      if (hover > ARC_EPSILON) {
        const dH = Math.abs(periodicDelta(hoverPos, s));
        arcEnv = Math.exp(-(dH * dH) / (HOVER_ARC_SIGMA * HOVER_ARC_SIGMA));
        const a2 = arcEnv * arcEnv;
        swellEnv = a2 * a2;
      }

      const baseCov = Math.max(focusCov, arcEnv * hover);
      let wave = 0;
      if (hasWave) {
        const scale = Math.max(baseCov, pulseUnit);
        if (scale > 0) {
          for (let order = 0; order < WAVE_MODES; order++) {
            const angle = (order + 1) * Math.PI * 2 * s;
            wave +=
              this.#springs[WAVE_START + order * 2]!.current * Math.cos(angle) +
              this.#springs[WAVE_START + order * 2 + 1]!.current * Math.sin(angle);
          }
          wave *= scale;
        }
      }

      const thick = Math.min(
        Math.max(baseCov * this.#lineW + this.#swell * swellEnv * hover + pulse + wave, 0),
        maxThick,
      );
      this.#thick[i] = thick;
      if (thick <= HIDE_EPSILON && firstZero === -1) {
        firstZero = i;
      }
    }

    const ctx = this.#ctx;
    const trace = (start: number, count: number, step: number, inner: boolean, move: boolean): void => {
      for (let i = 0; i < count; i++) {
        const k = (((start + i * step) % SAMPLES) + SAMPLES) % SAMPLES;
        const t = this.#thick[k]!;
        const outOff = -Math.min(t * 0.5, this.#inset);
        const off = inner ? t + outOff : outOff;
        const x = this.#baseX[k]! + this.#normX[k]! * off;
        const y = this.#baseY[k]! + this.#normY[k]! * off;
        if (move && i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }
    };

    ctx.beginPath();
    let drew = false;
    if (firstZero === -1) {
      trace(0, SAMPLES, 1, false, true);
      ctx.closePath();
      trace(SAMPLES, SAMPLES, -1, true, true);
      ctx.closePath();
      drew = true;
    } else {
      let offset = 0;
      while (offset < SAMPLES) {
        if (this.#thick[(firstZero + offset) % SAMPLES]! <= HIDE_EPSILON) {
          offset++;
          continue;
        }
        const start = (firstZero + offset - 1 + SAMPLES) % SAMPLES;
        let runLen = 0;
        while (offset + runLen < SAMPLES && this.#thick[(firstZero + offset + runLen) % SAMPLES]! > HIDE_EPSILON) {
          runLen++;
        }
        const count = runLen + 2;
        trace(start, count, 1, false, true);
        trace(start + count - 1, count, -1, true, false);
        ctx.closePath();
        drew = true;
        offset += runLen;
      }
    }
    if (drew) {
      ctx.fillStyle = this.#fill;
      ctx.fill();
    }
  }
}

/**
 * container の外周に沿う 1D 周期液体ボーダー（フォーカスリング・ホバー発光）を作成する．
 * @param container ボーダーCanvasを配置する親要素．
 * @param options 塗り・線幅・角丸・発火条件・膨らみ量などの設定．
 * @returns フォーカス・ホバー・パルス制御と破棄を行う Brim インスタンス．
 */
export function createBrim(container: HTMLElement, options: BrimOptions = {}): Brim {
  return new Brim(container, options);
}
