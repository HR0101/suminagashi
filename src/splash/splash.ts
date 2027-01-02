// ボタンリアクション・達成演出・ドラッグ吸引着水に向けた，粘性飛沫と着水フィードバックを描く．
// 格子計算を使わずに，ばね駆動の中心核・放射サテライト・解析的くびれブリッジ・涙滴で軽量に表現する．

import { placeBackdrop, toLocalPoint, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** 飛沫の見た目．"burst" は鋭く飛散し，"bloom" は大粒が開いてわずかに戻ってから溶け消える． */
export type SplashStyle = "burst" | "bloom";

/** 自動発火させる入力の種類．"drop" は Drag & Drop の吸引と着水に反応し，"manual" は API のみで制御する． */
export type SplashTrigger = "pointerdown" | "click" | "drop" | "manual";

export interface SplashOptions {
  /** 液体の塗り．文字列・グラデーション・パターンを指定できる．既定は "rgba(20, 24, 28, 0.85)"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 飛沫の見た目．既定は "burst"． */
  style?: SplashStyle | undefined;
  /** 自動で反応する入力．"drop" は Drag & Drop 吸引と着水．既定は "click"． */
  trigger?: SplashTrigger | undefined;
  /** 1回の飛沫で飛び散る小滴の数（3〜16）．既定は 8． */
  count?: number | undefined;
  /** 飛沫が広がる基準半径（px）．省略時はコンテナ短辺に応じた値を使う． */
  radius?: number | undefined;
  /** 粘り気（0〜1）．高いほど糸を引きやすく涙滴が長く伸びる．既定は 0.55． */
  viscosity?: number | undefined;
  /** コンテナ外へ描画をはみ出させる余白（px，0以上）．既定は 0． */
  bleed?: number | undefined;
  /** 飛び散りの速さ（秒）．既定は 0.42． */
  response?: number | undefined;
  /** 消える速さ（秒）．既定は 0.38． */
  fadeResponse?: number | undefined;
  /** OSの「視差効果を減らす」設定に従い，飛散・ブリッジ・涙滴を省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

export interface SplashBurstOptions {
  /** この飛沫だけの小滴数（3〜16）． */
  count?: number | undefined;
  /** この飛沫だけの基準半径（px）． */
  radius?: number | undefined;
  /** 飛散の基準角（ラジアン）． */
  angle?: number | undefined;
  /** 飛散の角度幅（ラジアン）．既定は 2π． */
  spread?: number | undefined;
  /** 飛散の強さ倍率．既定は 1． */
  strength?: number | undefined;
}

interface Satellite {
  readonly angle: number;
  readonly distance: SpringValue;
  readonly size: SpringValue;
}

interface SplashEvent {
  readonly x: number;
  readonly y: number;
  readonly style: SplashStyle;
  readonly viscosity: number;
  readonly reducedRadius: number;
  readonly coreRadius: SpringValue;
  readonly alpha: SpringValue;
  readonly satellites: Satellite[];
}

interface AttractState {
  active: boolean;
  readonly presence: SpringValue;
  readonly targetX: SpringValue;
  readonly targetY: SpringValue;
  readonly wobble: SpringValue;
}

const DEFAULT_FILL = "rgba(20, 24, 28, 0.85)";
const DEFAULT_STYLE: SplashStyle = "burst";
const DEFAULT_TRIGGER: SplashTrigger = "click";
const DEFAULT_COUNT = 8;
const MIN_COUNT = 3;
const MAX_COUNT = 16;
const DEFAULT_VISCOSITY = 0.55;
const DEFAULT_BLEED = 0;
const DEFAULT_RESPONSE = 0.42;
const DEFAULT_FADE_RESPONSE = 0.38;
const DEFAULT_RADIUS_RATIO = 0.55;
const MIN_AUTO_RADIUS = 24;
const MAX_PIXEL_RATIO = 2;
const MAX_EVENTS = 8;
const MIN_STRENGTH = 0.1;
const MAX_STRENGTH = 4;
const FULL_CIRCLE = Math.PI * 2;
const FULL_CIRCLE_EPSILON = 1e-6;

const KAPPA = 0.5522847498307936;
const BRIDGE_VISCOSITY_SCALE = 2.2;
const BRIDGE_GAP_EPSILON = 0.5;
const MIN_DRAW_RADIUS = 0.25;
const ALPHA_REMOVE_THRESHOLD = 0.002;
const PRESENCE_HIDE_THRESHOLD = 0.002;
const REDUCED_ATTRACT_ALPHA = 0.45;
const BURST_STRETCH_SCALE = 0.0022;
const BLOOM_STRETCH_SCALE = 0.0009;
const MAX_TEARDROP_STRETCH = 0.95;

const DISTANCE_REST = { restDistance: 0.25, restSpeed: 3 };
const SIZE_REST = { restDistance: 0.08, restSpeed: 1 };
const ALPHA_REST = { restDistance: 0.002, restSpeed: 0.01 };
const ATTRACT_POS_REST = { restDistance: 0.2, restSpeed: 2 };
const ATTRACT_WOBBLE_REST = { restDistance: 0.002, restSpeed: 0.02 };

const ATTRACT_TRAIL_OFFSETS = [
  { angleOffset: 0.52, distanceFactor: 1.75, sizeFactor: 0.28 },
  { angleOffset: -0.58, distanceFactor: 2.2, sizeFactor: 0.22 },
  { angleOffset: 0.16, distanceFactor: 2.65, sizeFactor: 0.17 },
] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function clampUnit(value: number, fallback: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 1) : fallback;
}

