// ツールチップ・ポップオーバー・ドロップダウン・トースト・モーダル・バッジ向けの，
// 吹き出し首と湧き出し分離（callout / bud）を単一閉パスで描く液体オーバーレイ．

import { measureFrame, placeBackdrop, toLocalRect, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { notifyListeners, startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** 吹き出しの振る舞い．"callout" は首を残し，"bud" は展開途中でくびれを千切る． */
export type PlumeStyle = "callout" | "bud";

/** コンテナやパネルに対する標準アンカー位置． */
export type PlumeOrigin = "top" | "bottom" | "left" | "right" | "center";

/** パネルの矩形領域（コンテナ左上基準 px）． */
export interface PlumeRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number | undefined;
}

/** アンカー座標または矩形領域（コンテナ左上基準 px）． */
export interface PlumePoint {
  x: number;
  y: number;
  width?: number | undefined;
  height?: number | undefined;
  radius?: number | undefined;
}

/** 湧き出し起点となるアンカー．要素・座標・定位置を指定できる． */
export type PlumeAnchor = HTMLElement | PlumePoint | PlumeOrigin;

/** 展開先となるパネル対象．要素または矩形を指定できる． */
export type PlumeTarget = HTMLElement | PlumeRect;

/** 展開割合の変化を受け取るリスナー． */
export type PlumeListener = (progress: number) => void;

/** close() の動作オプション． */
export interface PlumeCloseOptions {
  /** 動きを伴わずに即座に閉じるかどうか． */
  immediate?: boolean | undefined;
}

/** open() の動作オプション． */
export interface PlumeOpenOptions {
  /** 展開するパネル要素または矩形．省略時は現在の panel を使う． */
  panel?: PlumeTarget | undefined;
  /** 湧き出し起点となるアンカー．省略時は現在の anchor を使う． */
  anchor?: PlumeAnchor | undefined;
  /** 動きを伴わずに即座に開くかどうか． */
  immediate?: boolean | undefined;
}

/** Plume の見た目と物理設定． */
export interface PlumeSettings {
  /** 液体の塗り．文字列・グラデーション・パターンを指定できる．既定は "#14181c"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 吹き出しの振る舞い．既定は "callout"． */
  style?: PlumeStyle | undefined;
  /** パネル周囲に加える余白（px）．既定は 0． */
  padding?: number | undefined;
  /** パネルの角丸（px）．省略時は panel の border-radius または 12 を使う． */
  radius?: number | undefined;
  /** 吹き出し首／くびれの基準幅（px）．既定は 24． */
  neckWidth?: number | undefined;
  /** "callout" 時の先端丸み半径（px）．既定は 4． */
  tipRadius?: number | undefined;
  /** 表面張力・メニスカスフィレットの広がり（0〜1）．既定は 0.55． */
  tension?: number | undefined;
  /** 輪郭の有機的なゆらぎの強さ（0〜1）．既定は 0.35． */
  wobble?: number | undefined;
  /** ばねの速さ（秒）．既定は 0.38． */
  response?: number | undefined;
  /** 減衰比．1 で弾まなくなる．既定は 0.78． */
  dampingRatio?: number | undefined;
  /** 輪郭パス構築後のカスタム描画フック．指定時は既定の fill の代わりに呼ばれる． */
  renderPath?: ((context: CanvasRenderingContext2D, trace: () => void) => void) | undefined;
  /** OSの「視差効果を減らす」設定に従い，ゆらぎと首の伸縮を省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

/** createPlume() / new Plume() の初期化オプション． */
export interface PlumeOptions extends PlumeSettings {
  /** パネルとなる要素または矩形．省略時は container 全体がパネルとなる． */
  panel?: PlumeTarget | undefined;
  /** 湧き出し起点となるアンカー．既定は "center"． */
  anchor?: PlumeAnchor | undefined;
  /** 初期状態で開いているかどうか．既定は false． */
  open?: boolean | undefined;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_STYLE: PlumeStyle = "callout";
const DEFAULT_PADDING = 0;
const DEFAULT_RADIUS = 12;
const DEFAULT_NECK_WIDTH = 24;
const DEFAULT_TIP_RADIUS = 4;
const DEFAULT_TENSION = 0.55;
const DEFAULT_WOBBLE = 0.35;
const DEFAULT_RESPONSE = 0.38;
const DEFAULT_DAMPING_RATIO = 0.78;
const MAX_PIXEL_RATIO = 2;
const PERCENT = 100;
const SAMPLE_COUNT = 28;
const HARMONICS = [2, 3, 4] as const;
const HARMONIC_PHASES = [0.35, 1.65, 2.85] as const;
const PINCH_OFF_PROGRESS = 0.58;
const CLOSE_RETRACT_THRESHOLD = 0.72;
const HIDE_EPSILON = 0.005;
const WOBBLE_EPSILON = 0.001;
const MIN_NECK_GAP = 1;
const MAX_BASE_PERIMETER_RATIO = 0.22;
const WOBBLE_AMPLITUDE_SCALE = 0.14;
const WOBBLE_IMPULSE_BASE = 2.6;
const MAX_PULSE_STRENGTH = 3;
const STRETCH_START = 0.18;
const STRETCH_END = 0.95;
const OVERSHOOT_SCALE = 0.5;
const KAPPA_FACTOR = 4 / 3;
const PROGRESS_REST = { restDistance: 0.0005, restSpeed: 0.005 };
const GEOMETRY_REST = { restDistance: 0.05, restSpeed: 1 };
const NECK_REST = { restDistance: 0.002, restSpeed: 0.02 };
const WOBBLE_REST = { restDistance: 0.001, restSpeed: 0.01 };

// 矩形・アンカーばね配列のインデックス．
const GEOM_COUNT = 7;
const G_PX = 0;
const G_PY = 1;
const G_HW = 2;
const G_HH = 3;
const G_RAD = 4;
const G_AX = 5;
const G_AY = 6;

const EDGE_NX = [0, 1, 0, -1] as const;
const EDGE_NY = [-1, 0, 1, 0] as const;
const CORNER_SX = [1, 1, -1, -1] as const;
const CORNER_SY = [-1, 1, 1, -1] as const;

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function clampUnit(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function readPixelRatio(): number {
  const ratio =
    typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
      ? devicePixelRatio
      : 1;
  return clamp(ratio, 1, MAX_PIXEL_RATIO);
}

function isElement(value: unknown): value is HTMLElement {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { getBoundingClientRect?: unknown }).getBoundingClientRect === "function"
  );
}

function isDetachedElement(value: unknown): boolean {
  return isElement(value) && value.isConnected === false;
}

function readCornerRadius(element: HTMLElement, width: number, height: number): number | undefined {
  if (typeof getComputedStyle !== "function") {
    return undefined;
  }
  const raw = getComputedStyle(element)?.borderTopLeftRadius;
  if (typeof raw !== "string" || raw.length === 0) {
    return undefined;
  }
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return undefined;
  }
  return raw.includes("%") ? (parsed / PERCENT) * Math.min(width, height) : parsed;
}

function computeStarts(sx: number, sy: number, r: number): Float64Array {
  const top = sx * 2;
  const side = sy * 2;
  const arc = Math.PI * 0.5 * r;
  return Float64Array.from([
    0,
    top,
    top + arc,
    top + arc + side,
    top + arc * 2 + side,
    top * 2 + arc * 2 + side,
    top * 2 + arc * 3 + side,
    top * 2 + arc * 3 + side * 2,
    top * 2 + arc * 4 + side * 2,
  ]);
}

function evalRect(
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  r: number,
  sx: number,
  sy: number,
  starts: Float64Array,
  rawS: number,
  out: Float64Array,
): void {
  const total = starts[8]!;
  if (total <= 0) {
    out[0] = cx;
    out[1] = cy;
    out[2] = 0;
    out[3] = -1;
    out[4] = 1;
    out[5] = 0;
    return;
  }
  const s = ((rawS % total) + total) % total;
  for (let i = 0; i < 8; i++) {
    const start = starts[i]!;
    const end = starts[i + 1]!;
    const len = end - start;
    if (len <= 0) {
      continue;
    }
    if (s <= end || i === 7) {
      const side = i >> 1;
      const offset = clamp(s - start, 0, len);
      if ((i & 1) === 0) {
        const nx = EDGE_NX[side]!;
        const ny = EDGE_NY[side]!;
        const tx = -ny;
        const ty = nx;
        const shift = offset - len * 0.5;
        out[0] = cx + nx * hw + tx * shift;
        out[1] = cy + ny * hh + ty * shift;
        out[2] = nx;
        out[3] = ny;
        out[4] = tx;
        out[5] = ty;
        return;
      }
      const theta = (side - 1) * (Math.PI * 0.5) + (offset / len) * (Math.PI * 0.5);
      const nx = Math.cos(theta);
      const ny = Math.sin(theta);
      out[0] = cx + CORNER_SX[side]! * sx + r * nx;
      out[1] = cy + CORNER_SY[side]! * sy + r * ny;
      out[2] = nx;
      out[3] = ny;
      out[4] = -ny;
      out[5] = nx;
      return;
    }
  }
}

function findClosest(
  cx: number,
  cy: number,
  sx: number,
  sy: number,
  r: number,
  starts: Float64Array,
  ax: number,
  ay: number,
): [number, number] {
  const dx = ax - cx;
  const dy = ay - cy;
  const qx = Math.abs(dx) - sx;
  const qy = Math.abs(dy) - sy;
  const halfPi = Math.PI * 0.5;

  if (qx > 0 && qy > 0) {
    const dist = Math.hypot(qx, qy) - r;
    if (dx >= 0 && dy < 0) {
      return [starts[1]! + clamp(Math.atan2(dy + sy, dx - sx) + halfPi, 0, halfPi) * r, dist];
    }
    if (dx >= 0 && dy >= 0) {
      return [starts[3]! + clamp(Math.atan2(dy - sy, dx - sx), 0, halfPi) * r, dist];
    }
    if (dx < 0 && dy >= 0) {
      return [starts[5]! + clamp(Math.atan2(dy - sy, dx + sx) - halfPi, 0, halfPi) * r, dist];
    }
    const raw = Math.atan2(dy + sy, dx + sx);
    return [starts[7]! + clamp((raw < 0 ? raw + Math.PI * 2 : raw) - Math.PI, 0, halfPi) * r, dist];
  }

  const dist = Math.max(qx, qy) - r;
  if (qx > qy) {
    const clampedY = clamp(dy, -sy, sy);
    return [dx >= 0 ? starts[2]! + (clampedY + sy) : starts[6]! + (sy - clampedY), dist];
  }
  const clampedX = clamp(dx, -sx, sx);
  return [dy < 0 ? starts[0]! + (clampedX + sx) : starts[4]! + (sx - clampedX), dist];
}

function emitArcBezier(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  theta0: number,
  theta1: number,
): void {
  const sweep = theta1 - theta0;
  if (Math.abs(sweep) <= 1e-6 || r <= 0) {
    return;
  }
  const k = KAPPA_FACTOR * Math.tan(sweep / 4) * r;
  const c0 = Math.cos(theta0);
  const s0 = Math.sin(theta0);
  const c1 = Math.cos(theta1);
  const s1 = Math.sin(theta1);
  const x2 = cx + r * c1;
  const y2 = cy + r * s1;
  context.bezierCurveTo(
    cx + r * c0 - s0 * k,
    cy + r * s0 + c0 * k,
    x2 + s1 * k,
    y2 - c1 * k,
    x2,
    y2,
  );
}

function traceAnalyticalRange(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  r: number,
  sx: number,
  sy: number,
  starts: Float64Array,
  sFrom: number,
  sTo: number,
  moveToStart: boolean,
  scratch: Float64Array,
): void {
  const total = starts[8]!;
  if (total <= 0 || sTo <= sFrom) {
    return;
  }
  if (moveToStart) {
    evalRect(cx, cy, hw, hh, r, sx, sy, starts, sFrom, scratch);
    context.moveTo(scratch[0]!, scratch[1]!);
  }
  for (let cycle = 0; cycle < 2; cycle++) {
    const offset = cycle * total;
    for (let i = 0; i < 8; i++) {
      const segStart = starts[i]! + offset;
      const segEnd = starts[i + 1]! + offset;
      const segLen = segEnd - segStart;
      if (segLen <= 0) {
        continue;
      }
      const a = Math.max(segStart, sFrom);
      const b = Math.min(segEnd, sTo);
      if (b <= a + 1e-6) {
        continue;
      }
      const side = i >> 1;
      if ((i & 1) === 0) {
        const nx = EDGE_NX[side]!;
        const ny = EDGE_NY[side]!;
        const shift = b - segStart - segLen * 0.5;
        context.lineTo(cx + nx * hw - ny * shift, cy + ny * hh + nx * shift);
      } else {
        const baseTheta = (side - 1) * (Math.PI * 0.5);
        emitArcBezier(
          context,
          cx + CORNER_SX[side]! * sx,
          cy + CORNER_SY[side]! * sy,
          r,
          baseTheta + ((a - segStart) / segLen) * (Math.PI * 0.5),
          baseTheta + ((b - segStart) / segLen) * (Math.PI * 0.5),
        );
      }
    }
  }
}

function traceNeck(
  context: CanvasRenderingContext2D,
  style: PlumeStyle,
  tension: number,
  sx0: number,
  sy0: number,
  stx: number,
  sty: number,
  ex0: number,
  ey0: number,
  etx: number,
  ety: number,
  p0x: number,
  p0y: number,
  tipX: number,
  tipY: number,
  dx: number,
  dy: number,
  baseHalf: number,
  tipRadius: number,
  gap: number,
  neckAmount: number,
): void {
  const ux = dy;
  const uy = -dx;
  const isHourglass = style === "bud" && gap > 2;
  const capRadius = isHourglass
    ? Math.min(Math.max(tipRadius, baseHalf * 0.48 * neckAmount), gap * 0.35)
    : tipRadius;
  const hasCap = capRadius > 0.1;
  const capCx = hasCap ? tipX - dx * capRadius : tipX;
  const capCy = hasCap ? tipY - dy * capRadius : tipY;
  const q1x = hasCap ? capCx + ux * capRadius : tipX;
  const q1y = hasCap ? capCy + uy * capRadius : tipY;
  const q2x = hasCap ? capCx - ux * capRadius : tipX;
  const q2y = hasCap ? capCy - uy * capRadius : tipY;

  const emitTip = (): void => {
    if (!hasCap) {
      return;
    }
    const k = KAPPA_FACTOR * (Math.SQRT2 - 1) * capRadius;
    context.bezierCurveTo(q1x + dx * k, q1y + dy * k, tipX + ux * k, tipY + uy * k, tipX, tipY);
    context.bezierCurveTo(tipX - ux * k, tipY - uy * k, q2x + dx * k, q2y + dy * k, q2x, q2y);
  };

  if (isHourglass) {
    const waistDist = gap * 0.48;
    const waistHalf = clamp(baseHalf * (0.18 + 0.32 * (1 - tension)) * neckAmount, 0.4, baseHalf);
    const wx = p0x + dx * waistDist;
    const wy = p0y + dy * waistDist;
    const w1x = wx + ux * waistHalf;
    const w1y = wy + uy * waistHalf;
    const w2x = wx - ux * waistHalf;
    const w2y = wy - uy * waistHalf;
    const panelHandle = Math.min(baseHalf * (0.45 + tension * 0.4), waistDist * 0.65);
    const waistHandle = waistDist * 0.42;
    const tipSpan = Math.max(gap - waistDist - capRadius, 0) * 0.45;

    context.bezierCurveTo(
      sx0 + stx * panelHandle,
      sy0 + sty * panelHandle,
      w1x - dx * waistHandle,
      w1y - dy * waistHandle,
      w1x,
      w1y,
    );
    context.bezierCurveTo(
      w1x + dx * tipSpan,
      w1y + dy * tipSpan,
      q1x - dx * tipSpan,
      q1y - dy * tipSpan,
      q1x,
      q1y,
    );
    emitTip();
    context.bezierCurveTo(
      q2x - dx * tipSpan,
      q2y - dy * tipSpan,
      w2x + dx * tipSpan,
      w2y + dy * tipSpan,
      w2x,
      w2y,
    );
    context.bezierCurveTo(
      w2x - dx * waistHandle,
      w2y - dy * waistHandle,
      ex0 - etx * panelHandle,
      ey0 - ety * panelHandle,
      ex0,
      ey0,
    );
    return;
  }

  const fillet = 0.25 + tension * 0.45;
  const alongIn = Math.max((q1x - sx0) * dx + (q1y - sy0) * dy, 0);
  const alongOut = Math.max((q2x - ex0) * dx + (q2y - ey0) * dy, 0);
  const tanLimit = Math.min(baseHalf * (0.45 + tension * 0.45), gap * 0.6 + baseHalf * 0.5);

  context.bezierCurveTo(
    sx0 + stx * tanLimit,
    sy0 + sty * tanLimit,
    q1x - dx * (alongIn * fillet),
    q1y - dy * (alongIn * fillet),
    q1x,
    q1y,
  );
  emitTip();
  context.bezierCurveTo(
    q2x - dx * (alongOut * fillet),
    q2y - dy * (alongOut * fillet),
    ex0 - etx * tanLimit,
    ey0 - ety * tanLimit,
    ex0,
    ey0,
  );
}

function traceWobbledRange(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  r: number,
  sx: number,
  sy: number,
  starts: Float64Array,
  harmonics: readonly SpringValue[],
  sFrom: number,
  sTo: number,
  wobbleScale: number,
  hasNeck: boolean,
  scratch: Float64Array,
): void {
  const span = sTo - sFrom;
  const total = starts[8]!;
  if (span <= 0) {
    return;
  }
  const shortHalf = Math.min(hw, hh);
  const maxOffset = shortHalf * 0.35;
  const xs = new Float64Array(SAMPLE_COUNT + 1);
  const ys = new Float64Array(SAMPLE_COUNT + 1);
  let startTx = 0;
  let startTy = 0;
  let endTx = 0;
  let endTy = 0;

  for (let i = 0; i <= SAMPLE_COUNT; i++) {
    const u = i / SAMPLE_COUNT;
    const s = sFrom + span * u;
    evalRect(cx, cy, hw, hh, r, sx, sy, starts, s, scratch);
    const angle = (s / Math.max(total, 1)) * Math.PI * 2;
    let distortion = 0;
    for (let k = 0; k < HARMONICS.length; k++) {
      distortion += harmonics[k]!.current * Math.cos(HARMONICS[k]! * angle + HARMONIC_PHASES[k]!);
    }
    const win = hasNeck ? Math.sin(Math.PI * u) ** 2 : 1;
    const offset = clamp(shortHalf * wobbleScale * distortion * win, -maxOffset, maxOffset);
    xs[i] = scratch[0]! + scratch[2]! * offset;
    ys[i] = scratch[1]! + scratch[3]! * offset;
    if (i === 0) {
      startTx = scratch[4]!;
      startTy = scratch[5]!;
    } else if (i === SAMPLE_COUNT) {
      endTx = scratch[4]!;
      endTy = scratch[5]!;
    }
  }

  if (!hasNeck) {
    context.moveTo(xs[0]!, ys[0]!);
  }
  const step = span / SAMPLE_COUNT;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const x1 = xs[i]!;
    const y1 = ys[i]!;
    const x2 = xs[i + 1]!;
    const y2 = ys[i + 1]!;
    const prevIdx = hasNeck ? i - 1 : (i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT;
    const nextIdx = hasNeck ? i + 2 : (i + 2) % SAMPLE_COUNT;
    const t1x = hasNeck && i === 0 ? (startTx * step) / 3 : (x2 - xs[prevIdx]!) / 6;
    const t1y = hasNeck && i === 0 ? (startTy * step) / 3 : (y2 - ys[prevIdx]!) / 6;
    const t2x = hasNeck && i + 1 === SAMPLE_COUNT ? (endTx * step) / 3 : (xs[nextIdx]! - x1) / 6;
    const t2y = hasNeck && i + 1 === SAMPLE_COUNT ? (endTy * step) / 3 : (ys[nextIdx]! - y1) / 6;
    context.bezierCurveTo(x1 + t1x, y1 + t1y, x2 - t2x, y2 - t2y, x2, y2);
  }
}

/**
 * ツールチップ・ポップオーバー・ドロップダウン・トースト・モーダル等に向けた，
 * 吹き出し首と湧き出し分離（callout / bud）を単一閉パスで描く液体オーバーレイ．
 */
export class Plume {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #visibility: IntersectionObserver | undefined;
  readonly #stopReducedWatch: () => void;
  readonly #progress: SpringValue;
  readonly #geom: readonly SpringValue[];
  readonly #neck: SpringValue;
  readonly #harmonics: readonly SpringValue[];
  readonly #listeners = new Set<PlumeListener>();
  readonly #completion = new Completion(
    () => this.#hasArrived(),
    () => this.#isWobbling(),
  );

  #panelSource: PlumeTarget | undefined;
  #anchorSource: PlumeAnchor = "center";
  #observedPanel: HTMLElement | null = null;
  #observedAnchor: HTMLElement | null = null;

  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #style: PlumeStyle = DEFAULT_STYLE;
  #padding = DEFAULT_PADDING;
  #radius: number | undefined;
  #neckWidth = DEFAULT_NECK_WIDTH;
  #tipRadius = DEFAULT_TIP_RADIUS;
  #tension = DEFAULT_TENSION;
  #wobble = DEFAULT_WOBBLE;
  #response = DEFAULT_RESPONSE;
  #dampingRatio = DEFAULT_DAMPING_RATIO;
  #renderPath: ((context: CanvasRenderingContext2D, trace: () => void) => void) | undefined;
  #respectReduced = true;

  #isOpen = false;
  #pinched = false;
  #isVisible = true;
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  #isDisposed = false;

  constructor(container: HTMLElement, options: PlumeOptions = {}) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，液体オーバーレイを描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#panelSource = options.panel;
    this.#anchorSource = options.anchor ?? "center";

    const geomSpring = { response: DEFAULT_RESPONSE, dampingRatio: DEFAULT_DAMPING_RATIO, ...GEOMETRY_REST };
    this.#progress = new SpringValue(0, {
      response: DEFAULT_RESPONSE,
      dampingRatio: DEFAULT_DAMPING_RATIO,
      ...PROGRESS_REST,
    });
    this.#geom = Array.from({ length: GEOM_COUNT }, (_, i) =>
      new SpringValue(i === G_RAD ? DEFAULT_RADIUS : 0, geomSpring),
    );
    this.#neck = new SpringValue(1, {
      response: DEFAULT_RESPONSE * 0.72,
      dampingRatio: 0.72,
      ...NECK_REST,
    });
    this.#harmonics = HARMONICS.map(
      (_, i) =>
        new SpringValue(0, {
          response: DEFAULT_RESPONSE * (0.65 + i * 0.14),
          dampingRatio: 0.42 + i * 0.04,
          ...WOBBLE_REST,
        }),
    );

    this.configure(options);
    this.#backdrop = placeBackdrop(container, canvas, () => this.#handleResize());
    canvas.style.borderRadius = "inherit";
    this.#syncObservers();
    if (typeof IntersectionObserver === "function") {
      this.#visibility = new IntersectionObserver((entries) => {
        this.#isVisible = entries.at(-1)?.isIntersecting ?? true;
        if (this.#isVisible && this.#progress.current > HIDE_EPSILON) {
          this.#draw(0);
        }
      });
      this.#visibility.observe(container);
    }
    this.#stopReducedWatch = onReducedMotionChange(() => {
      if (!this.#isDisposed && this.#isReduced()) {
        this.#snapReduced();
      }
    });
    this.#fitCanvas();
    this.#applyMeasured(true);
    if (options.open) {
      this.open({ immediate: true });
    }
  }

  /** 現在開いている（開く目標に向かっている）かどうか． */
  get isOpen(): boolean {
    return this.#isOpen;
  }

  /** 現在の展開割合（0〜1）． */
  get progress(): number {
    return clamp(this.#progress.current, 0, 1);
  }

  /** オーバーレイを開く．panel / anchor / immediate を同時に更新できる． */
  open(options: PlumeOpenOptions = {}): void {
    if (this.#isDisposed) {
      return;
    }
    if (options.panel !== undefined) {
      this.#panelSource = options.panel;
    }
    if (options.anchor !== undefined) {
      this.#anchorSource = options.anchor;
    }
    if (options.panel !== undefined || options.anchor !== undefined) {
      this.#syncObservers();
    }

    const wasVisible = this.#isOpen || this.#progress.current > HIDE_EPSILON;
    this.#isOpen = true;
    const isImmediate = Boolean(options.immediate);
    if (isImmediate || this.#isReduced()) {
      if (!isImmediate) {
        this.#applyMeasured(false);
        this.#progress.target = 1;
        this.#completion.beginIfMoving();
      }
      this.#snapTo(1, this.#style === "bud" ? 0 : 1);
      this.#pinched = this.#style === "bud";
      return;
    }

    this.#applyMeasured(!wasVisible);
    if (!wasVisible) {
      this.#neck.jumpTo(1);
      this.#pinched = false;
    } else if (this.#style === "callout") {
      this.#neck.target = 1;
    } else {
      this.#neck.target = this.#progress.current >= PINCH_OFF_PROGRESS ? 0 : 1;
    }
    this.#progress.target = 1;
    this.#completion.beginIfMoving();
    if (!wasVisible) {
      this.#injectWobble(0.65);
    }
    // すでに開いて静止しているときに起こすと，通知の中から呼ばれたときに止まらなくなる．
    if (!this.#isAtRest()) {
      this.#wake();
    }
  }

  /** オーバーレイを閉じる． */
  close(options: PlumeCloseOptions = {}): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isOpen = false;
    this.#pinched = false;
    const isImmediate = Boolean(options.immediate);
    if (isImmediate || this.#isReduced()) {
      if (!isImmediate && this.#progress.current > HIDE_EPSILON) {
        this.#completion.begin();
      }
      this.#snapTo(0, 1);
      return;
    }
    if (this.#progress.current <= HIDE_EPSILON && this.#isAtRest()) {
      return;
    }
    this.#progress.target = 0;
    if (this.#style === "bud" && this.#progress.current < CLOSE_RETRACT_THRESHOLD) {
      this.#neck.target = 1;
    }
    this.#completion.beginIfMoving();
    this.#wake();
  }

  /** 開閉状態を切り替える． */
  toggle(): void {
    if (!this.#isDisposed) {
      if (this.#isOpen) {
        this.close();
      } else {
        this.open();
      }
    }
  }

  /** 動きを伴わずに即座に開閉状態を設定する． */
  set(isOpen: boolean): void {
    if (!this.#isDisposed) {
      if (isOpen) {
        this.open({ immediate: true });
      } else {
        this.close({ immediate: true });
      }
    }
  }

  /** 湧き出しの起点となるアンカーを変更する． */
  setAnchor(anchor: PlumeAnchor): void {
    if (this.#isDisposed) {
      return;
    }
    this.#anchorSource = anchor;
    this.#syncTargetUpdate();
  }

  /** 展開先となるパネル対象を変更する．undefined を渡すと container 全体を対象にする． */
  setPanel(panel: PlumeTarget | undefined): void {
    if (this.#isDisposed) {
      return;
    }
    this.#panelSource = panel;
    this.#syncTargetUpdate();
  }

  /** 表面張力による有機的なゆらぎを与える．reduced-motion 時や閉じた状態では無動作． */
  pulse(strength = 1): void {
    if (
      this.#isDisposed ||
      !Number.isFinite(strength) ||
      strength === 0 ||
      this.#isReduced() ||
      (!this.#isOpen && this.#progress.current <= HIDE_EPSILON)
    ) {
      return;
    }
    this.#injectWobble(clamp(strength, -MAX_PULSE_STRENGTH, MAX_PULSE_STRENGTH));
    this.#completion.begin(true);
    this.#wake();
  }

  /** コンテナ・パネル・アンカーの位置や大きさを測り直して描き直す． */
  refresh(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#fitCanvas();
    this.#applyMeasured(true);
    this.#draw(0);
  }

  /** 塗り・スタイル・ばねなどの設定を変更する．省いた項目は今の値のまま残る． */
  configure(settings: PlumeSettings): void {
    if (this.#isDisposed) {
      return;
    }
    if (settings.fill !== undefined) {
      this.#fill = settings.fill;
    }
    if (settings.style !== undefined) {
      this.#style = settings.style;
    }
    if (settings.padding !== undefined) {
      this.#padding = nonNegativeOr(settings.padding, this.#padding);
    }
    if ("radius" in settings) {
      if (settings.radius === undefined) {
        this.#radius = undefined;
      } else if (Number.isFinite(settings.radius) && settings.radius >= 0) {
        this.#radius = settings.radius;
      }
    }
    if (settings.neckWidth !== undefined) {
      this.#neckWidth = nonNegativeOr(settings.neckWidth, this.#neckWidth);
    }
    if (settings.tipRadius !== undefined) {
      this.#tipRadius = nonNegativeOr(settings.tipRadius, this.#tipRadius);
    }
    if (settings.tension !== undefined) {
      this.#tension = clampUnit(settings.tension, this.#tension);
    }
    if (settings.wobble !== undefined) {
      this.#wobble = clampUnit(settings.wobble, this.#wobble);
    }
    if (settings.response !== undefined) {
      this.#response = positiveOr(settings.response, this.#response);
    }
    if (settings.dampingRatio !== undefined) {
      this.#dampingRatio = positiveOr(settings.dampingRatio, this.#dampingRatio);
    }
    if ("renderPath" in settings) {
      this.#renderPath = settings.renderPath;
    }
    if (settings.respectReducedMotion !== undefined) {
      this.#respectReduced = settings.respectReducedMotion;
    }

    const geomSpring = { response: this.#response, dampingRatio: this.#dampingRatio };
    this.#progress.setSpring(geomSpring);
    for (const s of this.#geom) {
      s.setSpring(geomSpring);
    }
    this.#neck.setSpring({ response: this.#response * 0.72, dampingRatio: 0.72 });
    this.#harmonics.forEach((h, i) => {
      h.setSpring({ response: this.#response * (0.65 + i * 0.14), dampingRatio: 0.42 + i * 0.04 });
    });

    if (this.#isReduced()) {
      this.#snapReduced();
      return;
    }
    if (this.#isOpen) {
      if (this.#style === "callout") {
        this.#neck.target = 1;
      } else if (this.#progress.current >= PINCH_OFF_PROGRESS) {
        this.#neck.target = 0;
      }
    }
    const isClosed = this.#progress.current <= HIDE_EPSILON;
    this.#applyMeasured(isClosed);
    if (!isClosed) {
      if (!this.#isAtRest()) {
        this.#wake();
      }
      this.#draw(0);
    }
  }

  /** 動作中に現在の progress を受け取るリスナーを登録する． */
  onUpdate(listener: PlumeListener): () => void {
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

  /** 液体を消し，コンテナのスタイル・監視・リスナーをすべて解放する． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#stopReducedWatch();
    this.#visibility?.disconnect();
    this.#backdrop.remove();
    this.#listeners.clear();
    this.#observedPanel = null;
    this.#observedAnchor = null;
  }

  /**
   * 大きさの通知を受け取る．パネルやアンカーの監視を始めた直後にも必ず1回届くため，
   * 移っている途中なら，その動きを止めずに向かう先だけを直す．
   */
  #handleResize(): void {
    if (this.#isDisposed) {
      return;
    }
    const isShifting =
      this.#progress.current > HIDE_EPSILON && this.#geom.some((value) => !value.isAtRest());
    if (!isShifting || this.#isReduced()) {
      this.refresh();
      return;
    }
    this.#fitCanvas();
    this.#applyMeasured(false);
    this.#draw(0);
    this.#wake();
  }

  #isReduced(): boolean {
    return this.#respectReduced && prefersReducedMotion();
  }

  #isAtRest(): boolean {
    return this.#hasArrived() && !this.#isWobbling();
  }

  #isWobbling(): boolean {
    return this.#harmonics.some((h) => !h.isAtRest());
  }

  #hasArrived(): boolean {
    return (
      this.#progress.isAtRest() &&
      this.#neck.isAtRest() &&
      this.#geom.every((s) => s.isAtRest())
    );
  }

  #snapTo(progress: number, neck: number): void {
    const prev = this.progress;
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#applyMeasured(true);
    this.#progress.jumpTo(progress);
    this.#neck.jumpTo(neck);
    for (const h of this.#harmonics) {
      h.jumpTo(0);
    }
    this.#draw(0);
    if (this.progress !== prev) {
      this.#notify();
    }
  }

  #snapReduced(): void {
    const prev = this.progress;
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#applyMeasured(true);
    this.#progress.jumpTo(this.#isOpen ? 1 : 0);
    this.#neck.jumpTo(this.#isOpen && this.#style === "bud" ? 0 : 1);
    for (const h of this.#harmonics) {
      h.jumpTo(0);
    }
    if (this.#progress.current > HIDE_EPSILON || prev > HIDE_EPSILON) {
      this.#draw(0);
    }
    if (this.progress !== prev) {
      this.#notify();
    }
  }

  #syncTargetUpdate(): void {
    this.#syncObservers();
    const isHidden = this.#progress.current <= HIDE_EPSILON;
    this.#applyMeasured(isHidden);
    if (isHidden) {
      return;
    }
    this.#completion.beginIfMoving();
    if (this.#isReduced()) {
      this.#snapReduced();
    } else {
      this.#wake();
    }
  }

  #syncObservers(): void {
    const nextPanel = isElement(this.#panelSource) ? this.#panelSource : null;
    const nextAnchor = isElement(this.#anchorSource) ? this.#anchorSource : null;
    const unobserveIfUnused = (el: HTMLElement | null): void => {
      if (el && el !== this.#container && el !== nextPanel && el !== nextAnchor) {
        this.#backdrop.observer.unobserve(el);
      }
    };
    const observeIfNew = (el: HTMLElement | null): void => {
      if (el && el !== this.#container && el !== this.#observedPanel && el !== this.#observedAnchor) {
        this.#backdrop.observer.observe(el);
      }
    };
    unobserveIfUnused(this.#observedPanel);
    unobserveIfUnused(this.#observedAnchor);
    observeIfNew(nextPanel);
    observeIfNew(nextAnchor);
    this.#observedPanel = nextPanel;
    this.#observedAnchor = nextAnchor;
  }

  #applyMeasured(jump: boolean): void {
    // 閉じると同時にパネルが文書から外される場合は，最後に測った形のまま引っ込める．
    if (isDetachedElement(this.#panelSource) || isDetachedElement(this.#anchorSource)) {
      return;
    }
    const cw = nonNegativeOr(this.#container.clientWidth, 0);
    const ch = nonNegativeOr(this.#container.clientHeight, 0);
    const frame = measureFrame(this.#container);

    let px: number;
    let py: number;
    let hw: number;
    let hh: number;
    let rad: number;
    const target = this.#panelSource;
    if (target === undefined || isElement(target)) {
      const el = target ?? this.#container;
      const r = target && toLocalRect(frame, target.getBoundingClientRect());
      const w = r ? nonNegativeOr(r.width, nonNegativeOr(el.clientWidth, 0)) : cw;
      const h = r ? nonNegativeOr(r.height, nonNegativeOr(el.clientHeight, 0)) : ch;
      const base = this.#radius ?? readCornerRadius(el, w, h) ?? DEFAULT_RADIUS;
      px = (r ? finiteOr(r.x, 0) : 0) + w / 2;
      py = (r ? finiteOr(r.y, 0) : 0) + h / 2;
      hw = Math.max(w / 2 + this.#padding, 0);
      hh = Math.max(h / 2 + this.#padding, 0);
      rad = Math.max(base + (this.#radius === undefined ? this.#padding : 0), 0);
    } else {
      const w = nonNegativeOr(target.width, 0);
      const h = nonNegativeOr(target.height, 0);
      const rectRad =
        target.radius !== undefined && Number.isFinite(target.radius) && target.radius >= 0
          ? target.radius
          : undefined;
      const base = this.#radius ?? rectRad ?? DEFAULT_RADIUS;
      px = finiteOr(target.x, 0) + w / 2;
      py = finiteOr(target.y, 0) + h / 2;
      hw = w / 2 + this.#padding;
      hh = h / 2 + this.#padding;
      rad = Math.max(base + (this.#radius === undefined ? this.#padding : 0), 0);
    }

    let ax = px;
    let ay = py;
    const anchor = this.#anchorSource;
    if (typeof anchor === "string") {
      if (anchor === "top") {
        ay = 0;
      } else if (anchor === "bottom") {
        ay = ch;
      } else if (anchor === "left") {
        ax = 0;
      } else if (anchor === "right") {
        ax = cw;
      }
    } else if (isElement(anchor)) {
      const r = toLocalRect(frame, anchor.getBoundingClientRect());
      const w = nonNegativeOr(r.width, nonNegativeOr(anchor.clientWidth, 0));
      const h = nonNegativeOr(r.height, nonNegativeOr(anchor.clientHeight, 0));
      const left = finiteOr(r.x, px);
      const top = finiteOr(r.y, py);
      ax = clamp(px, left, left + w);
      ay = clamp(py, top, top + h);
    } else {
      const rawX = finiteOr(anchor.x, px);
      const rawY = finiteOr(anchor.y, py);
      const w = nonNegativeOr(anchor.width, 0);
      const h = nonNegativeOr(anchor.height, 0);
      ax = w > 0 || h > 0 ? clamp(px, rawX, rawX + w) : rawX;
      ay = w > 0 || h > 0 ? clamp(py, rawY, rawY + h) : rawY;
    }

    const values = [px, py, hw, hh, rad, ax, ay];
    for (let i = 0; i < GEOM_COUNT; i++) {
      if (jump) {
        this.#geom[i]!.jumpTo(values[i]!);
      } else {
        this.#geom[i]!.target = values[i]!;
      }
    }
  }

  #injectWobble(strength: number): void {
    if (this.#wobble <= 0 || this.#isReduced()) {
      return;
    }
    this.#harmonics.forEach((h, i) => {
      h.velocity += (i % 2 === 0 ? 1 : -1) * strength * WOBBLE_IMPULSE_BASE * (1 / (i + 1));
    });
  }

  #fitCanvas(): void {
    const width = nonNegativeOr(this.#container.clientWidth, 0);
    const height = nonNegativeOr(this.#container.clientHeight, 0);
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
      this.#snapReduced();
      return false;
    }
    let isMoving = this.#progress.step(deltaSeconds);
    for (const s of this.#geom) {
      isMoving = s.step(deltaSeconds) || isMoving;
    }
    if (this.#style === "bud") {
      if (this.#isOpen && !this.#pinched && this.#progress.current >= PINCH_OFF_PROGRESS) {
        this.#pinched = true;
        this.#neck.target = 0;
        if (this.#neck.current > 0.2) {
          this.#injectWobble(0.85);
        }
      } else if (!this.#isOpen && this.#progress.current < CLOSE_RETRACT_THRESHOLD) {
        this.#neck.target = 1;
      }
    }
    isMoving = this.#neck.step(deltaSeconds) || isMoving;
    for (const h of this.#harmonics) {
      isMoving = h.step(deltaSeconds) || isMoving;
    }
    startTask(this.#draw, "render");
    this.#notify();
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed || this.#width <= 0 || this.#height <= 0) {
      return false;
    }
    if (readPixelRatio() !== this.#pixelRatio) {
      this.#fitCanvas();
    }
    const context = this.#context;
    context.clearRect(0, 0, this.#width, this.#height);
    if (!this.#isVisible || this.#progress.current <= HIDE_EPSILON) {
      return false;
    }
    const trace = (): void => this.#tracePlume(this.#progress.current);
    if (this.#renderPath) {
      this.#renderPath(context, trace);
    } else {
      trace();
      context.fillStyle = this.#fill;
      context.fill();
    }
    return false;
  };

  #tracePlume(rawP: number): void {
    const context = this.#context;
    const isReduced = this.#isReduced();
    const p = clamp(rawP, 0, 1);
    const overshoot = 1 + Math.max(rawP - 1, 0) * OVERSHOOT_SCALE;
    const thw = Math.max(this.#geom[G_HW]!.current, 0);
    const thh = Math.max(this.#geom[G_HH]!.current, 0);
    const tr = Math.max(this.#geom[G_RAD]!.current, 0);
    if (thw <= 0 || thh <= 0) {
      context.beginPath();
      return;
    }

    const px = this.#geom[G_PX]!.current;
    const py = this.#geom[G_PY]!.current;
    const ax = this.#geom[G_AX]!.current;
    const ay = this.#geom[G_AY]!.current;
    let cx = px;
    let cy = py;
    let hw = thw;
    let hh = thh;
    let radius = tr;
    if (!isReduced && p < 1) {
      const posT = 1 - (1 - p) * (1 - p);
      cx = ax + (px - ax) * posT;
      cy = ay + (py - ay) * posT;
      const iso = Math.min(thw, thh) * posT;
      const t = clamp((p - STRETCH_START) / (STRETCH_END - STRETCH_START), 0, 1);
      const stretch = t * t * (3 - 2 * t);
      hw = Math.max(iso + (thw - iso) * stretch, 0.5);
      hh = Math.max(iso + (thh - iso) * stretch, 0.5);
      radius = clamp(iso + (tr - iso) * stretch, 0, Math.min(hw, hh));
    } else if (!isReduced && overshoot > 1) {
      hw = Math.max(thw * overshoot, 0.5);
      hh = Math.max(thh * overshoot, 0.5);
      radius = clamp(tr * overshoot, 0, Math.min(hw, hh));
    }

    const r = clamp(radius, 0, Math.min(hw, hh));
    const sx = Math.max(hw - r, 0);
    const sy = Math.max(hh - r, 0);
    const starts = computeStarts(sx, sy, r);
    const total = starts[8]!;
    const [s0, closestDist] = findClosest(cx, cy, sx, sy, r, starts, ax, ay);
    const neckAmount = isReduced ? (this.#style === "callout" ? 1 : 0) : clamp(this.#neck.current, 0, 1);
    const hasNeck =
      closestDist > MIN_NECK_GAP &&
      neckAmount > HIDE_EPSILON &&
      this.#neckWidth > 0 &&
      total > 0;
    const wobbleScale = isReduced ? 0 : this.#wobble * WOBBLE_AMPLITUDE_SCALE;
    const hasActiveWobble =
      wobbleScale > 0 && this.#harmonics.some((h) => Math.abs(h.current) > WOBBLE_EPSILON);
    const scratch = new Float64Array(6);

    context.beginPath();
    if (!hasNeck) {
      if (hasActiveWobble) {
        traceWobbledRange(
          context,
          cx,
          cy,
          hw,
          hh,
          r,
          sx,
          sy,
          starts,
          this.#harmonics,
          0,
          total,
          wobbleScale,
          false,
          scratch,
        );
      } else {
        traceAnalyticalRange(context, cx, cy, hw, hh, r, sx, sy, starts, 0, total, true, scratch);
      }
      context.closePath();
      return;
    }

    const baseHalf = Math.min(
      this.#neckWidth * 0.5 * (0.75 + this.#tension * 0.7) * neckAmount,
      total * MAX_BASE_PERIMETER_RATIO,
    );
    const sStart = ((s0 - baseHalf) % total + total) % total;
    const sFrom = sStart + baseHalf * 2;
    const sTo = sStart + total;

    evalRect(cx, cy, hw, hh, r, sx, sy, starts, s0, scratch);
    const p0x = scratch[0]!;
    const p0y = scratch[1]!;
    const p0nx = scratch[2]!;
    const p0ny = scratch[3]!;
    evalRect(cx, cy, hw, hh, r, sx, sy, starts, sStart, scratch);
    const sx0 = scratch[0]!;
    const sy0 = scratch[1]!;
    const stx = scratch[4]!;
    const sty = scratch[5]!;
    evalRect(cx, cy, hw, hh, r, sx, sy, starts, sFrom, scratch);
    const ex0 = scratch[0]!;
    const ey0 = scratch[1]!;
    const etx = scratch[4]!;
    const ety = scratch[5]!;

    const dist = Math.hypot(ax - p0x, ay - p0y);
    const dx = dist > 1e-4 ? (ax - p0x) / dist : p0nx;
    const dy = dist > 1e-4 ? (ay - p0y) / dist : p0ny;
    const reach = this.#style === "bud" ? Math.pow(neckAmount, 0.75) : 1;
    const tipX = p0x + (ax - p0x) * reach;
    const tipY = p0y + (ay - p0y) * reach;
    const gap = closestDist * reach;
    const tipRadius = clamp(this.#tipRadius * neckAmount, 0, Math.min(gap * 0.4, baseHalf * 0.65));

    context.moveTo(sx0, sy0);
    traceNeck(
      context,
      this.#style,
      this.#tension,
      sx0,
      sy0,
      stx,
      sty,
      ex0,
      ey0,
      etx,
      ety,
      p0x,
      p0y,
      tipX,
      tipY,
      dx,
      dy,
      baseHalf,
      tipRadius,
      gap,
      neckAmount,
    );
    if (hasActiveWobble) {
      traceWobbledRange(
        context,
        cx,
        cy,
        hw,
        hh,
        r,
        sx,
        sy,
        starts,
        this.#harmonics,
        sFrom,
        sTo,
        wobbleScale,
        true,
        scratch,
      );
    } else {
      traceAnalyticalRange(context, cx, cy, hw, hh, r, sx, sy, starts, sFrom, sTo, false, scratch);
    }
    context.closePath();
  }
}

/**
 * container の背面に，吹き出し首や湧き出し分離を行う液体オーバーレイを作成する．
 * @param container 液体Canvasを配置する親要素．
 * @param options スタイル・アンカー・パネル・塗り・物理設定．
 * @returns 開閉・アンカー追従・破棄を行う Plume インスタンス．
 */
export function createPlume(container: HTMLElement, options: PlumeOptions = {}): Plume {
  return new Plume(container, options);
}
