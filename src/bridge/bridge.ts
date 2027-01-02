// ステッパー・ウィザード・タイムライン・パンくず・ノードグラフ等の要素間を，毛管液橋（capillary bridge）でつなぐ．
// 解析的 3 次ベジェ中心線と可変幅メニスカス輪郭を用い，格子 SDF なしでサブピクセル精度の液管を描く．

import {
  measureFrame,
  placeBackdrop,
  toLocalRect,
  type Backdrop,
  type LocalFrame,
} from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** 液橋が要素へ接続する端点位置の指定． */
export type BridgePort = "auto" | "top" | "bottom" | "left" | "right" | "center";

/** 状態切り替え時のアニメーション制御オプション． */
export interface BridgeTransitionOptions {
  /** 動きを伴わずに即座に目標状態へ移るかどうか． */
  immediate?: boolean | undefined;
}

/** 液橋全体の見た目と物理の共通設定． */
export interface BridgeSettings {
  /** 活性状態の液体の塗り．既定は "#14181c"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 未充填軌道（下層トラック）の塗り．省略時は下層を描かない． */
  trackFill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 基本の線幅（px）．既定は 5． */
  lineWidth?: number | undefined;
  /** 両端のメニスカス広がり強度（0〜1）．既定は 0.6． */
  meniscus?: number | undefined;
  /** ポート出発法線方向の曲率係数（0〜1）．既定は 0.42． */
  curvature?: number | undefined;
  /** 重力による下方へのたわみ強度（0〜1）．既定は 0． */
  sag?: number | undefined;
  /** 粘り気（0〜1）．大きいほど要素移動時に中央が遅れてしなる．既定は 0.55． */
  viscosity?: number | undefined;
  /** ばねの速さ（秒）．小さいほど機敏に追従する．既定は 0.34． */
  response?: number | undefined;
  /** 減衰比．既定は 0.78． */
  dampingRatio?: number | undefined;
  /** 既定の接続ポート．既定は "auto"． */
  port?: BridgePort | undefined;
  /** OSの「視差効果を減らす」設定に従い，しなり・伸長・パルスを省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

/** 個別エッジ接続時のオプション． */
export interface BridgeEdgeOptions {
  /** エッジの識別子．省略時は自動採番する． */
  id?: string | undefined;
  /** 始点側の接続ポート．省略時は共通設定の port を使う． */
  fromPort?: BridgePort | undefined;
  /** 終点側の接続ポート．省略時は共通設定の port を使う． */
  toPort?: BridgePort | undefined;
  /** 液体の充填率（0〜1）．既定は 1． */
  progress?: number | undefined;
  /** このエッジ専用の線幅（px）． */
  lineWidth?: number | undefined;
  /** このエッジ専用の曲率係数（0〜1）． */
  curvature?: number | undefined;
  /** このエッジ専用の重力たわみ（0〜1）． */
  sag?: number | undefined;
  /** 即座に完了状態で配置するかどうか． */
  immediate?: boolean | undefined;
}

/** setEdges や初期 edges で指定するエッジ定義． */
export interface BridgeEdgeSpec extends BridgeEdgeOptions {
  /** 始点要素． */
  from: HTMLElement;
  /** 終点要素． */
  to: HTMLElement;
}

/** 初期生成オプション． */
export interface BridgeOptions extends BridgeSettings {
  /** ステッパー／タイムライン用の連続要素列． */
  steps?: readonly HTMLElement[] | undefined;
  /** steps 指定時の初期アクティブステップ（0〜N-1）．既定は 0． */
  step?: number | undefined;
  /** 初期接続するエッジ一覧． */
  edges?: readonly BridgeEdgeSpec[] | undefined;
}

/** 液管上を流れる伝播パルスのオプション． */
export interface BridgePulseOptions {
  /** パルス膨らみの強さ．既定は 1． */
  strength?: number | undefined;
  /** true で終点から始点へ逆向きに伝播する．既定は false． */
  reverse?: boolean | undefined;
  /** パルス到達までの速さ（秒）． */
  response?: number | undefined;
}

/** 接続ドラッグ中の仮ワイヤ（preview）用オプション． */
export interface BridgePreviewOptions {
  /** 始点側の接続ポート． */
  fromPort?: BridgePort | undefined;
  /** 仮ワイヤの線幅（px）． */
  lineWidth?: number | undefined;
  /** 仮ワイヤの曲率係数（0〜1）． */
  curvature?: number | undefined;
  /** 仮ワイヤの重力たわみ（0〜1）． */
  sag?: number | undefined;
}

type ResolvedPort = Exclude<BridgePort, "auto">;
type SidePort = Exclude<ResolvedPort, "center">;

interface LocalBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
}

interface CurveGeometry {
  readonly p0x: number;
  readonly p0y: number;
  readonly c1x: number;
  readonly c1y: number;
  readonly c2x: number;
  readonly c2y: number;
  readonly p3x: number;
  readonly p3y: number;
  readonly gx: number;
  readonly gy: number;
  readonly chord: number;
  readonly tx: number;
  readonly ty: number;
}

interface PulseState {
  readonly t: SpringValue;
  readonly strength: number;
  readonly reverse: boolean;
}

interface TubeState {
  from: HTMLElement;
  fromPort: BridgePort | undefined;
  lineWidth: number | undefined;
  curvature: number | undefined;
  sag: number | undefined;
  readonly reach: SpringValue;
  readonly midX: SpringValue;
  readonly midY: SpringValue;
  gx: number;
  gy: number;
  /** 最後に測れた形．要素が文書から外れたあとは，これを使って引っ込める． */
  lastCurve: CurveGeometry | undefined;
}

interface BridgeEdge extends TubeState {
  id: string;
  to: HTMLElement;
  toPort: BridgePort | undefined;
  readonly progress: SpringValue;
  readonly pulses: PulseState[];
}

interface PreviewState extends TubeState {
  x: number;
  y: number;
  exiting: boolean;
}

interface DrawStyleState {
  readonly fill: string | CanvasGradient | CanvasPattern;
  readonly trackFill: string | CanvasGradient | CanvasPattern | undefined;
  readonly lineWidth: number;
  readonly meniscus: number;
  readonly curvature: number;
  readonly sag: number;
  readonly port: BridgePort;
}