function clampCount(value: number, fallback: number): number {
  return Number.isFinite(value) ? clamp(Math.round(value), MIN_COUNT, MAX_COUNT) : fallback;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(value, 0) : fallback;
}

function readPixelRatio(): number {
  const ratio =
    typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
      ? devicePixelRatio
      : 1;
  return clamp(ratio, 1, MAX_PIXEL_RATIO);
}

function isValidStyle(value: unknown): value is SplashStyle {
  return value === "burst" || value === "bloom";
}

function isValidTrigger(value: unknown): value is SplashTrigger {
  return value === "pointerdown" || value === "click" || value === "drop" || value === "manual";
}

function readLocalCoords(container: HTMLElement, event: Event): [x: number, y: number] | undefined {
  const pointer = event as { clientX?: unknown; clientY?: unknown };
  if (typeof pointer.clientX !== "number" || typeof pointer.clientY !== "number") {
    return undefined;
  }
  const { x, y } = toLocalPoint(container, pointer.clientX, pointer.clientY);
  return [x, y];
}

/** 速度方向へ伸びる涙滴（stretch === 0 時は真円）を時計回りの 4 セグメントベジェ閉パスとして追加する． */
function traceTeardrop(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  angle: number,
  stretch: number,
): void {
  if (radius <= MIN_DRAW_RADIUS) {
    return;
  }
  const safeStretch = Math.max(stretch, 0);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const nx = -uy;
  const ny = ux;

  const frontLen = radius * (1 + safeStretch * 0.24);
  const backLen = radius * (1 + safeStretch * 1.15);
  const sideRadius = radius / Math.sqrt(1 + safeStretch * 0.45);
  const tailFactor = Math.max(1 - safeStretch * 0.45, 0.35);

  const p0x = x + ux * frontLen;
  const p0y = y + uy * frontLen;
  const p1x = x + nx * sideRadius;
  const p1y = y + ny * sideRadius;
  const p2x = x - ux * backLen;
  const p2y = y - uy * backLen;
  const p3x = x - nx * sideRadius;
  const p3y = y - ny * sideRadius;

  const frontHandle = frontLen * KAPPA;
  const backHandle = backLen * KAPPA;
  const sideFrontHandle = sideRadius * KAPPA;
  const sideBackHandle = sideRadius * KAPPA * tailFactor;

  context.moveTo(p0x, p0y);
  context.bezierCurveTo(
    p0x + nx * sideFrontHandle,
    p0y + ny * sideFrontHandle,
    p1x + ux * frontHandle,
    p1y + uy * frontHandle,
    p1x,
    p1y,
  );
  context.bezierCurveTo(
    p1x - ux * backHandle,
    p1y - uy * backHandle,
    p2x + nx * sideBackHandle,
    p2y + ny * sideBackHandle,
    p2x,
    p2y,
  );
  context.bezierCurveTo(
    p2x - nx * sideBackHandle,
    p2y - ny * sideBackHandle,
    p3x - ux * backHandle,
    p3y - uy * backHandle,
    p3x,
    p3y,
  );
  context.bezierCurveTo(
    p3x + ux * frontHandle,
    p3y + uy * frontHandle,
    p0x - nx * sideFrontHandle,
    p0y - ny * sideFrontHandle,
    p0x,
    p0y,
  );
  context.closePath();
}

