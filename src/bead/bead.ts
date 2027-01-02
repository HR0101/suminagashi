// トグルスイッチ・スライダー・1Dプログレスバーを，水玉の伸びと表面張力で描く．
// 先行位置と追従位置の 2 つのばねと表面張力振動のばねを組み合わせ，格子を使わず解析パスで描画する．

import { placeBackdrop, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { notifyListeners, startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** 描画スタイル．"toggle" は水玉と解析メタボール接続，"track" は液面メニスカス付き充填． */
export type BeadStyle = "toggle" | "track";

/** 移動および充填の軸方向．"x" は左から右，"y" は上から下． */
export type BeadAxis = "x" | "y";

/** 動作中や値更新時に現在値（0〜1）を受け取るリスナー． */
export type BeadListener = (value: number) => void;

export interface BeadSettings {
  /** 見た目．既定は "toggle"． */
  style?: BeadStyle | undefined;
  /** 移動と充填の向き．既定は "x"． */
  axis?: BeadAxis | undefined;
  /** 水玉または液体の塗り．文字列・グラデーション・パターンを指定できる．既定は "#14181c"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 軌道背景の塗り．省略時は背景を描かない． */
  trackFill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 要素内側の余白（px）．既定は 0． */
  padding?: number | undefined;
  /** 粘り気（0〜1）．高いほど追従側が遅れ，くびれやメニスカスの伸びが強まる．既定は 0.6． */
  viscosity?: number | undefined;
  /** 先行側の速さ（秒）．小さいほど機敏に動く．既定は 0.28． */
  response?: number | undefined;
  /** 減衰比．1 で弾まなくなる．既定は 0.85． */
  dampingRatio?: number | undefined;
  /** style が "track" のとき，先端につまみ液滴も表示するかどうか．既定は false． */
  showKnob?: boolean | undefined;
  /** OSの「視差効果を減らす」設定に従い，伸び・くびれ・弾みを省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

export interface BeadOptions extends BeadSettings {
  /** 初期の状態値（0〜1）．既定は 0． */
  value?: number | undefined;
}

const DEFAULT_STYLE: BeadStyle = "toggle";
const DEFAULT_AXIS: BeadAxis = "x";
const DEFAULT_FILL = "#14181c";
const DEFAULT_PADDING = 0;
const DEFAULT_VISCOSITY = 0.6;
const DEFAULT_RESPONSE = 0.28;
const DEFAULT_DAMPING_RATIO = 0.85;
const MAX_PIXEL_RATIO = 2;
const OVERSCAN = 1;

const TRAIL_RESPONSE_FACTOR = 1.2;
const TRAIL_DAMPING_BOOST = 0.12;
const POSITION_REST = { restDistance: 0.0005, restSpeed: 0.005 };
const SURFACE_SPRING = {
  response: 0.24,
  dampingRatio: 0.28,
  restDistance: 0.001,
  restSpeed: 0.01,
};

const SURFACE_LAUNCH_IMPULSE = 3.5;
const SURFACE_LANDING_IMPULSE = 9;
const SURFACE_NUDGE_IMPULSE = 10;
const ARRIVAL_MAX_THRESHOLD = 0.05;
const ARRIVAL_FRACTION = 0.25;

// 3 次ベジェ曲線で真円・楕円を近似するときの制御点係数 4 * (sqrt(2) - 1) / 3．
const CIRCLE_KAPPA = 0.5522847498;
const METABALL_HANDLE_SCALE = 2.4;
const MERGE_EPSILON_PX = 0.25;
const MAX_DEFORM_TOGGLE = 0.36;
const MAX_DEFORM_TRACK = 0.55;
const MAX_SLOSH_RATIO = 0.35;
const MENISCUS_CONTROL_Y = 0.28;
const BEZIER_BULGE_SCALE = 4 / 3;

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} には有限の数値を指定してください（受け取った値: ${value}）`);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function clampUnit(value: number, label: string): number {
  assertFinite(value, label);
  return clamp(value, 0, 1);
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function softLimit(value: number, max: number): number {
  return max * Math.tanh(value / max);
}

function readPixelRatio(): number {
  const ratio =
    typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
      ? devicePixelRatio
      : 1;
  return clamp(ratio, 1, MAX_PIXEL_RATIO);
}

/** トグル・スライダー・1Dプログレスを水玉と表面張力で表現する． */
export class Bead {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #stopReducedMotionWatch: () => void;
  readonly #head: SpringValue;
  readonly #tail: SpringValue;
  readonly #surface: SpringValue;
  readonly #listeners = new Set<BeadListener>();
  readonly #completion = new Completion(
    () => this.#head.isAtRest() && this.#tail.isAtRest(),
    () => !this.#surface.isAtRest(),
  );
  #style: BeadStyle = DEFAULT_STYLE;
  #axis: BeadAxis = DEFAULT_AXIS;
  #appliedAxis: BeadAxis | undefined;
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #trackFill: string | CanvasGradient | CanvasPattern | undefined;
  #padding = DEFAULT_PADDING;
  #viscosity = DEFAULT_VISCOSITY;
  #response = DEFAULT_RESPONSE;
  #dampingRatio = DEFAULT_DAMPING_RATIO;
  #showKnob = false;
  #respectsReducedMotion = true;
  #pendingImpact = 0;
  #width = 0;
  #height = 0;
  #length = 0;
  #thickness = 0;
  #pixelRatio = 0;
  #isDisposed = false;

  constructor(container: HTMLElement, options: BeadOptions = {}) {
    const initialValue = clampUnit(options.value ?? 0, "value");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，水玉を描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#head = new SpringValue(initialValue, {
      response: DEFAULT_RESPONSE,
      dampingRatio: DEFAULT_DAMPING_RATIO,
      ...POSITION_REST,
    });
    this.#tail = new SpringValue(initialValue, {
      response: DEFAULT_RESPONSE * (1 + DEFAULT_VISCOSITY * TRAIL_RESPONSE_FACTOR),
      dampingRatio: Math.min(1, DEFAULT_DAMPING_RATIO + DEFAULT_VISCOSITY * TRAIL_DAMPING_BOOST),
      ...POSITION_REST,
    });
    this.#surface = new SpringValue(0, SURFACE_SPRING);
    this.configure(options);
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    canvas.style.borderRadius = "inherit";
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#handleReducedMotionChange());
    this.#fit();
  }

  /** 現在の状態値（0〜1）．動いている間は先行側の位置を返す． */
  get value(): number {
    return clamp(this.#head.current, 0, 1);
  }

  /**
   * 状態値を目標値へ滑らかに動かす．
   * @param value 目標値（0〜1）．範囲外は 0〜1 に丸められる．
   */
  to(value: number): void {
    if (this.#isDisposed) {
      return;
    }
    const clamped = clampUnit(value, "value");
    if (this.#isReduced()) {
      const needsJump =
        this.#head.current !== clamped ||
        this.#tail.current !== clamped ||
        this.#surface.current !== 0;
      if (needsJump) {
        this.#completion.begin();
        this.set(clamped);
      }
      return;
    }
    const delta = clamped - this.#head.target;
    if (delta === 0) {
      return;
    }
    this.#completion.begin();
    this.#head.target = clamped;
    this.#tail.target = clamped;
    this.#pendingImpact = delta;
    if (this.#style === "toggle") {
      this.#surface.velocity += Math.abs(delta) * SURFACE_LAUNCH_IMPULSE;
    }
    this.#wake();
  }

  /**
   * 動きを伴わずに状態値を即座に設定する．
   * @param value 設定値（0〜1）．範囲外は 0〜1 に丸められる．
   */
  set(value: number): void {
    if (this.#isDisposed) {
      return;
    }
    const clamped = clampUnit(value, "value");
    this.#head.target = clamped;
    this.#tail.target = clamped;
    const changed = this.#snapToTarget();
    this.#draw(0);
    if (changed) {
      this.#notify();
    }
  }

  /** 現在の目標値に応じて 0 と 1 を反転させる． */
  toggle(): void {
    if (this.#isDisposed) {
      return;
    }
    this.to(this.#head.target >= 0.5 ? 0 : 1);
  }

  /**
   * 値そのものは変えず，表面張力の振動（ぷるんとした弾み・液面の波打ち）を与える．
   * @param strength 揺らす強さ．既定は 1．
   */
  nudge(strength = 1): void {
    if (this.#isDisposed) {
      return;
    }
    assertFinite(strength, "strength");
    if (this.#isReduced() || strength === 0) {
      return;
    }
    this.#surface.velocity += strength * SURFACE_NUDGE_IMPULSE;
    this.#completion.begin(true);
    this.#wake();
  }

  /**
   * スタイル・色・粘り気・ばね設定などを更新する．省いた項目は今の値のまま残る．
   * @param options 更新する設定．
   */
  configure(options: BeadSettings): void {
    if (this.#isDisposed) {
      return;
    }
    if (options.style !== undefined) {
      this.#style = options.style;
    }
    if (options.axis !== undefined) {
      this.#axis = options.axis;
    }
    if (options.fill !== undefined) {
      this.#fill = options.fill;
    }
    if ("trackFill" in options) {
      this.#trackFill = options.trackFill;
    }
    if (options.padding !== undefined) {
      assertFinite(options.padding, "padding");
      this.#padding = Math.max(options.padding, 0);
    }
    if (options.viscosity !== undefined) {
      this.#viscosity = clampUnit(options.viscosity, "viscosity");
    }
    if (options.response !== undefined) {
      this.#response = positiveOr(options.response, DEFAULT_RESPONSE);
    }
    if (options.dampingRatio !== undefined) {
      this.#dampingRatio = positiveOr(options.dampingRatio, DEFAULT_DAMPING_RATIO);
    }
    if (options.showKnob !== undefined) {
      this.#showKnob = options.showKnob;
    }
    if (options.respectReducedMotion !== undefined) {
      this.#respectsReducedMotion = options.respectReducedMotion;
    }
    this.#syncSprings();
    const snapped = this.#isReduced() ? this.#snapToTarget() : false;
    if (this.#appliedAxis !== this.#axis) {
      this.#fit();
    } else {
      this.#draw(0);
    }
    if (snapped) {
      this.#notify();
    }
  }

  /** 動作中に現在値を受け取るリスナーを登録する．戻り値を呼ぶと登録を外す． */
  onUpdate(listener: BeadListener): () => void {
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

  /** 描画を消し，コンテナのスタイルと監視を元に戻す．以後の操作は無視される． */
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

  #handleReducedMotionChange(): void {
    if (this.#isDisposed || !this.#isReduced()) {
      return;
    }
    this.set(this.#head.target);
  }

  #syncSprings(): void {
    this.#head.setSpring({ response: this.#response, dampingRatio: this.#dampingRatio });
    const tailResponse = this.#response * (1 + this.#viscosity * TRAIL_RESPONSE_FACTOR);
    const tailDamping =
      this.#viscosity > 0
        ? Math.min(1, this.#dampingRatio + this.#viscosity * TRAIL_DAMPING_BOOST)
        : this.#dampingRatio;
    this.#tail.setSpring({ response: tailResponse, dampingRatio: tailDamping });
  }

  #snapToTarget(): boolean {
    const target = this.#head.target;
    const changed =
      this.#head.current !== target ||
      this.#tail.current !== target ||
      this.#surface.current !== 0;
    this.#pendingImpact = 0;
    this.#head.jumpTo(target);
    this.#tail.jumpTo(target);
    this.#surface.jumpTo(0);
    stopTask(this.#advance);
    return changed;
  }

  #fit(): void {
    if (this.#isDisposed) {
      return;
    }
    const width = this.#container.clientWidth;
    const height = this.#container.clientHeight;
    const ratio = readPixelRatio();
    if (
      width === this.#width &&
      height === this.#height &&
      ratio === this.#pixelRatio &&
      this.#axis === this.#appliedAxis
    ) {
      return;
    }
    this.#width = width;
    this.#height = height;
    this.#pixelRatio = ratio;
    this.#appliedAxis = this.#axis;
    const isVertical = this.#axis === "y";
    this.#length = isVertical ? height : width;
    this.#thickness = isVertical ? width : height;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    // 縦軸は X と Y を入れ替えた座標変換を適用し，単一の描画処理で描けるようにする．
    if (isVertical) {
      this.#context.setTransform(0, ratio, ratio, 0, 0, 0);
    } else {
      this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    this.#draw(0);
  }

  #wake(): void {
    if (!this.#isDisposed) {
      startTask(this.#advance, "update");
    }
  }

  #notify(): void {
    notifyListeners(this.#listeners, this.value);
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    if (this.#isDisposed) {
      return false;
    }
    if (this.#isReduced()) {
      this.#snapToTarget();
      startTask(this.#draw, "render");
      this.#notify();
      return false;
    }
    let isMoving = this.#head.step(deltaSeconds);
    isMoving = this.#tail.step(deltaSeconds) || isMoving;
    if (this.#pendingImpact !== 0) {
      const threshold = Math.min(ARRIVAL_MAX_THRESHOLD, Math.abs(this.#pendingImpact) * ARRIVAL_FRACTION);
      if (Math.abs(this.#head.current - this.#head.target) <= threshold) {
        const impulse =
          this.#style === "toggle"
            ? -Math.abs(this.#pendingImpact) * SURFACE_LANDING_IMPULSE
            : this.#pendingImpact * SURFACE_LANDING_IMPULSE;
        this.#surface.velocity += impulse;
        this.#pendingImpact = 0;
      }
    }
    isMoving = this.#surface.step(deltaSeconds) || isMoving;
    startTask(this.#draw, "render");
    this.#notify();
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed || this.#length <= 0 || this.#thickness <= 0) {
      return false;
    }
    const ratio = readPixelRatio();
    if (ratio !== this.#pixelRatio) {
      this.#fit();
      return false;
    }
    const context = this.#context;
    context.clearRect(
      -OVERSCAN,
      -OVERSCAN,
      this.#length + OVERSCAN * 2,
      this.#thickness + OVERSCAN * 2,
    );
    if (this.#trackFill !== undefined) {
      context.fillStyle = this.#trackFill;
      context.fillRect(0, 0, this.#length, this.#thickness);
    }
    const innerLength = this.#length - this.#padding * 2;
    const innerThickness = this.#thickness - this.#padding * 2;
    if (innerLength <= 0 || innerThickness <= 0) {
      return false;
    }
    if (this.#style === "toggle" || this.#showKnob) {
      this.#drawDroplet(innerLength, innerThickness, this.#style === "track");
    } else {
      this.#drawTrack(innerLength, innerThickness);
    }
    return false;
  };

  #drawDroplet(innerLength: number, innerThickness: number, hasBar: boolean): void {
    const left = this.#padding;
    const right = this.#length - this.#padding;
    const radius = Math.min(innerThickness, innerLength) / 2;
    const minCenter = left + radius;
    const maxCenter = right - radius;
    const travel = Math.max(maxCenter - minCenter, 0);
    const cy = this.#thickness / 2;
    const headVal = clamp(this.#head.current, 0, 1);
    const headX = minCenter + travel * headVal;

    if (this.#isReduced()) {
      if (hasBar) {
        this.#fillCapsuleCap(minCenter, headX, cy, radius, radius);
      } else {
        this.#fillOval(headX, cy, radius, radius);
      }
      return;
    }

    const tailVal = clamp(this.#tail.current, 0, 1);
    const tailX = minCenter + travel * tailVal;
    const distance = Math.abs(headX - tailX);
    const deform = softLimit(this.#surface.current, MAX_DEFORM_TOGGLE);

    if (distance <= MERGE_EPSILON_PX) {
      const rx = Math.min(innerLength / 2, radius * Math.exp(deform * 0.55));
      const ry = Math.min(this.#thickness / 2, radius * Math.exp(-deform * 0.55));
      // 端に着地して潰れる際は壁側の輪郭を保ち，壁から浮いたり外へはみ出したりしないようにする．
      const wallAnchor = (headVal - 0.5) * 2;
      const cx = clamp(headX + (radius - rx) * wallAnchor, left + rx, right - rx);
      if (hasBar && headX > minCenter + MERGE_EPSILON_PX) {
        this.#fillCapsuleCap(minCenter, Math.max(cx, minCenter), cy, radius, rx);
      } else {
        this.#fillOval(cx, cy, rx, ry);
      }
      return;
    }

    const stretch = Math.min(distance / Math.max(radius * 2, 1), 1);
    // 棒とつまみを連結する際は，つなぎ目の半径 radius を超えないようにしてメタボール角度の逆転を防ぐ．
    const maxCross = hasBar ? radius : this.#thickness / 2;
    const headIsRight = tailX <= headX;
    const x1 = clamp(headIsRight ? tailX : headX, minCenter, maxCenter);
    const x2 = clamp(headIsRight ? headX : tailX, minCenter, maxCenter);
    const rHead = Math.min(maxCross, radius * (1 - 0.06 * stretch) * Math.exp(-deform * 0.25));
    const rTail = Math.min(maxCross, radius * (1 - 0.22 * stretch) * Math.exp(-deform * 0.25));
    const r1 = hasBar && x1 > minCenter ? radius : headIsRight ? rTail : rHead;
    const r2 = headIsRight ? rHead : rTail;
    const pairDist = Math.abs(x2 - x1);

    if (pairDist <= Math.abs(r1 - r2)) {
      const winX = r1 >= r2 ? x1 : x2;
      const winR = Math.max(r1, r2);
      if (hasBar) {
        this.#fillCapsuleCap(minCenter, winX, cy, radius, winR);
      } else {
        this.#fillOval(winX, cy, winR, winR);
      }
      return;
    }

    const tearDistance = radius * (3 + this.#viscosity * 2.4);
    if (pairDist >= tearDistance) {
      if (hasBar && x1 > minCenter) {
        this.#fillCapsuleCap(minCenter, x1, cy, radius, r1);
      } else {
        this.#fillOval(x1, cy, r1, r1);
      }
      this.#fillOval(x2, cy, r2, r2);
      return;
    }

    this.#fillMetaballBridge(
      x1,
      r1,
      x2,
      r2,
      cy,
      pairDist,
      tearDistance,
      hasBar ? minCenter : 0,
      hasBar ? radius : 0,
    );
  }

  #fillMetaballBridge(
    x1: number,
    r1: number,
    x2: number,
    r2: number,
    cy: number,
    distance: number,
    tearDistance: number,
    barStart: number,
    barRadius = 0,
  ): void {
    const pinch = clamp((distance - (r1 + r2)) / Math.max(tearDistance - (r1 + r2), 1), 0, 1);
    const v = (0.35 + this.#viscosity * 0.35) * (1 - pinch);
    const overlap = distance < r1 + r2;
    const u1 = overlap
      ? Math.acos(clamp((r1 * r1 + distance * distance - r2 * r2) / (2 * r1 * distance), -1, 1))
      : 0;
    const u2 = overlap
      ? Math.acos(clamp((r2 * r2 + distance * distance - r1 * r1) / (2 * r2 * distance), -1, 1))
      : 0;
    const maxSpread = Math.acos(clamp((r1 - r2) / distance, -1, 1));
    const theta1 = u1 + (maxSpread - u1) * v;
    const theta2 = u2 + (Math.PI - u2 - maxSpread) * v;

    const cos1 = Math.cos(theta1);
    const sin1 = Math.sin(theta1);
    const cos2 = Math.cos(theta2);
    const sin2 = Math.sin(theta2);

    const p1x = x1 + r1 * cos1;
    const p1yTop = cy - r1 * sin1;
    const p1yBot = cy + r1 * sin1;
    const p2x = x2 - r2 * cos2;
    const p2yTop = cy - r2 * sin2;
    const p2yBot = cy + r2 * sin2;

    const chord = Math.hypot(p2x - p1x, p2yTop - p1yTop);
    const minNeck = Math.min(r1, r2) * 0.08 * (1 - pinch);
    const rawHandle =
      Math.min(v * METABALL_HANDLE_SCALE, chord / (r1 + r2)) *
      Math.min(1, (distance * 2) / (r1 + r2));
    const maxH1X = sin1 > 0.001 ? Math.max(((p2x - p1x) * 0.52) / sin1, 0) : chord;
    const maxH2X = sin2 > 0.001 ? Math.max(((p2x - p1x) * 0.52) / sin2, 0) : chord;
    const maxH1Y = cos1 > 0.001 ? Math.max((r1 * sin1 - minNeck) / cos1, 0) : Infinity;
    const maxH2Y = cos2 > 0.001 ? Math.max((r2 * sin2 - minNeck) / cos2, 0) : Infinity;
    const h1 = Math.min(r1 * rawHandle, maxH1X, maxH1Y);
    const h2 = Math.min(r2 * rawHandle, maxH2X, maxH2Y);

    const context = this.#context;
    context.beginPath();
    if (barRadius > 0 && x1 > barStart) {
      context.arc(barStart, cy, barRadius, Math.PI / 2, -Math.PI / 2, false);
      context.lineTo(x1, cy - r1);
      context.arc(x1, cy, r1, -Math.PI / 2, -theta1, false);
    } else {
      context.arc(x1, cy, r1, theta1, -theta1, false);
    }
    context.bezierCurveTo(
      p1x + h1 * sin1,
      p1yTop + h1 * cos1,
      p2x - h2 * sin2,
      p2yTop + h2 * cos2,
      p2x,
      p2yTop,
    );
    context.arc(x2, cy, r2, theta2 - Math.PI, Math.PI - theta2, false);
    context.bezierCurveTo(
      p2x - h2 * sin2,
      p2yBot - h2 * cos2,
      p1x + h1 * sin1,
      p1yBot - h1 * cos1,
      p1x,
      p1yBot,
    );
    if (barRadius > 0 && x1 > barStart) {
      context.arc(x1, cy, r1, theta1, Math.PI / 2, false);
      context.lineTo(barStart, cy + barRadius);
    }
    context.closePath();
    context.fillStyle = this.#fill;
    context.fill();
  }

  #drawTrack(innerLength: number, innerThickness: number): void {
    const left = this.#padding;
    const right = this.#length - this.#padding;
    const top = this.#padding;
    const bottom = this.#thickness - this.#padding;
    const halfH = innerThickness / 2;
    const headVal = clamp(this.#head.current, 0, 1);

    if (this.#isReduced()) {
      const fillWidth = innerLength * headVal;
      if (fillWidth > 0) {
        this.#context.fillStyle = this.#fill;
        this.#context.fillRect(left, top, fillWidth, innerThickness);
      }
      return;
    }

    const tailVal = clamp(this.#tail.current, 0, 1);
    const tipBase = left + innerLength * headVal;
    const lagPx = innerLength * (headVal - tailVal);
    const deform = softLimit(this.#surface.current, MAX_DEFORM_TRACK);
    const restBulge = Math.min(halfH * 0.35, tipBase - left, right - tipBase);
    const wallOffset = clamp(lagPx * 0.25, -halfH * 0.7, halfH * 0.7);
    const wallX = clamp(tipBase - wallOffset, left, right);
    const bulge = clamp(
      restBulge + lagPx * 0.35 + deform * halfH * 0.9,
      -Math.min(wallX - left, halfH * 0.85),
      Math.min(right - wallX, halfH * 0.95),
    );

    if (wallX <= left && bulge <= 0) {
      return;
    }
    if (wallX >= right && bulge >= 0) {
      this.#context.fillStyle = this.#fill;
      this.#context.fillRect(left, top, innerLength, innerThickness);
      return;
    }

    const slosh = softLimit(this.#surface.velocity * 0.015, MAX_SLOSH_RATIO) * halfH;
    const c1x = clamp(wallX + bulge * BEZIER_BULGE_SCALE + slosh, left, right);
    const c2x = clamp(wallX + bulge * BEZIER_BULGE_SCALE - slosh, left, right);
    const context = this.#context;
    context.beginPath();
    context.moveTo(left, top);
    context.lineTo(wallX, top);
    context.bezierCurveTo(
      c1x,
      top + innerThickness * MENISCUS_CONTROL_Y,
      c2x,
      bottom - innerThickness * MENISCUS_CONTROL_Y,
      wallX,
      bottom,
    );
    context.lineTo(left, bottom);
    context.closePath();
    context.fillStyle = this.#fill;
    context.fill();
  }

  #fillCapsuleCap(
    barStart: number,
    capX: number,
    cy: number,
    radius: number,
    tipRx: number,
  ): void {
    if (capX <= barStart && tipRx === radius) {
      this.#fillOval(barStart, cy, radius, radius);
      return;
    }
    const context = this.#context;
    context.beginPath();
    context.arc(barStart, cy, radius, Math.PI / 2, -Math.PI / 2, false);
    context.lineTo(capX, cy - radius);
    context.bezierCurveTo(
      capX + tipRx * CIRCLE_KAPPA,
      cy - radius,
      capX + tipRx,
      cy - radius * CIRCLE_KAPPA,
      capX + tipRx,
      cy,
    );
    context.bezierCurveTo(
      capX + tipRx,
      cy + radius * CIRCLE_KAPPA,
      capX + tipRx * CIRCLE_KAPPA,
      cy + radius,
      capX,
      cy + radius,
    );
    context.lineTo(barStart, cy + radius);
    context.closePath();
    context.fillStyle = this.#fill;
    context.fill();
  }

  #fillOval(cx: number, cy: number, rx: number, ry: number): void {
    if (rx <= 0 || ry <= 0) {
      return;
    }
    const kx = rx * CIRCLE_KAPPA;
    const ky = ry * CIRCLE_KAPPA;
    const context = this.#context;
    context.beginPath();
    context.moveTo(cx, cy - ry);
    context.bezierCurveTo(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy);
    context.bezierCurveTo(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry);
    context.bezierCurveTo(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy);
    context.bezierCurveTo(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry);
    context.closePath();
    context.fillStyle = this.#fill;
    context.fill();
  }
}

/**
 * container の背面に，1D の水玉・メニスカス液体（トグル／スライダー／プログレス）を作成する．
 * @param container 液体Canvasを配置する親要素．
 * @param options スタイル・軸・色・粘り気・ばね設定などのオプション．
 * @returns 状態値の操作と破棄を行う Bead インスタンス．
 */
export function createBead(container: HTMLElement, options: BeadOptions = {}): Bead {
  return new Bead(container, options);
}