interface ScratchBuffers {
  readonly leftX: Float64Array;
  readonly leftY: Float64Array;
  readonly rightX: Float64Array;
  readonly rightY: Float64Array;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_LINE_WIDTH = 5;
const DEFAULT_MENISCUS = 0.6;
const DEFAULT_CURVATURE = 0.42;
const DEFAULT_SAG = 0;
const DEFAULT_VISCOSITY = 0.55;
const DEFAULT_RESPONSE = 0.34;
const DEFAULT_DAMPING_RATIO = 0.78;
const DEFAULT_PORT: BridgePort = "auto";
const DEFAULT_PULSE_STRENGTH = 1;
const PULSE_RESPONSE_SCALE = 1.25;
const MIN_PULSE_RESPONSE = 0.35;
const MAX_PIXEL_RATIO = 2;
const SEGMENT_COUNT = 18;
const SAMPLE_COUNT = SEGMENT_COUNT + 1;
const PORT_INSET = 1.5;
const MIN_INSET_CHORD = 4.5;
const MIN_DRAW_DISTANCE = 1;
const MAX_HANDLE_LENGTH = 160;
const MAX_SAG_OFFSET = 48;
const SAG_CHORD_RATIO = 0.25;
const CONTROL_DELTA_SCALE = 4 / 3;
const MID_RESPONSE_BASE = 0.45;
const MID_RESPONSE_VISCOSITY = 0.95;
const MENISCUS_DECAY = 0.14;
const MENISCUS_LINE_SCALE = 1.2;
const MENISCUS_BASE_FLARE = 4;
const MIN_WAIST_RATIO = 0.38;
const STATIC_WAIST_WEIGHT = 0.12;
const DYNAMIC_WAIST_WEIGHT = 0.55;
const STRAIN_SPEED_SCALE = 900;
const STRAIN_OFFSET_SCALE = 80;
const DOCK_START = 0.85;
const DOCK_SPAN = 0.15;
const DOCK_THRESHOLD = 0.99;
const TIP_TAPER_START = 0.86;
const TIP_TAPER_SPAN = 0.14;
const TIP_MIN_SCALE = 0.52;
const TIP_CAP_ADVANCE = 1.35;
const PULSE_SIGMA = 0.09;
const PULSE_WIDTH_GAIN = 0.85;
const PULSE_BASE_GAIN = 2;
const MAX_PULSES_PER_EDGE = 8;
const HIDE_EPSILON = 0.002;
const DERIVATIVE_EPSILON = 1e-6;
const MIN_HALF_WIDTH = 0.25;
const UNIT_REST = { restDistance: 0.001, restSpeed: 0.01 };
const COORD_REST = { restDistance: 0.1, restSpeed: 1 };

// 各辺ポートのボックス正規化位置（u, v）・外向き単位法線（dx, dy）・水平辺フラグ．
const SIDE_PORT_SPEC: Record<SidePort, readonly [number, number, number, number, boolean]> = {
  top: [0.5, 0, 0, -1, false],
  bottom: [0.5, 1, 0, 1, false],
  left: [0, 0.5, -1, 0, true],
  right: [1, 0.5, 1, 0, true],
};

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} には有限の数値を指定してください（受け取った値: ${value}）`);
  }
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function clampUnitOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? clamp01(value) : fallback;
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

function normalize(dx: number, dy: number, fx = 1, fy = 0): readonly [number, number] {
  const length = Math.hypot(dx, dy);
  return length < DERIVATIVE_EPSILON ? [fx, fy] : [dx / length, dy / length];
}

function resolveAxisPort(dx: number, dy: number, spanX: number, spanY: number): [ResolvedPort, ResolvedPort] {
  if (Math.abs(dx) / Math.max(spanX, 1) >= Math.abs(dy) / Math.max(spanY, 1)) {
    return dx >= 0 ? ["right", "left"] : ["left", "right"];
  }
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

function readAnchor(
  box: LocalBox,
  port: ResolvedPort,
  otherX: number,
  otherY: number,
): readonly [number, number, number, number, number] {
  if (port === "center") {
    const [dx, dy] = normalize(otherX - box.cx, otherY - box.cy);
    return [box.cx, box.cy, dx, dy, 0];
  }
  const [u, v, dx, dy, horizontal] = SIDE_PORT_SPEC[port];
  const insetLimit = (horizontal ? box.width : box.height) * 0.5;
  return [box.left + box.width * u, box.top + box.height * v, dx, dy, insetLimit];
}

function buildCurve(
  p0x: number,
  p0y: number,
  dir0x: number,
  dir0y: number,
  p3x: number,
  p3y: number,
  dir3x: number,
  dir3y: number,
  curvature: number,
  sag: number,
): CurveGeometry {
  const dx = p3x - p0x;
  const dy = p3y - p0y;
  const chord = Math.hypot(dx, dy);
  const [tx, ty] = normalize(dx, dy);
  const handle = Math.min(chord * curvature, MAX_HANDLE_LENGTH);
  const sagShift = sag * Math.min(chord * SAG_CHORD_RATIO, MAX_SAG_OFFSET) * CONTROL_DELTA_SCALE;
  const c1x = p0x + dir0x * handle;
  const c1y = p0y + dir0y * handle + sagShift;
  const c2x = p3x + dir3x * handle;
  const c2y = p3y + dir3y * handle + sagShift;
  return {
    p0x,
    p0y,
    c1x,
    c1y,
    c2x,
    c2y,
    p3x,
    p3y,
    gx: 0.125 * p0x + 0.375 * c1x + 0.375 * c2x + 0.125 * p3x,
    gy: 0.125 * p0y + 0.375 * c1y + 0.375 * c2y + 0.125 * p3y,
    chord,
    tx,
    ty,
  };
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function measureElementBox(element: HTMLElement, frame: LocalFrame): LocalBox {
  const rect = toLocalRect(frame, element.getBoundingClientRect());
  const left = finiteOr(rect.x, 0);
  const top = finiteOr(rect.y, 0);
  const width = Math.max(finiteOr(rect.width, 0), 0);
  const height = Math.max(finiteOr(rect.height, 0), 0);
  return { left, top, width, height, cx: left + width * 0.5, cy: top + height * 0.5 };
}

function buildElementCurve(
  from: HTMLElement,
  to: HTMLElement,
  frame: LocalFrame,
  fromPort: BridgePort,
  toPort: BridgePort,
  curvature: number,
  sag: number,
): CurveGeometry {
  const fromBox = measureElementBox(from, frame);
  const toBox = measureElementBox(to, frame);
  const [autoFrom, autoTo] = resolveAxisPort(
    toBox.cx - fromBox.cx,
    toBox.cy - fromBox.cy,
    (fromBox.width + toBox.width) * 0.5,
    (fromBox.height + toBox.height) * 0.5,
  );
  const portA: ResolvedPort = fromPort === "auto" ? autoFrom : fromPort;
  const portB: ResolvedPort = toPort === "auto" ? autoTo : toPort;
  const [ax, ay, d0x, d0y, limitA] = readAnchor(fromBox, portA, toBox.cx, toBox.cy);
  const [bx, by, d3x, d3y, limitB] = readAnchor(toBox, portB, fromBox.cx, fromBox.cy);
  const canInset = Math.hypot(bx - ax, by - ay) > MIN_INSET_CHORD;
  const insetA = canInset ? Math.min(PORT_INSET, limitA) : 0;
  const insetB = canInset ? Math.min(PORT_INSET, limitB) : 0;
  return buildCurve(
    ax - d0x * insetA,
    ay - d0y * insetA,
    d0x,
    d0y,
    bx - d3x * insetB,
    by - d3y * insetB,
    d3x,
    d3y,
    curvature,
    sag,
  );
}

/** 両端の要素から液橋の形を求める．片方でも文書から外れていれば，最後に測れた形を返す． */
function measureEdgeCurve(
  edge: BridgeEdge,
  frame: LocalFrame,
  style: DrawStyleState,
): CurveGeometry {
  const isDetached = edge.from.isConnected === false || edge.to.isConnected === false;
  if (!isDetached || !edge.lastCurve) {
    edge.lastCurve = buildElementCurve(
      edge.from,
      edge.to,
      frame,
      edge.fromPort ?? style.port,
      edge.toPort ?? style.port,
      clampUnitOr(edge.curvature, style.curvature),
      clampUnitOr(edge.sag, style.sag),
    );
  }
  return edge.lastCurve;
}

/** 始点の要素と終端の座標から仮ワイヤの形を求める．始点が外れていれば，最後に測れた形を返す． */
function measurePreviewCurve(
  preview: PreviewState,
  frame: LocalFrame,
  style: DrawStyleState,
): CurveGeometry {
  if (preview.from.isConnected !== false || !preview.lastCurve) {
    preview.lastCurve = buildPreviewCurve(preview, frame, style);
  }
  return preview.lastCurve;
}

function buildPreviewCurve(
  preview: PreviewState,
  frame: LocalFrame,
  style: DrawStyleState,
): CurveGeometry {
  const fromBox = measureElementBox(preview.from, frame);
  const preferred = preview.fromPort ?? style.port;
  const [autoFrom] = resolveAxisPort(
    preview.x - fromBox.cx,
    preview.y - fromBox.cy,
    fromBox.width * 0.5,
    fromBox.height * 0.5,
  );
  const port: ResolvedPort = preferred === "auto" ? autoFrom : preferred;
  const [ax, ay, d0x, d0y, limitA] = readAnchor(fromBox, port, preview.x, preview.y);
  const inset = Math.hypot(preview.x - ax, preview.y - ay) > MIN_INSET_CHORD ? Math.min(PORT_INSET, limitA) : 0;
  const p0x = ax - d0x * inset;
  const p0y = ay - d0y * inset;
  const [d3x, d3y] = normalize(p0x - preview.x, p0y - preview.y, -d0x, -d0y);
  return buildCurve(
    p0x,
    p0y,
    d0x,
    d0y,
    preview.x,
    preview.y,
    d3x,
    d3y,
    clampUnitOr(preview.curvature, style.curvature),
    clampUnitOr(preview.sag, style.sag),
  );
}

function stepTubeSprings(tube: TubeState, deltaSeconds: number): boolean {
  let moving = tube.reach.step(deltaSeconds);
  moving = tube.midX.step(deltaSeconds) || moving;
  moving = tube.midY.step(deltaSeconds) || moving;
  return moving;
}

function stepEdgeState(edge: BridgeEdge, deltaSeconds: number): boolean {
  let moving = stepTubeSprings(edge, deltaSeconds);
  moving = edge.progress.step(deltaSeconds) || moving;
  for (let index = edge.pulses.length - 1; index >= 0; index--) {
    if (!edge.pulses[index]!.t.step(deltaSeconds)) {
      edge.pulses.splice(index, 1);
    } else {
      moving = true;
    }
  }
  return moving;
}

function updateTubeTarget(tube: TubeState, geometry: CurveGeometry, jump: boolean): boolean {
  tube.gx = geometry.gx;
  tube.gy = geometry.gy;
  if (jump) {
    tube.midX.jumpTo(geometry.gx);
    tube.midY.jumpTo(geometry.gy);
    return false;
  }
  tube.midX.target = geometry.gx;
  tube.midY.target = geometry.gy;
  return !tube.midX.isAtRest() || !tube.midY.isAtRest();
}

function drawTubeEnvelope(
  context: CanvasRenderingContext2D,
  buffers: ScratchBuffers,
  geometry: CurveGeometry,
  tube: TubeState,
  endT: number,
  meniscus: number,
  lineWidth: number,
  pulses: readonly PulseState[],
  canDockEnd: boolean,
  isReduced: boolean,
  fillStyle: string | CanvasGradient | CanvasPattern,
): void {
  const dxMid = isReduced ? 0 : tube.midX.current - geometry.gx;
  const dyMid = isReduced ? 0 : tube.midY.current - geometry.gy;
  if (geometry.chord < MIN_DRAW_DISTANCE && Math.hypot(dxMid, dyMid) < MIN_DRAW_DISTANCE) {
    return;
  }
  const c1x = geometry.c1x + dxMid * CONTROL_DELTA_SCALE;
  const c1y = geometry.c1y + dyMid * CONTROL_DELTA_SCALE;
  const c2x = geometry.c2x + dxMid * CONTROL_DELTA_SCALE;
  const c2y = geometry.c2y + dyMid * CONTROL_DELTA_SCALE;

  const reach = clamp01(tube.reach.current);
  const baseHalf = lineWidth * 0.5;
  const meniscusSpread = meniscus * (lineWidth * MENISCUS_LINE_SCALE + MENISCUS_BASE_FLARE);
  const attachAtEnd = !canDockEnd
    ? 0
    : endT >= DOCK_THRESHOLD
      ? 1
      : clamp01((endT - DOCK_START) / DOCK_SPAN);
  const strain = isReduced
    ? clamp01(Math.max(1 - reach, 0))
    : clamp01(
        Math.max(1 - reach, 0) +
          Math.hypot(tube.midX.velocity, tube.midY.velocity) / STRAIN_SPEED_SCALE +
          Math.hypot(dxMid, dyMid) / STRAIN_OFFSET_SCALE,
      );

  let tipX = geometry.p0x;
  let tipY = geometry.p0y;
  let tipTx = geometry.tx;
  let tipTy = geometry.ty;
  let tipHalf = baseHalf;

  for (let index = 0; index < SAMPLE_COUNT; index++) {
    const u = index / SEGMENT_COUNT;
    const s = u * endT;
    const inv = 1 - s;
    const inv2 = inv * inv;
    const s2 = s * s;

    const x =
      inv2 * inv * geometry.p0x + 3 * inv2 * s * c1x + 3 * inv * s2 * c2x + s2 * s * geometry.p3x;
    const y =
      inv2 * inv * geometry.p0y + 3 * inv2 * s * c1y + 3 * inv * s2 * c2y + s2 * s * geometry.p3y;
    const dxdt =
      3 * inv2 * (c1x - geometry.p0x) + 6 * inv * s * (c2x - c1x) + 3 * s2 * (geometry.p3x - c2x);
    const dydt =
      3 * inv2 * (c1y - geometry.p0y) + 6 * inv * s * (c2y - c1y) + 3 * s2 * (geometry.p3y - c2y);
    const [tx, ty] = normalize(dxdt, dydt, geometry.tx, geometry.ty);
    const nx = -ty;
    const ny = tx;

    const startFlare = meniscusSpread * Math.exp(-s / MENISCUS_DECAY);
    const endFlare = meniscusSpread * attachAtEnd * Math.exp(-(1 - s) / MENISCUS_DECAY);
    const waist = Math.max(
      1 - (STATIC_WAIST_WEIGHT * meniscus + DYNAMIC_WAIST_WEIGHT * strain) * Math.sin(Math.PI * s),
      MIN_WAIST_RATIO,
    );

    let pulseBulge = 0;
    if (!isReduced && pulses.length > 0) {
      for (const pulse of pulses) {
        const t = clamp01(pulse.t.current);
        const center = pulse.reverse ? 1 - t : t;
        const dist = (s - center) / PULSE_SIGMA;
        const amp =
          pulse.strength * (baseHalf * PULSE_WIDTH_GAIN + PULSE_BASE_GAIN) * Math.sin(Math.PI * t);
        pulseBulge += amp * Math.exp(-(dist * dist));
      }
    }

    let tipScale = 1;
    if (attachAtEnd < 1 && u > TIP_TAPER_START) {
      const tipU = (u - TIP_TAPER_START) / TIP_TAPER_SPAN;
      const arc = Math.sqrt(Math.max(1 - tipU * tipU, 0));
      tipScale = attachAtEnd + (1 - attachAtEnd) * (TIP_MIN_SCALE + (1 - TIP_MIN_SCALE) * arc);
    }

    const halfWidth = Math.max(
      (baseHalf * waist + startFlare + endFlare + pulseBulge) * tipScale,
      MIN_HALF_WIDTH,
    );
    buffers.leftX[index] = x + nx * halfWidth;
    buffers.leftY[index] = y + ny * halfWidth;
    buffers.rightX[index] = x - nx * halfWidth;
    buffers.rightY[index] = y - ny * halfWidth;

    if (index === SEGMENT_COUNT) {
      tipX = x;
      tipY = y;
      tipTx = tx;
      tipTy = ty;
      tipHalf = halfWidth;
    }
  }

  const last = SAMPLE_COUNT - 1;
  context.beginPath();
  context.moveTo(buffers.leftX[0]!, buffers.leftY[0]!);
  for (let index = 1; index < last; index++) {
    context.quadraticCurveTo(
      buffers.leftX[index]!,
      buffers.leftY[index]!,
      (buffers.leftX[index]! + buffers.leftX[index + 1]!) * 0.5,
      (buffers.leftY[index]! + buffers.leftY[index + 1]!) * 0.5,
    );
  }
  context.lineTo(buffers.leftX[last]!, buffers.leftY[last]!);
  if (attachAtEnd < 1) {
    const cap = tipHalf * TIP_CAP_ADVANCE * (1 - attachAtEnd);
    context.quadraticCurveTo(
      tipX + tipTx * cap,
      tipY + tipTy * cap,
      buffers.rightX[last]!,
      buffers.rightY[last]!,
    );
  } else {
    context.lineTo(buffers.rightX[last]!, buffers.rightY[last]!);
  }
  for (let index = last - 1; index >= 1; index--) {
    context.quadraticCurveTo(
      buffers.rightX[index]!,
      buffers.rightY[index]!,
      (buffers.rightX[index]! + buffers.rightX[index - 1]!) * 0.5,
      (buffers.rightY[index]! + buffers.rightY[index - 1]!) * 0.5,
    );
  }
  context.lineTo(buffers.rightX[0]!, buffers.rightY[0]!);
  context.closePath();
  context.fillStyle = fillStyle;
  context.fill();
}

function drawBridgeEdge(
  context: CanvasRenderingContext2D,
  buffers: ScratchBuffers,
  edge: BridgeEdge,
  frame: LocalFrame,
  progressValue: number,
  style: DrawStyleState,
  isReduced: boolean,
): void {
  const reach = clamp01(edge.reach.current);
  if (reach <= HIDE_EPSILON) {
    return;
  }
  const geometry = measureEdgeCurve(edge, frame, style);
  const lineWidth = positiveOr(edge.lineWidth, style.lineWidth);
  if (style.trackFill !== undefined) {
    drawTubeEnvelope(
      context,
      buffers,
      geometry,
      edge,
      reach,
      style.meniscus,
      lineWidth,
      [],
      true,
      isReduced,
      style.trackFill,
    );
  }
  const fillEnd = Math.min(reach, progressValue);
  if (fillEnd > HIDE_EPSILON) {
    drawTubeEnvelope(
      context,
      buffers,
      geometry,
      edge,
      fillEnd,
      style.meniscus,
      lineWidth,
      edge.pulses,
      true,
      isReduced,
      style.fill,
    );
  }
}

/** 要素間やステッパーを毛管液橋（capillary bridge）でつなぐ描画コントローラ． */
export class Bridge {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #stopReducedMotionWatch: () => void;
  readonly #observedCounts = new Map<HTMLElement, number>();
  readonly #stepProgress: SpringValue;
  readonly #steps: HTMLElement[] = [];
  readonly #stepEdges: BridgeEdge[] = [];
  readonly #edges: BridgeEdge[] = [];
  readonly #exitingEdges: BridgeEdge[] = [];
  readonly #completion = new Completion(
    () => this.#hasArrived(),
    () => [...this.#stepEdges, ...this.#edges].some((edge) => edge.pulses.length > 0),
  );
  readonly #buffers: ScratchBuffers = {
    leftX: new Float64Array(SAMPLE_COUNT),
    leftY: new Float64Array(SAMPLE_COUNT),
    rightX: new Float64Array(SAMPLE_COUNT),
    rightY: new Float64Array(SAMPLE_COUNT),
  };
  #preview: PreviewState | undefined;
  #fill: string | CanvasGradient | CanvasPattern = DEFAULT_FILL;
  #trackFill: string | CanvasGradient | CanvasPattern | undefined;
  #lineWidth = DEFAULT_LINE_WIDTH;
  #meniscus = DEFAULT_MENISCUS;
  #curvature = DEFAULT_CURVATURE;
  #sag = DEFAULT_SAG;
  #viscosity = DEFAULT_VISCOSITY;
  #response = DEFAULT_RESPONSE;
  #dampingRatio = DEFAULT_DAMPING_RATIO;
  #port: BridgePort = DEFAULT_PORT;
  #respectsReducedMotion = true;
  #step = 0;
  #width = 0;
  #height = 0;
  #pixelRatio = 0;
  #nextEdgeId = 0;
  #hasLaidOut = false;
  #isDisposed = false;

  constructor(container: HTMLElement, options: BridgeOptions = {}) {
    if (options.step !== undefined) {
      assertFinite(options.step, "step");
    }
    if (options.edges) {
      for (const spec of options.edges) {
        if (spec.progress !== undefined) {
          assertFinite(spec.progress, "progress");
        }
      }
    }
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，液橋を描けません");
    }
    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#stepProgress = new SpringValue(0, {
      response: DEFAULT_RESPONSE,
      dampingRatio: DEFAULT_DAMPING_RATIO,
      ...UNIT_REST,
    });
    this.#applySettings(options);
    this.#backdrop = placeBackdrop(container, canvas, () => this.refresh());
    canvas.style.borderRadius = "inherit";
    this.#stopReducedMotionWatch = onReducedMotionChange(() => {
      if (!this.#isDisposed && this.#isReduced()) {
        this.#settleForReducedMotion();
        stopTask(this.#advance);
        stopTask(this.#draw);
        this.#draw(0);
      }
    });
    if (options.steps) {
      this.setSteps(options.steps, { immediate: true });
      if (options.step !== undefined) {
        this.toStep(options.step, { immediate: true });
      }
    }
    if (options.edges) {
      this.setEdges(options.edges, { immediate: true });
    }
    this.refresh();
  }

  /** ステッパーモードにおける現在のステップ位置． */
  get step(): number {
    return this.#step;
  }

  /** 接続中のアクティブなエッジ総数（ステップエッジ＋個別接続エッジ）． */
  get edgeCount(): number {
    return this.#stepEdges.length + this.#edges.length;
  }

  /**
   * ステッパー・タイムライン用の連続要素列を設定する．
   * @param elements 順番に結ぶ要素の一覧．
   * @param options 即時切り替えなどの遷移指定．
   */
  setSteps(elements: readonly HTMLElement[], options: BridgeTransitionOptions = {}): void {
    if (this.#isDisposed) {
      return;
    }
    const immediate = Boolean(options.immediate);
    for (const element of this.#steps) {
      this.#unobserve(element);
    }
    this.#steps.length = 0;
    this.#steps.push(...elements);
    for (const element of this.#steps) {
      this.#observe(element);
    }

    const previous = [...this.#stepEdges];
    const reused = new Set<BridgeEdge>();
    const nextEdges: BridgeEdge[] = [];
    for (let index = 0; index < elements.length - 1; index++) {
      const from = elements[index]!;
      const to = elements[index + 1]!;
      const match = previous.find(
        (candidate) => !reused.has(candidate) && candidate.from === from && candidate.to === to,
      );
      const id = `step-${index}`;
      if (match) {
        reused.add(match);
        // 前に項目が増減すると番号がずれるため，使い回す糸の名前も付け直す．
        match.id = id;
        this.#updateEdge(match, { from, to }, 1, immediate);
        nextEdges.push(match);
      } else {
        nextEdges.push(this.#createEdge(id, from, to, { immediate }, 1));
      }
    }
    for (let index = 0; index < previous.length; index++) {
      const oldEdge = previous[index]!;
      if (!reused.has(oldEdge)) {
        oldEdge.progress.jumpTo(clamp01(this.#stepProgress.current - index));
        this.#retireEdge(oldEdge, immediate);
      }
    }
    this.#stepEdges.length = 0;
    this.#stepEdges.push(...nextEdges);

    const maxStep = Math.max(this.#steps.length - 1, 0);
    this.#step = Math.min(Math.max(this.#step, 0), maxStep);
    this.#aimStep(immediate);
  }

  /**
   * ステッパーの目標ステップへ液橋をカスケード流動させる．
   * @param step 目標ステップ（0〜N-1）．
   * @param options 即時切り替えなどの遷移指定．
   */
  toStep(step: number, options: BridgeTransitionOptions = {}): void {
    if (this.#isDisposed) {
      return;
    }
    assertFinite(step, "step");
    const clamped = Math.min(Math.max(step, 0), Math.max(this.#steps.length - 1, 0));
    this.#step = clamped;
    this.#aimStep(Boolean(options.immediate));
  }

  /**
   * 2 つの要素間を液橋で接続し，識別子（id）を返す．
   * @param from 始点要素．
   * @param to 終点要素．
   * @param options ポート・充填率・線幅などの設定．
   * @returns エッジ識別子．
   */
  connect(from: HTMLElement, to: HTMLElement, options: BridgeEdgeOptions = {}): string {
    if (this.#isDisposed) {
      return "";
    }
    if (options.progress !== undefined) {
      assertFinite(options.progress, "progress");
    }
    const targetProgress = clampUnitOr(options.progress, 1);
    const id = options.id ?? `bridge-edge-${++this.#nextEdgeId}`;
    const immediate = Boolean(options.immediate);
    const existing = this.#edges.find((candidate) => candidate.id === id);
    if (existing) {
      this.#updateEdge(existing, { from, to, ...options }, targetProgress, immediate);
    } else {
      this.#edges.push(this.#createEdge(id, from, to, options, targetProgress));
    }
    this.#commit(immediate);
    return id;
  }

  /** 指定した id または (from, to) の液橋を切断する．切断できた場合 true を返す． */
  disconnect(id: string, options?: BridgeTransitionOptions): boolean;
  disconnect(from: HTMLElement, to: HTMLElement, options?: BridgeTransitionOptions): boolean;
  disconnect(
    target: string | HTMLElement,
    second?: HTMLElement | BridgeTransitionOptions,
    third?: BridgeTransitionOptions,
  ): boolean {
    if (this.#isDisposed) {
      return false;
    }
    const byId = typeof target === "string";
    const options = byId ? (second as BridgeTransitionOptions | undefined) : third;
    const immediate = Boolean(options?.immediate);
    let removed = false;
    for (let index = this.#edges.length - 1; index >= 0; index--) {
      const edge = this.#edges[index]!;
      if (!(byId ? edge.id === target : edge.from === target && edge.to === second)) {
        continue;
      }
      this.#edges.splice(index, 1);
      this.#retireEdge(edge, immediate);
      removed = true;
      if (byId) {
        break;
      }
    }
    if (!removed) {
      return false;
    }
    this.#commit(immediate);
    return true;
  }

  /**
   * グラフ用のエッジ一覧をまとめて同期する．既存のエッジは状態を引き継いで追従する．
   * @param edges 新しいエッジ定義の一覧．
   * @param options 即時切り替えなどの遷移指定．
   */
  setEdges(edges: readonly BridgeEdgeSpec[], options: BridgeTransitionOptions = {}): void {
    if (this.#isDisposed) {
      return;
    }
    for (const spec of edges) {
      if (spec.progress !== undefined) {
        assertFinite(spec.progress, "progress");
      }
    }
    const immediate = Boolean(options.immediate);
    const previous = [...this.#edges];
    const reused = new Set<BridgeEdge>();
    const nextEdges: BridgeEdge[] = [];

    for (const spec of edges) {
      const isSpecImmediate = immediate || Boolean(spec.immediate);
      const targetProgress = clampUnitOr(spec.progress, 1);
      const match = spec.id !== undefined
        ? previous.find((candidate) => !reused.has(candidate) && candidate.id === spec.id)
        : previous.find(
            (candidate) =>
              !reused.has(candidate) && candidate.from === spec.from && candidate.to === spec.to,
          );
      if (match) {
        reused.add(match);
        this.#updateEdge(match, spec, targetProgress, isSpecImmediate);
        nextEdges.push(match);
      } else {
        const id = spec.id ?? `bridge-edge-${++this.#nextEdgeId}`;
        nextEdges.push(
          this.#createEdge(
            id,
            spec.from,
            spec.to,
            { ...spec, immediate: isSpecImmediate },
            targetProgress,
          ),
        );
      }
    }
    this.#retireUnmatched(previous, reused, immediate);
    this.#edges.length = 0;
    this.#edges.push(...nextEdges);

    this.#commit(immediate);
  }

  /**
   * 指定 id の液橋の充填率（0〜1）を変更する．
   * @param id 対象エッジの識別子．
   * @param progress 新しい充填率（0〜1）．
   * @param options 即時切り替えなどの遷移指定．
   * @returns 対象エッジが見つかった場合 true．
   */
  setProgress(id: string, progress: number, options: BridgeTransitionOptions = {}): boolean {
    if (this.#isDisposed) {
      return false;
    }
    assertFinite(progress, "progress");
    const edge = this.#edges.find((candidate) => candidate.id === id);
    if (!edge) {
      return false;
    }
    const clamped = clamp01(progress);
    const immediate = Boolean(options.immediate);
    if (immediate) {
      edge.progress.jumpTo(clamped);
    } else {
      edge.progress.target = clamped;
    }
    this.#commit(immediate);
    return true;
  }

  /** 指定したエッジ，または全アクティブエッジに液体の伝播パルスを流す． */
  pulse(id?: string, options?: BridgePulseOptions): void;
  pulse(from: HTMLElement, to: HTMLElement, options?: BridgePulseOptions): void;
  pulse(
    target?: string | HTMLElement,
    second?: HTMLElement | BridgePulseOptions,
    third?: BridgePulseOptions,
  ): void {
    if (this.#isDisposed || this.#isReduced()) {
      return;
    }
    const isPair = target !== undefined && typeof target !== "string";
    const options = isPair ? third : (second as BridgePulseOptions | undefined);
    const strength = positiveOr(options?.strength, DEFAULT_PULSE_STRENGTH);
    const reverse = Boolean(options?.reverse);
    const response = positiveOr(
      options?.response,
      Math.max(this.#response * PULSE_RESPONSE_SCALE, MIN_PULSE_RESPONSE),
    );
    let added = false;
    for (const group of [this.#stepEdges, this.#edges]) {
      for (const edge of group) {
        const matches =
          target === undefined ||
          (typeof target === "string" ? edge.id === target : edge.from === target && edge.to === second);
        if (!matches) {
          continue;
        }
        if (edge.pulses.length >= MAX_PULSES_PER_EDGE) {
          edge.pulses.shift();
        }
        const t = new SpringValue(0, { response, dampingRatio: 1, ...UNIT_REST });
        t.target = 1;
        edge.pulses.push({ t, strength, reverse });
        added = true;
      }
    }
    if (added) {
      this.#completion.begin(true);
      this.#wake();
    }
  }

  /**
   * 接続ドラッグ中の仮ワイヤを指定座標（コンテナ内 px）まで伸ばして描く．
   * @param from 始点要素．
   * @param x 終端の X 座標（px）．
   * @param y 終端の Y 座標（px）．
   * @param options 仮ワイヤ用のポート・線幅・曲率・たわみ．
   */
  preview(from: HTMLElement, x: number, y: number, options: BridgePreviewOptions = {}): void {
    if (this.#isDisposed || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    this.#completion.hold();
    const isReduced = this.#isReduced();
    const frame = measureFrame(this.#container);
    const style = this.#readStyle();
    if (this.#preview) {
      if (this.#preview.from !== from) {
        this.#unobserve(this.#preview.from);
        this.#observe(from);
        this.#preview.from = from;
      }
      this.#preview.x = x;
      this.#preview.y = y;
      this.#preview.fromPort = options.fromPort;
      this.#preview.lineWidth = options.lineWidth;
      this.#preview.curvature = options.curvature;
      this.#preview.sag = options.sag;
      this.#preview.exiting = false;
      this.#preview.reach.target = 1;
      const geometry = measurePreviewCurve(this.#preview, frame, style);
      if (isReduced) {
        this.#preview.reach.jumpTo(1);
      }
      updateTubeTarget(this.#preview, geometry, isReduced);
    } else {
      this.#observe(from);
      const midSpring = { response: this.#midResponse(), dampingRatio: this.#dampingRatio, ...COORD_REST };
      const preview: PreviewState = {
        from,
        x,
        y,
        fromPort: options.fromPort,
        lineWidth: options.lineWidth,
        curvature: options.curvature,
        sag: options.sag,
        reach: new SpringValue(1, { response: this.#response, dampingRatio: this.#dampingRatio, ...UNIT_REST }),
        midX: new SpringValue(0, midSpring),
        midY: new SpringValue(0, midSpring),
        gx: 0,
        gy: 0,
        lastCurve: undefined,
        exiting: false,
      };
      const geometry = measurePreviewCurve(preview, frame, style);
      updateTubeTarget(preview, geometry, true);
      this.#preview = preview;
    }
    this.#draw(0);
    if (
      !isReduced &&
      (!this.#preview.reach.isAtRest() || !this.#preview.midX.isAtRest() || !this.#preview.midY.isAtRest())
    ) {
      this.#wake();
    }
  }

  /** preview() で表示している仮ワイヤを縮めて消す． */
  clearPreview(options: BridgeTransitionOptions = {}): void {
    if (this.#isDisposed || !this.#preview) {
      return;
    }
    this.#completion.release();
    if (Boolean(options.immediate) || this.#isReduced()) {
      this.#unobserve(this.#preview.from);
      this.#preview = undefined;
      this.#draw(0);
      return;
    }
    this.#preview.exiting = true;
    this.#preview.reach.target = 0;
    this.#wake();
  }

  /**
   * 色・線幅・曲率・粘性・ばね定数などの共通設定を更新する．
   * @param settings 更新する設定項目．
   */
  configure(settings: BridgeSettings): void {
    if (this.#isDisposed) {
      return;
    }
    this.#applySettings(settings);
    const baseSpring = { response: this.#response, dampingRatio: this.#dampingRatio };
    const midSpring = { response: this.#midResponse(), dampingRatio: this.#dampingRatio };
    this.#stepProgress.setSpring(baseSpring);
    for (const group of [this.#stepEdges, this.#edges, this.#exitingEdges]) {
      for (const edge of group) {
        edge.reach.setSpring(baseSpring);
        edge.progress.setSpring(baseSpring);
        edge.midX.setSpring(midSpring);
        edge.midY.setSpring(midSpring);
      }
    }
    if (this.#preview) {
      this.#preview.reach.setSpring(baseSpring);
      this.#preview.midX.setSpring(midSpring);
      this.#preview.midY.setSpring(midSpring);
    }
    if (this.#isReduced()) {
      this.#settleForReducedMotion();
      stopTask(this.#advance);
      stopTask(this.#draw);
    }
    this.refresh();
  }

  /** コンテナや接続要素の座標を測り直し，追従と再描画を行う． */
  refresh(): void {
    if (this.#isDisposed) {
      return;
    }
    const width = this.#container.clientWidth;
    const height = this.#container.clientHeight;
    const ratio = readPixelRatio();
    if (width !== this.#width || height !== this.#height || ratio !== this.#pixelRatio) {
      this.#width = width;
      this.#height = height;
      this.#pixelRatio = ratio;
      this.#canvas.width = Math.round(width * ratio);
      this.#canvas.height = Math.round(height * ratio);
      this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    const shouldJump = !this.#hasLaidOut || this.#isReduced();
    let needsWake = false;
    const frame = measureFrame(this.#container);
    const style = this.#readStyle();

    for (const group of [this.#stepEdges, this.#edges, this.#exitingEdges]) {
      for (const edge of group) {
        const geometry = measureEdgeCurve(edge, frame, style);
        needsWake = updateTubeTarget(edge, geometry, shouldJump) || needsWake;
      }
    }
    if (this.#preview) {
      const geometry = measurePreviewCurve(this.#preview, frame, style);
      needsWake = updateTubeTarget(this.#preview, geometry, shouldJump) || needsWake;
    }
    if (width > 0 && height > 0) {
      this.#hasLaidOut = true;
    }
    this.#draw(0);
    if (needsWake) {
      this.#wake();
    }
  }

  /** すべてのステップ・エッジ・仮ワイヤを即座に消去する． */
  clear(): void {
    if (this.#isDisposed) {
      return;
    }
    stopTask(this.#advance);
    stopTask(this.#draw);
    for (const element of [...this.#observedCounts.keys()]) {
      if (element !== this.#container) {
        this.#backdrop.observer.unobserve(element);
      }
    }
    this.#observedCounts.clear();
    this.#steps.length = 0;
    this.#stepEdges.length = 0;
    this.#edges.length = 0;
    this.#exitingEdges.length = 0;
    this.#preview = undefined;
    this.#step = 0;
    this.#stepProgress.jumpTo(0);
    this.#completion.cancel();
    this.#context.clearRect(0, 0, this.#width, this.#height);
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** すべての監視・描画ループ・Canvas を解放し，コンテナのスタイルを元に戻す． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#stopReducedMotionWatch();
    this.#observedCounts.clear();
    this.#steps.length = 0;
    this.#stepEdges.length = 0;
    this.#edges.length = 0;
    this.#exitingEdges.length = 0;
    this.#preview = undefined;
    this.#backdrop.remove();
  }

  #applySettings(settings: BridgeSettings): void {
    if (settings.fill !== undefined) {
      this.#fill = settings.fill;
    }
    if ("trackFill" in settings) {
      this.#trackFill = settings.trackFill;
    }
    if (settings.lineWidth !== undefined) {
      this.#lineWidth = positiveOr(settings.lineWidth, DEFAULT_LINE_WIDTH);
    }
    if (settings.meniscus !== undefined) {
      this.#meniscus = clampUnitOr(settings.meniscus, DEFAULT_MENISCUS);
    }
    if (settings.curvature !== undefined) {
      this.#curvature = clampUnitOr(settings.curvature, DEFAULT_CURVATURE);
    }
    if (settings.sag !== undefined) {
      this.#sag = clampUnitOr(settings.sag, DEFAULT_SAG);
    }
    if (settings.viscosity !== undefined) {
      this.#viscosity = clampUnitOr(settings.viscosity, DEFAULT_VISCOSITY);
    }
    if (settings.response !== undefined) {
      this.#response = positiveOr(settings.response, DEFAULT_RESPONSE);
    }
    if (settings.dampingRatio !== undefined) {
      this.#dampingRatio = positiveOr(settings.dampingRatio, DEFAULT_DAMPING_RATIO);
    }
    if (settings.port !== undefined) {
      this.#port = settings.port;
    }
    if (settings.respectReducedMotion !== undefined) {
      this.#respectsReducedMotion = settings.respectReducedMotion;
    }
  }

  #readStyle(): DrawStyleState {
    return {
      fill: this.#fill,
      trackFill: this.#trackFill,
      lineWidth: this.#lineWidth,
      meniscus: this.#meniscus,
      curvature: this.#curvature,
      sag: this.#sag,
      port: this.#port,
    };
  }

  #midResponse(): number {
    return this.#response * (MID_RESPONSE_BASE + this.#viscosity * MID_RESPONSE_VISCOSITY);
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  #settleForReducedMotion(): void {
    this.#stepProgress.jumpTo(this.#stepProgress.target);
    for (const group of [this.#stepEdges, this.#edges]) {
      for (const edge of group) {
        edge.reach.jumpTo(edge.reach.target);
        edge.progress.jumpTo(edge.progress.target);
        edge.midX.jumpTo(edge.midX.target);
        edge.midY.jumpTo(edge.midY.target);
        edge.pulses.length = 0;
      }
    }
    for (const oldEdge of this.#exitingEdges) {
      this.#unobserve(oldEdge.from);
      this.#unobserve(oldEdge.to);
    }
    this.#exitingEdges.length = 0;
    if (this.#preview) {
      if (this.#preview.exiting) {
        this.#unobserve(this.#preview.from);
        this.#preview = undefined;
      } else {
        this.#preview.reach.jumpTo(this.#preview.reach.target);
        this.#preview.midX.jumpTo(this.#preview.midX.target);
        this.#preview.midY.jumpTo(this.#preview.midY.target);
      }
    }
  }

  #observe(element: HTMLElement): void {
    if (element === this.#container) {
      return;
    }
    const count = this.#observedCounts.get(element) ?? 0;
    this.#observedCounts.set(element, count + 1);
    if (count === 0) {
      this.#backdrop.observer.observe(element);
    }
  }

  #unobserve(element: HTMLElement): void {
    if (element === this.#container) {
      return;
    }
    const count = this.#observedCounts.get(element);
    if (!count) {
      return;
    }
    if (count === 1) {
      this.#observedCounts.delete(element);
      this.#backdrop.observer.unobserve(element);
    } else {
      this.#observedCounts.set(element, count - 1);
    }
  }

  #retireEdge(edge: BridgeEdge, immediate: boolean): void {
    if (immediate) {
      this.#unobserve(edge.from);
      this.#unobserve(edge.to);
    } else {
      edge.reach.target = 0;
      this.#exitingEdges.push(edge);
    }
  }

  #retireUnmatched(
    previous: readonly BridgeEdge[],
    reused: ReadonlySet<BridgeEdge>,
    immediate: boolean,
  ): void {
    for (const oldEdge of previous) {
      if (!reused.has(oldEdge)) {
        this.#retireEdge(oldEdge, immediate);
      }
    }
  }

  #createEdge(
    id: string,
    from: HTMLElement,
    to: HTMLElement,
    options: BridgeEdgeOptions,
    targetProgress: number,
  ): BridgeEdge {
    this.#observe(from);
    this.#observe(to);
    const immediate = Boolean(options.immediate);
    const frame = measureFrame(this.#container);
    const geometry = buildElementCurve(
      from,
      to,
      frame,
      options.fromPort ?? this.#port,
      options.toPort ?? this.#port,
      clampUnitOr(options.curvature, this.#curvature),
      clampUnitOr(options.sag, this.#sag),
    );
    const baseSpring = { response: this.#response, dampingRatio: this.#dampingRatio, ...UNIT_REST };
    const reach = new SpringValue(immediate ? 1 : 0, baseSpring);
    reach.target = 1;
    const progress = new SpringValue(immediate ? targetProgress : 0, baseSpring);
    progress.target = targetProgress;
    const midSpring = { response: this.#midResponse(), dampingRatio: this.#dampingRatio, ...COORD_REST };
    return {
      id,
      from,
      to,
      fromPort: options.fromPort,
      toPort: options.toPort,
      lineWidth: options.lineWidth,
      curvature: options.curvature,
      sag: options.sag,
      reach,
      progress,
      midX: new SpringValue(geometry.gx, midSpring),
      midY: new SpringValue(geometry.gy, midSpring),
      pulses: [],
      gx: geometry.gx,
      gy: geometry.gy,
      lastCurve: geometry,
    };
  }

  #updateEdge(
    edge: BridgeEdge,
    spec: BridgeEdgeSpec,
    targetProgress: number,
    immediate: boolean,
  ): void {
    if (edge.from !== spec.from) {
      this.#unobserve(edge.from);
      this.#observe(spec.from);
      edge.from = spec.from;
    }
    if (edge.to !== spec.to) {
      this.#unobserve(edge.to);
      this.#observe(spec.to);
      edge.to = spec.to;
    }
    edge.fromPort = spec.fromPort;
    edge.toPort = spec.toPort;
    edge.lineWidth = spec.lineWidth;
    edge.curvature = spec.curvature;
    edge.sag = spec.sag;
    const frame = measureFrame(this.#container);
    const geometry = measureEdgeCurve(edge, frame, this.#readStyle());
    updateTubeTarget(edge, geometry, immediate);
    if (immediate) {
      edge.reach.jumpTo(1);
      edge.progress.jumpTo(targetProgress);
    } else {
      edge.reach.target = 1;
      edge.progress.target = targetProgress;
    }
  }

  #aimStep(isImmediate: boolean): void {
    if (isImmediate) {
      this.#stepProgress.jumpTo(this.#step);
    } else {
      this.#stepProgress.target = this.#step;
    }
    this.#commit(isImmediate);
  }

  /** 変えた行き先へ動かす．動きを伴わない指定（immediate）では，その場で描くだけにする． */
  #commit(isImmediate: boolean): void {
    if (!isImmediate) {
      this.#completion.beginIfMoving();
      if (!this.#isReduced()) {
        this.#wake();
        return;
      }
      this.#settleForReducedMotion();
    }
    this.#draw(0);
  }

  #hasArrived(): boolean {
    const isEdgeAtRest = (edge: BridgeEdge): boolean =>
      edge.reach.isAtRest() &&
      edge.progress.isAtRest() &&
      edge.midX.isAtRest() &&
      edge.midY.isAtRest();
    return (
      !this.#preview &&
      this.#exitingEdges.length === 0 &&
      this.#stepProgress.isAtRest() &&
      this.#stepEdges.every(isEdgeAtRest) &&
      this.#edges.every(isEdgeAtRest)
    );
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
    if (this.#isReduced()) {
      this.#settleForReducedMotion();
      startTask(this.#draw, "render");
      return false;
    }
    let isMoving = this.#stepProgress.step(deltaSeconds);
    for (const group of [this.#stepEdges, this.#edges]) {
      for (const edge of group) {
        isMoving = stepEdgeState(edge, deltaSeconds) || isMoving;
      }
    }
    for (let index = this.#exitingEdges.length - 1; index >= 0; index--) {
      const edge = this.#exitingEdges[index]!;
      const edgeMoving = stepEdgeState(edge, deltaSeconds);
      if (!edgeMoving && edge.reach.current <= HIDE_EPSILON) {
        this.#unobserve(edge.from);
        this.#unobserve(edge.to);
        this.#exitingEdges.splice(index, 1);
      } else {
        isMoving = edgeMoving || isMoving;
      }
    }
    if (this.#preview) {
      const previewMoving = stepTubeSprings(this.#preview, deltaSeconds);
      if (this.#preview.exiting && !previewMoving && this.#preview.reach.current <= HIDE_EPSILON) {
        this.#unobserve(this.#preview.from);
        this.#preview = undefined;
      } else {
        isMoving = previewMoving || isMoving;
      }
    }
    startTask(this.#draw, "render");
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed || this.#width <= 0 || this.#height <= 0) {
      return false;
    }
    const ratio = readPixelRatio();
    if (ratio !== this.#pixelRatio) {
      this.#pixelRatio = ratio;
      this.#canvas.width = Math.round(this.#width * ratio);
      this.#canvas.height = Math.round(this.#height * ratio);
      this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    this.#context.clearRect(0, 0, this.#width, this.#height);
    const frame = measureFrame(this.#container);
    const style = this.#readStyle();
    const isReduced = this.#isReduced();

    for (let index = 0; index < this.#stepEdges.length; index++) {
      const progress = clamp01(this.#stepProgress.current - index);
      drawBridgeEdge(this.#context, this.#buffers, this.#stepEdges[index]!, frame, progress, style, isReduced);
    }
    for (const group of [this.#edges, this.#exitingEdges]) {
      for (const edge of group) {
        drawBridgeEdge(this.#context, this.#buffers, edge, frame, clamp01(edge.progress.current), style, isReduced);
      }
    }
    if (this.#preview) {
      const reach = clamp01(this.#preview.reach.current);
      if (reach > HIDE_EPSILON) {
        const geometry = measurePreviewCurve(this.#preview, frame, style);
        const lineWidth = positiveOr(this.#preview.lineWidth, style.lineWidth);
        drawTubeEnvelope(
          this.#context,
          this.#buffers,
          geometry,
          this.#preview,
          reach,
          style.meniscus,
          lineWidth,
          [],
          false,
          isReduced,
          style.fill,
        );
      }
    }
    return false;
  };
}

/**
 * container の背面に，要素間を毛管液橋（capillary bridge）でつなぐ描画インスタンスを作成する．
 * @param container 液橋Canvasを配置する親要素．
 * @param options ステップ配列・初期エッジ・色・線幅・曲率などの設定．
 * @returns 接続・ステップ進行・パルス制御と破棄を行う Bridge インスタンス．
 */
export function createBridge(container: HTMLElement, options: BridgeOptions = {}): Bridge {
  return new Bridge(container, options);
}