/** 2 つの円を結ぶくびれた粘性ブリッジを時計回りサブパスとして追加する． */
function traceBridge(
  context: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  r0: number,
  x1: number,
  y1: number,
  r1: number,
  tearDistance: number,
): void {
  if (r0 <= MIN_DRAW_RADIUS || r1 <= MIN_DRAW_RADIUS) {
    return;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const distance = Math.hypot(dx, dy);
  const innerLimit = Math.abs(r0 - r1) + BRIDGE_GAP_EPSILON;
  if (distance <= innerLimit || distance >= tearDistance) {
    return;
  }

  const ux = dx / distance;
  const uy = dy / distance;
  const nx = -uy;
  const ny = ux;

  const span = Math.max(tearDistance - innerLimit, 1);
  const progress = clamp((distance - innerLimit) / span, 0, 1);
  const pinch = Math.pow(1 - progress, 0.78);

  const cosBase = 0.28 + 0.34 * progress;
  const rawAxial = (r0 + r1) * cosBase;
  const axialScale = rawAxial > distance * 0.8 ? (distance * 0.8) / rawAxial : 1;
  const cosAngle = cosBase * axialScale;
  const sinAngle = Math.sqrt(Math.max(1 - cosAngle * cosAngle, 0));

  const p0TopX = x0 + r0 * (ux * cosAngle - nx * sinAngle);
  const p0TopY = y0 + r0 * (uy * cosAngle - ny * sinAngle);
  const p0BotX = x0 + r0 * (ux * cosAngle + nx * sinAngle);
  const p0BotY = y0 + r0 * (uy * cosAngle + ny * sinAngle);

  const p1TopX = x1 + r1 * (-ux * cosAngle - nx * sinAngle);
  const p1TopY = y1 + r1 * (-uy * cosAngle - ny * sinAngle);
  const p1BotX = x1 + r1 * (-ux * cosAngle + nx * sinAngle);
  const p1BotY = y1 + r1 * (-uy * cosAngle + ny * sinAngle);

  const midDist = 0.5 * (r0 * cosAngle + (distance - r1 * cosAngle));
  const midX = x0 + ux * midDist;
  const midY = y0 + uy * midDist;
  const waistControl = Math.min(r0, r1) * 0.68 * pinch;

  context.moveTo(p0TopX, p0TopY);
  context.quadraticCurveTo(midX - nx * waistControl, midY - ny * waistControl, p1TopX, p1TopY);
  context.lineTo(p1BotX, p1BotY);
  context.quadraticCurveTo(midX + nx * waistControl, midY + ny * waistControl, p0BotX, p0BotY);
  context.closePath();
}

function createSatellites(
  count: number,
  radius: number,
  strength: number,
  baseAngle: number | undefined,
  spread: number,
  isBloom: boolean,
  viscosity: number,
  response: number,
  fadeResponse: number,
): Satellite[] {
  const isFullCircle = spread >= FULL_CIRCLE - FULL_CIRCLE_EPSILON;
  const originAngle = baseAngle ?? (isFullCircle ? Math.random() * FULL_CIRCLE : 0);
  const stepAngle = isFullCircle ? FULL_CIRCLE / count : count > 1 ? spread / (count - 1) : 0;
  const jitterWidth = stepAngle * (isFullCircle ? 0.32 : 0.2);
  const sizeScale = Math.min(Math.sqrt(strength), 1.6);

  const satellites: Satellite[] = [];
  for (let index = 0; index < count; index++) {
    const jitter = jitterWidth > 0 ? (Math.random() - 0.5) * jitterWidth : 0;
    const angle = isFullCircle
      ? originAngle + index * stepAngle + jitter
      : originAngle + (count > 1 ? (index / (count - 1) - 0.5) * spread : 0) + jitter;

    // 質量に反比例させて，遠い飛沫ほど小粒・高初速，近い飛沫ほど大粒で粘らせる．
    const weight = 0.55 + ((index % 3) / 2) * 0.52 + Math.random() * 0.25;
    const invMass = 1.5 - weight * 0.62;
    const targetDistance = radius * strength * (isBloom ? 0.52 + invMass * 0.45 : 0.55 + invMass * 0.55);
    const satResponse =
      response *
      (isBloom ? 0.95 + weight * 0.25 : 0.68 + weight * 0.24) *
      (1 + viscosity * (isBloom ? 0.15 : 0.2));

    const distance = new SpringValue(0, {
      response: satResponse,
      dampingRatio: isBloom ? 0.42 : 0.72,
      ...DISTANCE_REST,
    });
    distance.target = isBloom ? targetDistance * 0.78 : targetDistance;
    distance.velocity = targetDistance * (isBloom ? 3 : 2.2 + invMass * 1.4);

    const baseSize =
      clamp(radius * (isBloom ? 0.115 : 0.085), isBloom ? 3 : 2.2, isBloom ? 13 : 10) *
      weight *
      sizeScale;
    const size = new SpringValue(isBloom ? baseSize * 0.4 : baseSize, {
      response: isBloom ? response * 0.72 : fadeResponse * 0.95,
      dampingRatio: isBloom ? 0.58 : 1,
      ...SIZE_REST,
    });
    size.target = isBloom ? baseSize : 0;

    satellites.push({ angle, distance, size });
  }
  return satellites;
}

function stepSplashEvent(event: SplashEvent, deltaSeconds: number): { moving: boolean; alive: boolean } {
  const coreMoving = event.coreRadius.step(deltaSeconds);
  const alphaMoving = event.alpha.step(deltaSeconds);
  let satellitesMoving = false;
  for (const satellite of event.satellites) {
    satellitesMoving = satellite.distance.step(deltaSeconds) || satellitesMoving;
    satellitesMoving = satellite.size.step(deltaSeconds) || satellitesMoving;
  }
  const moving = coreMoving || alphaMoving || satellitesMoving;
  const finished = (!alphaMoving && event.alpha.current <= ALPHA_REMOVE_THRESHOLD) || !moving;
  return { moving, alive: !finished };
}

function drawAttractTrail(
  context: CanvasRenderingContext2D,
  anchorX: number,
  anchorY: number,
  headX: number,
  headY: number,
  headRadius: number,
  baseScale: number,
  presence: number,
  wobbleOffset: number,
): void {
  const towardAnchor = Math.atan2(anchorY - headY, anchorX - headX);
  for (const spec of ATTRACT_TRAIL_OFFSETS) {
    const dropletAngle = towardAnchor + Math.PI + spec.angleOffset * (1 + wobbleOffset * 0.5);
    const orbitDist = headRadius * (spec.distanceFactor + Math.abs(wobbleOffset) * 0.4);
    const dropletX = headX + Math.cos(dropletAngle) * orbitDist;
    const dropletY = headY + Math.sin(dropletAngle) * orbitDist;
    const dropletRadius = Math.max(baseScale * spec.sizeFactor * presence, 1);
    const pullAngle = Math.atan2(anchorY - dropletY, anchorX - dropletX);
    traceTeardrop(
      context,
      dropletX,
      dropletY,
      dropletRadius,
      pullAngle,
      0.25 * presence + Math.abs(wobbleOffset) * 0.4,
    );
  }
}

function drawAttract(
  context: CanvasRenderingContext2D,
  attract: AttractState,
  fill: string | CanvasGradient | CanvasPattern,
  width: number,
  height: number,
  baseRadius: number,
  viscosity: number,
  isReduced: boolean,
): void {
  const presence = clamp(attract.presence.current, 0, 1);
  if (presence <= PRESENCE_HIDE_THRESHOLD) {
    return;
  }
  context.save();
  context.fillStyle = fill;

  const headX = attract.targetX.current;
  const headY = attract.targetY.current;

  if (isReduced) {
    context.globalAlpha = presence * REDUCED_ATTRACT_ALPHA;
    context.beginPath();
    traceTeardrop(context, headX, headY, clamp(baseRadius * 0.45, 10, 22), 0, 0);
    context.fill();
    context.restore();
    return;
  }

  context.globalAlpha = presence;
  const anchorX = width / 2;
  const anchorY = height / 2;
  const dx = headX - anchorX;
  const dy = headY - anchorY;
  const dist = Math.hypot(dx, dy);

  const shortEdge = Math.min(width, height);
  const baseScale = shortEdge > 0 ? clamp(shortEdge * 0.16, 10, 26) : 14;
  const wobbleOffset = clamp(attract.wobble.current, -0.35, 0.35);
  const anchorRadius = Math.max(baseScale * (0.75 + 0.35 * presence + wobbleOffset * 0.25), 2);
  const headRadius = Math.max(baseScale * (0.55 + 0.25 * presence - wobbleOffset * 0.15), 2);

  const speed = Math.hypot(attract.targetX.velocity, attract.targetY.velocity);
  const headAngle =
    speed > 1 ? Math.atan2(attract.targetY.velocity, attract.targetX.velocity) : Math.atan2(dy, dx);
  const headStretch = Math.min(speed * 0.0008 * (0.5 + viscosity), 0.7);

  context.beginPath();
  traceTeardrop(context, anchorX, anchorY, anchorRadius, 0, 0);
  traceTeardrop(context, headX, headY, headRadius, headAngle, headStretch);

  const maxReach = Math.max(
    Math.hypot(width, height) * (0.85 + viscosity * 0.8),
    (anchorRadius + headRadius) * 4,
  );
  traceBridge(context, anchorX, anchorY, anchorRadius, headX, headY, headRadius, maxReach);

  if (dist > headRadius + 4) {
    drawAttractTrail(
      context,
      anchorX,
      anchorY,
      headX,
      headY,
      headRadius,
      baseScale,
      presence,
      wobbleOffset,
    );
  }

  context.fill();
  context.restore();
}

function drawSplashEvent(
  context: CanvasRenderingContext2D,
  event: SplashEvent,
  fill: string | CanvasGradient | CanvasPattern,
  isReduced: boolean,
): void {
  const alpha = clamp(event.alpha.current, 0, 1);
  if (alpha <= 0) {
    return;
  }
  context.save();
  context.globalAlpha = alpha;
  context.fillStyle = fill;

  if (isReduced) {
    context.beginPath();
    traceTeardrop(context, event.x, event.y, event.reducedRadius, 0, 0);
    context.fill();
    context.restore();
    return;
  }

  const coreR = Math.max(event.coreRadius.current, 0);
  context.beginPath();
  if (coreR > MIN_DRAW_RADIUS) {
    traceTeardrop(context, event.x, event.y, coreR, 0, 0);
  }

  const stretchScale = event.style === "bloom" ? BLOOM_STRETCH_SCALE : BURST_STRETCH_SCALE;
  for (const satellite of event.satellites) {
    const satR = Math.max(satellite.size.current, 0);
    if (satR <= MIN_DRAW_RADIUS) {
      continue;
    }
    const dist = Math.max(satellite.distance.current, 0);
    const sx = event.x + Math.cos(satellite.angle) * dist;
    const sy = event.y + Math.sin(satellite.angle) * dist;
    const velocity = satellite.distance.velocity;
    const motionAngle = velocity >= 0 ? satellite.angle : satellite.angle + Math.PI;
    const stretch = Math.min(
      Math.abs(velocity) * stretchScale * (0.45 + event.viscosity * 0.75),
      MAX_TEARDROP_STRETCH,
    );

    traceTeardrop(context, sx, sy, satR, motionAngle, stretch);
    if (coreR > MIN_DRAW_RADIUS) {
      const tearDistance = (coreR + satR) * (1 + event.viscosity * BRIDGE_VISCOSITY_SCALE);
      traceBridge(context, event.x, event.y, coreR, sx, sy, satR, tearDistance);
    }
  }

  context.fill();
  context.restore();
}

/** 要素の背面および周囲余白に，粘性飛沫・花開き・ドロップ吸引着水を描くフィードバック． */
export class Splash {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #stopReducedMotionWatch: () => void;
  readonly #completion = new Completion(() => !this.#hasVisibleState());
  readonly #events: SplashEvent[] = [];
  readonly #attract: AttractState;

  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #style: SplashStyle = DEFAULT_STYLE;
  #trigger: SplashTrigger = DEFAULT_TRIGGER;
  #boundTrigger: SplashTrigger = "manual";
  #count = DEFAULT_COUNT;
  #radius: number | undefined;
  #viscosity = DEFAULT_VISCOSITY;
  #bleed = DEFAULT_BLEED;
  #appliedBleed = -1;
  #response = DEFAULT_RESPONSE;
  #fadeResponse = DEFAULT_FADE_RESPONSE;
  #respectsReducedMotion = true;
  #dragDepth = 0;
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  #isDisposed = false;

  constructor(container: HTMLElement, options: SplashOptions = {}) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，飛沫を描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#attract = {
      active: false,
      presence: new SpringValue(0, { response: 0.28, dampingRatio: 0.78, ...ALPHA_REST }),
      targetX: new SpringValue(0, { response: 0.24, dampingRatio: 0.76, ...ATTRACT_POS_REST }),
      targetY: new SpringValue(0, { response: 0.24, dampingRatio: 0.76, ...ATTRACT_POS_REST }),
      wobble: new SpringValue(0, { response: 0.36, dampingRatio: 0.45, ...ATTRACT_WOBBLE_REST }),
    };
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#onMotionChange());
    this.configure(options);
    this.#applyBleedLayout();
    this.#fit();
  }

  /** 現在表示中の飛沫イベント数． */
  get activeCount(): number {
    return this.#events.length;
  }

  /** 現在吸引モードが有効かどうか． */
  get isAttracting(): boolean {
    return this.#attract.active;
  }

  /**
   * 指定座標（コンテナ内 px）から飛沫を弾けさせる．省略時や非有限値時は中央から発生する．
   * @param x 発生位置の X 座標（px）．
   * @param y 発生位置の Y 座標（px）．
   * @param options この飛沫だけの小滴数・半径・方向・強さ設定．
   */
  burst(
    x = this.#width / 2,
    y = this.#height / 2,
    options: SplashBurstOptions = {},
  ): void {
    if (this.#isDisposed) {
      return;
    }
    const safeX = Number.isFinite(x) ? x : this.#width / 2;
    const safeY = Number.isFinite(y) ? y : this.#height / 2;
    const count = options.count !== undefined ? clampCount(options.count, this.#count) : this.#count;
    const radius = positiveOr(options.radius, this.#resolveBaseRadius());
    const strength = clamp(positiveOr(options.strength, 1), MIN_STRENGTH, MAX_STRENGTH);
    const spread =
      options.spread !== undefined && Number.isFinite(options.spread)
        ? clamp(options.spread, 0, FULL_CIRCLE)
        : FULL_CIRCLE;
    const baseAngle =
      options.angle !== undefined && Number.isFinite(options.angle) ? options.angle : undefined;

    this.#completion.begin();
    if (this.#events.length >= MAX_EVENTS) {
      this.#events.shift();
    }

    const isReduced = this.#isReduced();
    const style = this.#style;
    const viscosity = this.#viscosity;
    const reducedRadius = clamp(
      radius * 0.5,
      10,
      Math.max(Math.min(this.#width, this.#height) * 0.45, 10),
    );
    const alpha = new SpringValue(1, {
      response: style === "bloom" ? this.#fadeResponse * 1.25 : this.#fadeResponse,
      dampingRatio: 1,
      ...ALPHA_REST,
    });
    alpha.target = 0;

    if (isReduced) {
      const coreRadius = new SpringValue(reducedRadius, {
        response: this.#response,
        dampingRatio: 1,
        ...SIZE_REST,
      });
      this.#events.push({
        x: safeX,
        y: safeY,
        style,
        viscosity,
        reducedRadius,
        coreRadius,
        alpha,
        satellites: [],
      });
      this.#wake();
      return;
    }

    const isBloom = style === "bloom";
    const baseCore =
      clamp(radius * (isBloom ? 0.26 : 0.22), isBloom ? 6 : 5, isBloom ? 28 : 24) *
      Math.min(Math.sqrt(strength), 2);
    const coreRadius = new SpringValue(0, {
      response: this.#response * (isBloom ? 0.85 : 0.65),
      dampingRatio: isBloom ? 0.54 : 0.6,
      ...SIZE_REST,
    });
    coreRadius.target = baseCore * (isBloom ? 0.48 : 0.28);
    coreRadius.velocity = baseCore * (isBloom ? 10 : 13);

    const satellites = createSatellites(
      count,
      radius,
      strength,
      baseAngle,
      spread,
      isBloom,
      viscosity,
      this.#response,
      this.#fadeResponse,
    );

    this.#events.push({
      x: safeX,
      y: safeY,
      style,
      viscosity,
      reducedRadius,
      coreRadius,
      alpha,
      satellites,
    });
    this.#wake();
  }

  /**
   * コンテナ中央のアンカーから指定座標へ向けて液体を引き寄せる．非有限座標は無視する．
   * @param x 引き寄せ先の X 座標（px）．
   * @param y 引き寄せ先の Y 座標（px）．
   */
  attract(x: number, y: number): void {
    if (this.#isDisposed || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    const attract = this.#attract;
    this.#completion.hold();
    if (this.#isReduced()) {
      attract.active = true;
      attract.presence.jumpTo(1);
      attract.targetX.jumpTo(x);
      attract.targetY.jumpTo(y);
      attract.wobble.jumpTo(0);
      this.#draw(0);
      return;
    }

    if (!attract.active) {
      if (attract.presence.current <= PRESENCE_HIDE_THRESHOLD) {
        attract.targetX.jumpTo(this.#width / 2);
        attract.targetY.jumpTo(this.#height / 2);
      }
      attract.wobble.velocity += 2.4;
    } else {
      const moveDist = Math.hypot(x - attract.targetX.target, y - attract.targetY.target);
      if (moveDist > 1) {
        attract.wobble.velocity = clamp(attract.wobble.velocity + moveDist * 0.04, -4, 4);
      }
    }

    attract.active = true;
    attract.presence.target = 1;
    attract.targetX.target = x;
    attract.targetY.target = y;
    this.#wake();
  }

  /** 吸引状態を解除し，弾性的に中央へ吸い戻す． */
  release(): void {
    if (this.#isDisposed) {
      return;
    }
    const attract = this.#attract;
    if (!attract.active && attract.presence.current <= PRESENCE_HIDE_THRESHOLD) {
      return;
    }
    attract.active = false;
    this.#completion.release();
    const centerX = this.#width / 2;
    const centerY = this.#height / 2;

    if (this.#isReduced()) {
      attract.presence.jumpTo(0);
      attract.targetX.jumpTo(centerX);
      attract.targetY.jumpTo(centerY);
      attract.wobble.jumpTo(0);
      this.#draw(0);
      return;
    }

    attract.presence.target = 0;
    attract.targetX.target = centerX;
    attract.targetY.target = centerY;
    attract.wobble.velocity -= 2.2;
    this.#wake();
  }

  /**
   * 吸引を閉じつつ，指定座標（省略時や非有限値時は中央／現在地点）で着水飛沫を弾かせる．
   * @param x 着水位置の X 座標（px）．
   * @param y 着水位置の Y 座標（px）．
   * @param options 着水飛沫の設定．
   */
  absorb(x?: number, y?: number, options: SplashBurstOptions = {}): void {
    if (this.#isDisposed) {
      return;
    }
    const attract = this.#attract;
    const landingX =
      x === undefined
        ? attract.active && Number.isFinite(attract.targetX.target)
          ? attract.targetX.target
          : this.#width / 2
        : Number.isFinite(x)
          ? x
          : this.#width / 2;
    const landingY =
      y === undefined
        ? attract.active && Number.isFinite(attract.targetY.target)
          ? attract.targetY.target
          : this.#height / 2
        : Number.isFinite(y)
          ? y
          : this.#height / 2;

    attract.active = false;
    this.#completion.release();
    if (this.#isReduced()) {
      attract.presence.jumpTo(0);
      attract.targetX.jumpTo(this.#width / 2);
      attract.targetY.jumpTo(this.#height / 2);
      attract.wobble.jumpTo(0);
    } else {
      attract.presence.target = 0;
      attract.targetX.target = landingX;
      attract.targetY.target = landingY;
      attract.wobble.velocity -= 2.6;
    }
    this.burst(landingX, landingY, options);
  }

  /** すべての飛沫と吸引状態を即座に消去する． */
  clear(): void {
    if (this.#isDisposed) {
      return;
    }
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#events.length = 0;
    const attract = this.#attract;
    attract.active = false;
    attract.presence.jumpTo(0);
    attract.targetX.jumpTo(this.#width / 2);
    attract.targetY.jumpTo(this.#height / 2);
    attract.wobble.jumpTo(0);
    this.#completion.cancel();
    this.#clearCanvas();
  }

  /**
   * 見た目や発火条件などを変更する．省いた項目は今の値のまま残る．
   * @param options 更新するオプション．
   */
  configure(options: SplashOptions): void {
    if (this.#isDisposed) {
      return;
    }
    let needsLayout = false;
    let needsRedraw = false;
    let reducedFlagChanged = false;

    if (options.fill !== undefined) {
      this.#fill = options.fill;
      needsRedraw = true;
    }
    if (isValidStyle(options.style)) {
      this.#style = options.style;
    }
    if (isValidTrigger(options.trigger)) {
      this.#trigger = options.trigger;
    }
    if (options.count !== undefined) {
      this.#count = clampCount(options.count, this.#count);
    }
    if ("radius" in options) {
      this.#radius =
        options.radius !== undefined && Number.isFinite(options.radius) && options.radius > 0
          ? options.radius
          : undefined;
      needsRedraw = true;
    }
    if (options.viscosity !== undefined) {
      this.#viscosity = clampUnit(options.viscosity, this.#viscosity);
      needsRedraw = true;
    }
    if (options.bleed !== undefined) {
      const nextBleed = nonNegativeOr(options.bleed, this.#bleed);
      if (nextBleed !== this.#bleed) {
        this.#bleed = nextBleed;
        needsLayout = true;
      }
    }
    if (options.response !== undefined) {
      this.#response = positiveOr(options.response, this.#response);
    }
    if (options.fadeResponse !== undefined) {
      this.#fadeResponse = positiveOr(options.fadeResponse, this.#fadeResponse);
    }
    if (options.respectReducedMotion !== undefined && options.respectReducedMotion !== this.#respectsReducedMotion) {
      this.#respectsReducedMotion = options.respectReducedMotion;
      reducedFlagChanged = true;
    }

    this.#syncListeners();
    if (needsLayout) {
      this.#applyBleedLayout();
      this.#fit();
    }
    if (reducedFlagChanged) {
      this.#onMotionChange();
    } else if (!needsLayout && needsRedraw && this.#hasVisibleState()) {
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

  /** 飛沫と吸引を消し，イベント購読とコンテナのスタイルを元に戻す． */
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
    this.#events.length = 0;
    this.#attract.active = false;
    this.#attract.presence.jumpTo(0);
    this.#attract.wobble.jumpTo(0);
    this.#backdrop.remove();
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  #hasVisibleState(): boolean {
    return this.#events.length > 0 || this.#attract.presence.current > PRESENCE_HIDE_THRESHOLD;
  }

  #resolveBaseRadius(): number {
    if (this.#radius !== undefined) {
      return this.#radius;
    }
    const shortEdge = Math.min(this.#width, this.#height);
    return Math.max(shortEdge * DEFAULT_RADIUS_RATIO, MIN_AUTO_RADIUS);
  }

  #applyBleedLayout(): void {
    const { style } = this.#canvas;
    if (this.#bleed === 0) {
      style.borderRadius = "inherit";
      style.inset = "0";
      style.width = "100%";
      style.height = "100%";
      return;
    }
    style.borderRadius = "";
    style.inset = `-${this.#bleed}px`;
    const size = `calc(100% + ${this.#bleed * 2}px)`;
    style.width = size;
    style.height = size;
  }

  #clearCanvas(): void {
    const offset = this.#bleed === 0 ? 0 : -this.#bleed;
    this.#context.clearRect(
      offset,
      offset,
      this.#width + this.#bleed * 2,
      this.#height + this.#bleed * 2,
    );
  }

  #fit(): void {
    if (this.#isDisposed) {
      return;
    }
    const width = Math.max(Number.isFinite(this.#container.clientWidth) ? this.#container.clientWidth : 0, 0);
    const height = Math.max(Number.isFinite(this.#container.clientHeight) ? this.#container.clientHeight : 0, 0);
    const ratio = readPixelRatio();
    const bleed = this.#bleed;
    if (
      width === this.#width &&
      height === this.#height &&
      ratio === this.#pixelRatio &&
      bleed === this.#appliedBleed
    ) {
      return;
    }
    this.#width = width;
    this.#height = height;
    this.#pixelRatio = ratio;
    this.#appliedBleed = bleed;
    this.#canvas.width = Math.round((width + bleed * 2) * ratio);
    this.#canvas.height = Math.round((height + bleed * 2) * ratio);
    this.#context.setTransform(ratio, 0, 0, ratio, bleed * ratio, bleed * ratio);
    if (this.#hasVisibleState()) {
      this.#draw(0);
    }
  }

  #burstAtEvent(event: Event): void {
    const coords = readLocalCoords(this.#container, event);
    if (coords) {
      this.burst(coords[0], coords[1]);
    } else {
      this.burst();
    }
  }

  readonly #onPointerDown = (event: Event): void => {
    if (!this.#isDisposed) {
      this.#burstAtEvent(event);
    }
  };

  readonly #onClick = (event: Event): void => {
    if (this.#isDisposed) {
      return;
    }
    if ((event as MouseEvent).detail === 0) {
      this.burst(this.#width / 2, this.#height / 2);
      return;
    }
    this.#burstAtEvent(event);
  };

  readonly #onDragEnter = (event: Event): void => {
    if (this.#isDisposed) {
      return;
    }
    this.#dragDepth++;
    const coords = readLocalCoords(this.#container, event);
    if (coords) {
      this.attract(coords[0], coords[1]);
    } else {
      this.attract(this.#width / 2, this.#height / 2);
    }
  };

  readonly #onDragOver = (event: Event): void => {
    if (this.#isDisposed) {
      return;
    }
    if (this.#dragDepth === 0) {
      this.#dragDepth = 1;
    }
    const coords = readLocalCoords(this.#container, event);
    if (coords) {
      this.attract(coords[0], coords[1]);
    }
  };

  readonly #onDragLeave = (): void => {
    if (this.#isDisposed) {
      return;
    }
    this.#dragDepth = Math.max(this.#dragDepth - 1, 0);
    if (this.#dragDepth === 0) {
      this.release();
    }
  };

  readonly #onDrop = (event: Event): void => {
    if (this.#isDisposed) {
      return;
    }
    this.#dragDepth = 0;
    const coords = readLocalCoords(this.#container, event);
    if (coords) {
      this.absorb(coords[0], coords[1]);
    } else {
      this.absorb();
    }
  };

  #syncListeners(): void {
    if (this.#boundTrigger === this.#trigger) {
      return;
    }
    if (this.#boundTrigger === "drop" && this.#attract.active) {
      this.release();
    }
    this.#unbindListeners();
    this.#boundTrigger = this.#trigger;
    if (this.#trigger === "pointerdown") {
      this.#container.addEventListener("pointerdown", this.#onPointerDown);
    } else if (this.#trigger === "click") {
      this.#container.addEventListener("click", this.#onClick);
    } else if (this.#trigger === "drop") {
      this.#container.addEventListener("dragenter", this.#onDragEnter);
      this.#container.addEventListener("dragover", this.#onDragOver);
      this.#container.addEventListener("dragleave", this.#onDragLeave);
      this.#container.addEventListener("drop", this.#onDrop);
    }
  }

  #unbindListeners(): void {
    this.#container.removeEventListener("pointerdown", this.#onPointerDown);
    this.#container.removeEventListener("click", this.#onClick);
    this.#container.removeEventListener("dragenter", this.#onDragEnter);
    this.#container.removeEventListener("dragover", this.#onDragOver);
    this.#container.removeEventListener("dragleave", this.#onDragLeave);
    this.#container.removeEventListener("drop", this.#onDrop);
    this.#dragDepth = 0;
    this.#boundTrigger = "manual";
  }

  #onMotionChange(): void {
    if (this.#isDisposed) {
      return;
    }
    const attract = this.#attract;
    if (this.#isReduced()) {
      attract.wobble.jumpTo(0);
      if (attract.active) {
        attract.presence.jumpTo(1);
        attract.targetX.jumpTo(attract.targetX.target);
        attract.targetY.jumpTo(attract.targetY.target);
      } else {
        attract.presence.jumpTo(0);
        attract.targetX.jumpTo(this.#width / 2);
        attract.targetY.jumpTo(this.#height / 2);
      }
      if (this.#events.length === 0) {
        stopTask(this.#advance);
        stopTask(this.#draw);
        this.#draw(0);
        return;
      }
    }
    if (this.#events.length > 0 || !this.#isAttractAtRest() || attract.active) {
      this.#wake();
    }
  }

  #isAttractAtRest(): boolean {
    const attract = this.#attract;
    return (
      attract.presence.isAtRest() &&
      attract.targetX.isAtRest() &&
      attract.targetY.isAtRest() &&
      attract.wobble.isAtRest()
    );
  }

  #wake(): void {
    if (this.#isDisposed) {
      return;
    }
    if (
      this.#events.length > 0 ||
      !this.#isAttractAtRest() ||
      this.#attract.presence.current > PRESENCE_HIDE_THRESHOLD
    ) {
      startTask(this.#advance, "update");
    }
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    if (this.#isDisposed) {
      return false;
    }
    let isMoving = false;
    for (let index = this.#events.length - 1; index >= 0; index--) {
      const stepResult = stepSplashEvent(this.#events[index]!, deltaSeconds);
      if (!stepResult.alive) {
        this.#events.splice(index, 1);
      } else {
        isMoving = isMoving || stepResult.moving;
      }
    }
    const attract = this.#attract;
    isMoving = attract.presence.step(deltaSeconds) || isMoving;
    isMoving = attract.targetX.step(deltaSeconds) || isMoving;
    isMoving = attract.targetY.step(deltaSeconds) || isMoving;
    isMoving = attract.wobble.step(deltaSeconds) || isMoving;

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
    this.#clearCanvas();
    const isReduced = this.#isReduced();
    drawAttract(
      this.#context,
      this.#attract,
      this.#fill,
      this.#width,
      this.#height,
      this.#resolveBaseRadius(),
      this.#viscosity,
      isReduced,
    );
    for (const event of this.#events) {
      drawSplashEvent(this.#context, event, this.#fill, isReduced);
    }
    return false;
  };
}

/**
 * container の背面（または bleed 余白を含む周辺）に，粘性飛沫・吸引着水フィードバックを作成する．
 * @param container 飛沫Canvasを配置する親要素．
 * @param options 見た目・発火条件・小滴数・余白・色などの設定．
 * @returns 飛沫制御と破棄を行う Splash インスタンス．
 */
export function createSplash(container: HTMLElement, options: SplashOptions = {}): Splash {
  return new Splash(container, options);
}
