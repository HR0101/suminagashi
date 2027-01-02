// スクロールに連動して波打つセクション区切り，メニスカス進捗波，墨流しマーブル背景，
// 両端オーバースクロール液面を背面 Canvas に描く．静止時は共有描画ループを完全に停止する．

import { placeBackdrop, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { notifyListeners, startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";

/** うねりの表現スタイル． */
export type SwellStyle = "divider" | "meniscus" | "marble" | "overscroll";

/** 波面またはオーバースクロールの基準辺． */
export type SwellEdge = "top" | "bottom" | "left" | "right" | "both";

/** edge が "both" のときに使うスクロール軸． */
export type SwellAxis = "x" | "y";

/** 液体の塗り．文字列・グラデーション・パターンを指定できる． */
export type SwellFill = string | CanvasGradient | CanvasPattern;

/** スクロールと wheel を自動購読する対象．null で手動制御のみになる． */
export type SwellSource = HTMLElement | Window | "window" | "self" | null;

/** 更新リスナーへ渡す現在状態． */
export interface SwellState {
  readonly progress: number;
  readonly overscroll: number;
  readonly velocity: number;
}

/** 状態変化ごとに現在値を受け取るコールバック． */
export type SwellListener = (state: Readonly<SwellState>) => void;

/** 初期化後にも configure() で変更できる見た目と物理の設定． */
export interface SwellSettings {
  /** 液体の塗りまたは層ごとの塗り配列．既定は "#14181c"． */
  fill?: SwellFill | readonly SwellFill[] | undefined;
  /** 波の基本高さ（px）．既定は 16． */
  amplitude?: number | undefined;
  /** 表面の張り（0〜1）．高いほど広い範囲で張る．既定は 0.5． */
  tension?: number | undefined;
  /** 壁際の毛細管メニスカス強さ（0〜1）．meniscus 既定は 0.6，他は 0． */
  meniscus?: number | undefined;
  /** 墨流し位相歪み（0〜1）．marble 既定は 0.6，他は 0.25． */
  warp?: number | undefined;
  /** 静止中の環境揺らぎ（0〜1）．既定は 0（完全停止）． */
  sway?: number | undefined;
  /** スクロール入力に対する感度．既定は 1． */
  sensitivity?: number | undefined;
  /** 水位・境界追従のばね応答時間（秒）．既定は 0.45． */
  response?: number | undefined;
  /** 減衰比．既定は 0.78． */
  dampingRatio?: number | undefined;
  /** OS の「視差効果を減らす」設定に従い，波・傾き・揺らぎを省くか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

/** createSwell / Swell 生成時の初期設定． */
export interface SwellOptions extends SwellSettings {
  /** 表現スタイル．既定は "divider"． */
  style?: SwellStyle | undefined;
  /** 基準辺．overscroll 既定は "both"，他は "bottom"． */
  edge?: SwellEdge | undefined;
  /** edge が "both" のときの軸．既定は "y"． */
  axis?: SwellAxis | undefined;
  /** 自動購読するスクロール源．overscroll 既定は "self"，他は "window"． */
  source?: SwellSource | undefined;
  /** 初期進捗割合（0〜1）． */
  progress?: number | undefined;
  /** 描画層数（1〜6）．marble 既定は 3，他は fill 配列長または 1． */
  layers?: number | undefined;
}

type ActiveEdge = "top" | "bottom" | "left" | "right";

interface ScrollMetrics {
  readonly pos: number;
  readonly maxScroll: number;
}

interface DrawParams {
  readonly style: SwellStyle;
  readonly across: number;
  readonly along: number;
  readonly amplitude: number;
  readonly tension: number;
  readonly meniscus: number;
  readonly warp: number;
  readonly sway: number;
  readonly level: number;
  readonly phase: number;
  readonly tilt: number;
  readonly activity: number;
  readonly overscrollMag: number;
  readonly pullPlace: number;
  readonly elapsed: number;
  readonly waves: readonly SpringValue[];
  readonly layerCount: number;
  readonly fills: readonly SwellFill[];
  readonly topBuffer: Float64Array;
  readonly bottomBuffer: Float64Array;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_STYLE: SwellStyle = "divider";
const DEFAULT_AMPLITUDE = 16;
const DEFAULT_TENSION = 0.5;
const DEFAULT_MENISCUS = 0.6;
const DEFAULT_MARBLE_WARP = 0.6;
const DEFAULT_WARP = 0.25;
const DEFAULT_SENSITIVITY = 1;
const DEFAULT_RESPONSE = 0.45;
const DEFAULT_DAMPING_RATIO = 0.78;
const DEFAULT_DIVIDER_PROGRESS = 0.5;
const DEFAULT_MARBLE_LAYERS = 3;
const MAX_LAYERS = 6;
const MAX_PIXEL_RATIO = 2;
const SEGMENT_COUNT = 28;
const WAVE_MODES = 4;
const OVERSCAN = 1;
const HIDE_EPSILON = 0.05;
const PHASE_PER_PX = 0.04;
const WARP_SHIFT = 0.08;
const WARP_PHASE_SCALE = 0.35;
const MENISCUS_LAMBDA = 0.06;
const WAVE_BASE_SPEED = 360;
const SCROLL_WAVE_GAIN = 2.6;
const TILT_IMPULSE = 1.4;
const MAX_TILT_VELOCITY = 280;
const ACTIVITY_PER_PX = 0.0045;
const WHEEL_OVERSCROLL_GAIN = 9;
const COLLISION_OVERSCROLL_GAIN = 6.5;
const MAX_OVERSCROLL_IMPULSE = 2200;
const MAX_OVERSCROLL_PX = 140;
const PULL_MIN_SIGMA = 0.16;
const PULL_MAX_SIGMA = 0.44;
const BOUNDARY_EPSILON = 0.5;
const MARBLE_WIDTH_FACTOR = 0.16;
const SWAY_SPEED = 2.1;

const LEVEL_SPRING = {
  response: DEFAULT_RESPONSE,
  dampingRatio: DEFAULT_DAMPING_RATIO,
  restDistance: 0.0005,
  restSpeed: 0.005,
};
const PHASE_SPRING = { response: 0.38, dampingRatio: 0.92, restDistance: 0.002, restSpeed: 0.02 };
const TILT_SPRING = { response: 0.55, dampingRatio: 0.44, restDistance: 0.1, restSpeed: 1 };
const ACTIVITY_SPRING = { response: 0.5, dampingRatio: 1, restDistance: 0.002, restSpeed: 0.01 };
const OVERSCROLL_SPRING = { response: 0.38, dampingRatio: 1, restDistance: 0.2, restSpeed: 2 };
const PLACE_SPRING = { response: 0.25, dampingRatio: 0.9, restDistance: 0.002, restSpeed: 0.02 };
const WAVE_REST = { restDistance: 0.15, restSpeed: 1.5 };

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} には有限の数値を指定してください（受け取った値: ${value}）`);
  }
}

function clampUnit(value: number, label: string): number {
  assertFinite(value, label);
  return Math.min(Math.max(value, 0), 1);
}

function nonNegativeFinite(value: number, label: string): number {
  assertFinite(value, label);
  return Math.max(value, 0);
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function clampMagnitude(value: number, limit: number): number {
  return Math.min(Math.max(value, -limit), limit);
}

function normalizeFills(fill: SwellFill | readonly SwellFill[] | undefined): readonly SwellFill[] {
  if (fill === undefined) {
    return [DEFAULT_FILL];
  }
  if (Array.isArray(fill)) {
    return fill.length > 0 ? [...fill] : [DEFAULT_FILL];
  }
  return [fill as SwellFill];
}

function readPixelRatio(): number {
  const ratio =
    typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
      ? devicePixelRatio
      : 1;
  return Math.min(Math.max(ratio, 1), MAX_PIXEL_RATIO);
}

/** スクロール量を 0〜max に収める．端を越えて引かれている間も，中身の長さを変えないため． */
function clampOffset(offset: number, max: number): number {
  return Number.isFinite(offset) ? Math.min(Math.max(offset, 0), Math.max(max, 0)) : 0;
}

/** 合わせるスクロールを決める．省かれたときは，スタイルごとの既定の対象にする． */
function resolveSourceTarget(
  container: HTMLElement,
  style: SwellStyle,
  spec: SwellSource = style === "overscroll" ? "self" : "window",
): HTMLElement | Window | null {
  if (spec === null) {
    return null;
  }
  if (spec === "self") {
    return container;
  }
  if (spec === "window") {
    return typeof window !== "undefined" ? window : null;
  }
  return spec;
}

function readScrollMetrics(target: HTMLElement | Window, axis: SwellAxis): ScrollMetrics | null {
  const isWin = typeof window !== "undefined" && target === window;
  const doc = typeof document !== "undefined" ? document.documentElement : undefined;
  const box = isWin ? doc : (target as HTMLElement);
  const pos = isWin
    ? (axis === "x" ? (target as Window).scrollX : (target as Window).scrollY) ??
      (axis === "x" ? box?.scrollLeft : box?.scrollTop)
    : axis === "x"
      ? (target as HTMLElement).scrollLeft
      : (target as HTMLElement).scrollTop;
  if (typeof pos !== "number" || !Number.isFinite(pos)) {
    return null;
  }
  const scrollSize = (axis === "x" ? box?.scrollWidth : box?.scrollHeight) ?? 0;
  const fallbackClient = isWin
    ? (axis === "x" ? (target as Window).innerWidth : (target as Window).innerHeight) ?? 0
    : 0;
  const clientSize = (axis === "x" ? box?.clientWidth : box?.clientHeight) ?? fallbackClient;
  const maxScroll =
    Number.isFinite(scrollSize) && Number.isFinite(clientSize)
      ? Math.max(scrollSize - clientSize, 0)
      : 0;
  return { pos, maxScroll };
}

function applyEdgeTransform(
  context: CanvasRenderingContext2D,
  edge: ActiveEdge,
  ratio: number,
  width: number,
  height: number,
): void {
  if (edge === "left") {
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  } else if (edge === "right") {
    context.setTransform(-ratio, 0, 0, ratio, width * ratio, 0);
  } else if (edge === "top") {
    context.setTransform(0, ratio, ratio, 0, 0, 0);
  } else {
    context.setTransform(0, -ratio, ratio, 0, 0, height * ratio);
  }
}

/** 中心差分で各サンプル点の区間接線傾きを求める． */
function computeSlopes(xs: Float64Array): Float64Array {
  const last = xs.length - 1;
  const slopes = new Float64Array(xs.length);
  if (last <= 0) {
    return slopes;
  }
  slopes[0] = xs[1]! - xs[0]!;
  for (let i = 1; i < last; i++) {
    slopes[i] = (xs[i + 1]! - xs[i - 1]!) / 2;
  }
  slopes[last] = xs[last]! - xs[last - 1]!;
  return slopes;
}

/** Hermite 補間を 3 次ベジェ曲線として正方向または逆方向へ辿る． */
function traceHermiteCurve(
  context: CanvasRenderingContext2D,
  xs: Float64Array,
  slopes: Float64Array,
  step: number,
  reverse: boolean,
): void {
  const dir = reverse ? -1 : 1;
  const start = reverse ? SEGMENT_COUNT - 1 : 1;
  const end = reverse ? -1 : SEGMENT_COUNT + 1;
  for (let index = start; index !== end; index += dir) {
    const prev = index - dir;
    const nextY = index * step;
    context.bezierCurveTo(
      xs[prev]! + (dir * slopes[prev]!) / 3,
      nextY - (dir * step * 2) / 3,
      xs[index]! - (dir * slopes[index]!) / 3,
      nextY - (dir * step) / 3,
      xs[index]!,
      nextY,
    );
  }
}

function traceClosedRegion(context: CanvasRenderingContext2D, xs: Float64Array, along: number): void {
  const slopes = computeSlopes(xs);
  const step = along / SEGMENT_COUNT;
  context.beginPath();
  context.moveTo(-OVERSCAN, 0);
  context.lineTo(xs[0]!, 0);
  traceHermiteCurve(context, xs, slopes, step, false);
  context.lineTo(-OVERSCAN, along);
  context.closePath();
}

function traceMarbleRibbon(
  context: CanvasRenderingContext2D,
  topXs: Float64Array,
  bottomXs: Float64Array,
  along: number,
): void {
  const topSlopes = computeSlopes(topXs);
  const bottomSlopes = computeSlopes(bottomXs);
  const step = along / SEGMENT_COUNT;
  context.beginPath();
  context.moveTo(topXs[0]!, 0);
  traceHermiteCurve(context, topXs, topSlopes, step, false);
  context.lineTo(bottomXs[SEGMENT_COUNT]!, along);
  traceHermiteCurve(context, bottomXs, bottomSlopes, step, true);
  context.closePath();
}

function paintLayerFill(
  context: CanvasRenderingContext2D,
  fills: readonly SwellFill[],
  layerCount: number,
  layerIndex: number,
  style: SwellStyle,
  drawShape: () => void,
): void {
  const stepped = fills.length === 1 && layerCount > 1;
  if (stepped) {
    const ratio = layerIndex / (layerCount - 1);
    context.save();
    context.globalAlpha = style === "marble" ? 0.22 + ratio * 0.46 : 0.28 + ratio * 0.72;
  }
  context.fillStyle = fills[layerIndex % fills.length]!;
  drawShape();
  if (stepped) {
    context.restore();
  }
}

function sampleSharedOffsets(
  u: number,
  wu: number,
  p: DrawParams,
  layerIndex: number,
  sigma: number,
  capillaryPeak: number,
  waveScale: number,
  swayFreq: number,
): { sway: number; capillary: number; bulge: number; standing: number } {
  const sway =
    p.sway > 0
      ? p.amplitude *
        0.5 *
        p.sway *
        Math.sin(2 * Math.PI * wu * swayFreq + p.elapsed * SWAY_SPEED + layerIndex)
      : 0;
  const capillary =
    capillaryPeak > 0
      ? capillaryPeak * (Math.exp(-u / MENISCUS_LAMBDA) + Math.exp(-(1 - u) / MENISCUS_LAMBDA))
      : 0;
  const diff = u - p.pullPlace;
  const bulge =
    Math.abs(p.overscrollMag) > HIDE_EPSILON
      ? Math.exp(-(diff * diff) / (sigma * sigma))
      : 0;
  let standing = 0;
  for (let order = 0; order < p.waves.length; order++) {
    standing += p.waves[order]!.current * waveScale * Math.cos((order + 1) * Math.PI * u);
  }
  return { sway, capillary, bulge, standing };
}

function renderAreaStyle(context: CanvasRenderingContext2D, p: DrawParams, isReduced: boolean): void {
  const base = p.level * p.across;
  const hasWave = !isReduced && p.waves.some((wave) => Math.abs(wave.current) > HIDE_EPSILON);
  if (base <= HIDE_EPSILON && Math.abs(p.overscrollMag) <= HIDE_EPSILON && !hasWave) {
    return;
  }

  if (isReduced) {
    const staticDepth = Math.min(Math.max(base + Math.max(p.overscrollMag, 0), 0), p.across);
    if (staticDepth <= HIDE_EPSILON) {
      return;
    }
    for (let layerIndex = 0; layerIndex < p.layerCount; layerIndex++) {
      const stagger =
        p.layerCount > 1
          ? (p.layerCount - 1 - layerIndex) * Math.min(p.amplitude * 0.45, p.across * 0.08)
          : 0;
      paintLayerFill(context, p.fills, p.layerCount, layerIndex, p.style, () => {
        context.fillRect(0, 0, Math.min(staticDepth + stagger, p.across), p.along);
      });
    }
    return;
  }

  const sigma = PULL_MIN_SIGMA + p.tension * (PULL_MAX_SIGMA - PULL_MIN_SIGMA);
  const levelFade = p.style === "meniscus" ? Math.min(p.level / 0.02, 1) : 1;
  const capillaryPeak = p.meniscus * Math.min(p.amplitude * 0.9, p.across * 0.25) * levelFade;

  for (let layerIndex = 0; layerIndex < p.layerCount; layerIndex++) {
    const stagger =
      p.layerCount > 1
        ? (p.layerCount - 1 - layerIndex) * Math.min(p.amplitude * 0.45, p.across * 0.08)
        : 0;
    const layerPhase = p.phase + layerIndex * 1.15;

    for (let index = 0; index <= SEGMENT_COUNT; index++) {
      const u = index / SEGMENT_COUNT;
      const wu =
        u + p.warp * WARP_SHIFT * Math.sin(2 * Math.PI * u + layerPhase * WARP_PHASE_SCALE);
      const shared = sampleSharedOffsets(
        u,
        wu,
        p,
        layerIndex,
        sigma,
        capillaryPeak,
        1,
        1.8,
      );
      let x = base + stagger + shared.sway + shared.capillary + shared.standing + p.tilt * (u - 0.5);
      if (p.style === "divider") {
        const restScale = 0.4 + 0.6 * p.activity + 0.5 * p.sway;
        x += p.amplitude * restScale * Math.sin(2 * Math.PI * wu + layerPhase * 0.7);
      } else if (p.style === "meniscus") {
        x += p.amplitude * 0.45 * p.activity * Math.sin(2 * Math.PI * wu * 1.5 + layerPhase);
      }
      if (Math.abs(p.overscrollMag) > HIDE_EPSILON) {
        x += p.overscrollMag * (0.22 + 0.78 * shared.bulge);
      }
      p.topBuffer[index] = Math.min(Math.max(x, 0), p.across + OVERSCAN);
    }

    traceClosedRegion(context, p.topBuffer, p.along);
    paintLayerFill(context, p.fills, p.layerCount, layerIndex, p.style, () => context.fill());
  }
}

function renderMarbleStyle(context: CanvasRenderingContext2D, p: DrawParams, isReduced: boolean): void {
  const baseHalfWidth = Math.max(
    p.amplitude * 1.15,
    (p.across * MARBLE_WIDTH_FACTOR) / Math.sqrt(p.layerCount),
  );
  const sigma = PULL_MIN_SIGMA + p.tension * (PULL_MAX_SIGMA - PULL_MIN_SIGMA);
  const capillaryPeak = p.meniscus * Math.min(p.amplitude * 0.75, p.across * 0.18);

  for (let layerIndex = 0; layerIndex < p.layerCount; layerIndex++) {
    const bandCenter =
      ((layerIndex + 0.5) / p.layerCount) * p.across +
      (p.level - 0.5) * p.across * 0.28 * (0.6 + layerIndex * 0.2);

    if (isReduced) {
      paintLayerFill(context, p.fills, p.layerCount, layerIndex, p.style, () => {
        context.fillRect(
          Math.max(bandCenter - baseHalfWidth, 0),
          0,
          Math.min(baseHalfWidth * 2, p.across),
          p.along,
        );
      });
      continue;
    }

    const layerPhase = p.phase * (0.65 + layerIndex * 0.25) + layerIndex * 1.35;
    for (let index = 0; index <= SEGMENT_COUNT; index++) {
      const u = index / SEGMENT_COUNT;
      const wu =
        u + p.warp * WARP_SHIFT * Math.sin(2 * Math.PI * u + layerPhase * WARP_PHASE_SCALE);
      const shared = sampleSharedOffsets(
        u,
        wu,
        p,
        layerIndex,
        sigma,
        capillaryPeak,
        0.45,
        1.6,
      );
      const center =
        bandCenter +
        p.amplitude *
          (1.1 + layerIndex * 0.25) *
          Math.sin(2 * Math.PI * wu * (1 + layerIndex * 0.3) + layerPhase * 0.6) +
        shared.sway +
        p.tilt * 0.4 * (u - 0.5) +
        p.overscrollMag * 0.5 * shared.bulge +
        shared.standing;
      const mod =
        1 +
        p.warp * 0.45 * Math.cos(2 * Math.PI * wu * 1.5 - layerPhase * 0.25 + layerIndex) +
        p.activity * 0.25 * Math.sin(4 * Math.PI * u + layerPhase);
      const halfWidth = Math.max(baseHalfWidth * mod + shared.capillary, 2);

      p.topBuffer[index] = center - halfWidth;
      p.bottomBuffer[index] = center + halfWidth;
    }

    traceMarbleRibbon(context, p.topBuffer, p.bottomBuffer, p.along);
    paintLayerFill(context, p.fills, p.layerCount, layerIndex, p.style, () => context.fill());
  }
}

/**
 * スクロール連動の波形区切り・メニスカス進捗・墨流し背景・オーバースクロール液面を描画する．
 */
export class Swell {
  readonly #container: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #backdrop: Backdrop;
  readonly #visibility: IntersectionObserver | undefined;
  readonly #stopReducedMotionWatch: () => void;
  readonly #style: SwellStyle;
  readonly #edge: SwellEdge;
  readonly #axis: SwellAxis;
  #source: HTMLElement | Window | null;
  /** 自分自身がスクロールする要素かどうか．一度でもスクロール源になった要素は，そうとみなす． */
  #isSelfScrolling = false;
  readonly #explicitLayers: number | undefined;
  readonly #level: SpringValue;
  readonly #phase: SpringValue;
  readonly #tilt: SpringValue;
  readonly #activity: SpringValue;
  readonly #overscroll: SpringValue;
  readonly #pullPlace: SpringValue;
  readonly #waves: SpringValue[];
  readonly #listeners = new Set<SwellListener>();
  readonly #completion = new Completion(
    () => this.#level.isAtRest() && this.#overscroll.isAtRest(),
    () => this.#waves.some((wave) => !wave.isAtRest()),
  );
  readonly #topBuffer = new Float64Array(SEGMENT_COUNT + 1);
  readonly #bottomBuffer = new Float64Array(SEGMENT_COUNT + 1);

  #fills: readonly SwellFill[] = [DEFAULT_FILL];
  #layerCount = 1;
  #amplitude = DEFAULT_AMPLITUDE;
  #tension = DEFAULT_TENSION;
  #meniscus = 0;
  #warp = DEFAULT_WARP;
  #sway = 0;
  #sensitivity = DEFAULT_SENSITIVITY;
  #response = DEFAULT_RESPONSE;
  #dampingRatio = DEFAULT_DAMPING_RATIO;
  #respectsReducedMotion = true;

  #isPulling = false;
  #pinnedTransform = "";
  #isVisible = true;
  #isDisposed = false;
  #lastEdgeSign: 1 | -1 = 1;
  #lastScrollPos = 0;
  #lastDeltaPx = 0;
  #elapsedSeconds = 0;
  #width = 0;
  #height = 0;
  #across = 0;
  #along = 0;
  #pixelRatio = 0;

  constructor(container: HTMLElement, options: SwellOptions = {}) {
    const style = options.style ?? DEFAULT_STYLE;
    const edge = options.edge ?? (style === "overscroll" ? "both" : "bottom");
    const axis =
      options.axis ??
      (style === "overscroll" && (edge === "left" || edge === "right") ? "x" : "y");
    const source = resolveSourceTarget(container, style, options.source);

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas 2D を利用できないため，うねりエフェクトを描けません");
    }

    this.#container = container;
    this.#canvas = canvas;
    this.#context = context;
    this.#style = style;
    this.#edge = edge;
    this.#axis = axis;
    this.#source = source;
    this.#meniscus = style === "meniscus" ? DEFAULT_MENISCUS : 0;
    this.#warp = style === "marble" ? DEFAULT_MARBLE_WARP : DEFAULT_WARP;
    this.#explicitLayers =
      options.layers !== undefined
        ? Math.min(Math.max(Math.round(nonNegativeFinite(options.layers, "layers")), 1), MAX_LAYERS)
        : undefined;

    const initialProgress = this.#resolveInitialProgress(options.progress);
    this.#level = new SpringValue(initialProgress, LEVEL_SPRING);
    this.#phase = new SpringValue(0, PHASE_SPRING);
    this.#tilt = new SpringValue(0, TILT_SPRING);
    this.#activity = new SpringValue(0, ACTIVITY_SPRING);
    this.#overscroll = new SpringValue(0, OVERSCROLL_SPRING);
    this.#pullPlace = new SpringValue(0.5, PLACE_SPRING);
    this.#waves = Array.from(
      { length: WAVE_MODES },
      (_, order) =>
        new SpringValue(0, {
          response: 0.44 - order * 0.045,
          dampingRatio: 0.28 + order * 0.04,
          ...WAVE_REST,
        }),
    );

    this.configure(options);
    this.#backdrop = placeBackdrop(container, canvas, () => this.#fit());
    canvas.style.borderRadius = "inherit";
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#handleMotionPreferenceChange());

    if (typeof IntersectionObserver === "function") {
      this.#visibility = new IntersectionObserver((entries) => {
        this.#isVisible = entries.at(-1)?.isIntersecting ?? true;
        // 見えていない間は描いていないため，戻ってきたらすぐに今の状態を描く．
        // ばねが動いている間は見えなくてもループが続くので，起こすのは揺らし続けるときだけでよい．
        this.#draw(0);
        this.#resumeSway();
      });
      this.#visibility.observe(container);
    }

    this.#bindSource();
    this.#watchSelfScroll();
    this.#fit();
    this.#resumeSway();
  }

  /** 現在の進捗・境界割合（0〜1）． */
  get progress(): number {
    return Math.min(Math.max(this.#level.current, 0), 1);
  }

  /** 現在のオーバースクロール変位（px）． */
  get overscroll(): number {
    return this.#overscroll.current;
  }

  /**
   * 進捗または境界割合を目標値へばね追従させる．
   * @param progress 目標割合（0〜1）．
   */
  to(progress: number): void {
    if (this.#isDisposed) {
      return;
    }
    const clamped = clampUnit(progress, "progress");
    if (this.#isReduced()) {
      // 同じ値を渡されるたびに描き直したり，引いている途中の状態を消したりしない．
      if (this.#level.current !== clamped || this.#level.target !== clamped) {
        this.#completion.begin();
        this.set(clamped);
      }
      return;
    }
    const delta = clamped - this.#level.target;
    // 同じ割合を渡されるたびに起こすと，通知の中から呼ばれたときに止まらなくなる．
    if (delta === 0) {
      return;
    }
    this.#level.target = clamped;
    this.#completion.begin();
    this.#injectWave(0.5, delta * WAVE_BASE_SPEED * 0.7);
    this.#wake();
  }

  /** 動きを伴わずに進捗または境界割合を即時設定する． */
  set(progress: number): void {
    if (this.#isDisposed) {
      return;
    }
    const clamped = clampUnit(progress, "progress");
    this.#isPulling = false;
    this.#completion.release();
    this.#level.jumpTo(clamped);
    this.#tilt.jumpTo(0);
    this.#activity.jumpTo(0);
    this.#overscroll.jumpTo(0);
    for (const wave of this.#waves) {
      wave.jumpTo(0);
    }
    this.#draw(0);
    this.#notify();
  }

  /**
   * スクロール変位（px）と任意の絶対進捗割合（0〜1）を伝える．
   * 非有限値は例外を投げずに安全無視する．
   */
  scroll(deltaPx: number, progress?: number): void {
    this.#applyScroll(deltaPx, progress, false);
  }

  /**
   * 辺の一部を引いてたわませる．release() で弾性的に戻り波打つ．
   * @param amountPx 内側へ引く量（px）．edge が "both" のときは負値で終端側を引く．
   * @param place 辺に沿った位置（0〜1）．既定は中央（0.5）．
   */
  pull(amountPx: number, place = 0.5): void {
    if (this.#isDisposed) {
      return;
    }
    assertFinite(amountPx, "amountPx");
    const safePlace = clampUnit(place, "place");
    this.#isPulling = true;
    this.#completion.hold();
    const nextOverscroll = this.#edge === "both" ? amountPx : Math.max(amountPx, 0);
    if (nextOverscroll !== 0) {
      this.#lastEdgeSign = nextOverscroll > 0 ? 1 : -1;
    }
    this.#overscroll.jumpTo(nextOverscroll);
    this.#pullPlace.jumpTo(safePlace);
    this.#draw(0);
    this.#notify();
  }

  /** pull() で引いた液面を離し，表面張力で波打ちながら戻す． */
  release(): void {
    if (this.#isDisposed || !this.#isPulling) {
      return;
    }
    this.#isPulling = false;
    this.#completion.release();
    this.#completion.begin(true);
    const amount = this.#overscroll.current;
    const place = this.#pullPlace.current;
    this.#overscroll.target = 0;
    if (this.#isReduced()) {
      this.#overscroll.jumpTo(0);
      this.#draw(0);
      this.#notify();
      return;
    }
    if (Math.abs(amount) > 0) {
      this.#injectWave(place, -Math.abs(amount) * 4);
    }
    this.#wake();
  }

  /**
   * 液面に局所的な表面波インパルスを与える．
   * @param strength 波の強さ．既定は 1．
   * @param place 辺に沿った位置（0〜1）．省略時はランダム．
   */
  push(strength = 1, place = Math.random()): void {
    if (this.#isDisposed) {
      return;
    }
    assertFinite(strength, "strength");
    const safePlace = clampUnit(place, "place");
    if (this.#isReduced()) {
      return;
    }
    this.#injectWave(safePlace, strength * WAVE_BASE_SPEED);
    this.#completion.begin(true);
    this.#wake();
  }

  /** 塗り・波高・張り・感度などの設定を更新する． */
  configure(settings: SwellSettings): void {
    if (this.#isDisposed) {
      return;
    }
    const wasReduced = this.#isReduced();
    if (settings.fill !== undefined) {
      this.#fills = normalizeFills(settings.fill);
    }
    if (settings.amplitude !== undefined) {
      this.#amplitude = nonNegativeFinite(settings.amplitude, "amplitude");
    }
    if (settings.tension !== undefined) {
      this.#tension = clampUnit(settings.tension, "tension");
    }
    if (settings.meniscus !== undefined) {
      this.#meniscus = clampUnit(settings.meniscus, "meniscus");
    }
    if (settings.warp !== undefined) {
      this.#warp = clampUnit(settings.warp, "warp");
    }
    if (settings.sway !== undefined) {
      this.#sway = clampUnit(settings.sway, "sway");
    }
    if (settings.sensitivity !== undefined) {
      this.#sensitivity = nonNegativeFinite(settings.sensitivity, "sensitivity");
    }
    if (settings.response !== undefined) {
      this.#response = positiveOr(settings.response, DEFAULT_RESPONSE);
    }
    if (settings.dampingRatio !== undefined) {
      this.#dampingRatio = positiveOr(settings.dampingRatio, DEFAULT_DAMPING_RATIO);
    }
    if (settings.respectReducedMotion !== undefined) {
      this.#respectsReducedMotion = settings.respectReducedMotion;
    }

    this.#layerCount = this.#resolveLayerCount();
    this.#level.setSpring({ response: this.#response, dampingRatio: this.#dampingRatio });
    this.#updateWaveSprings();

    if (this.#isReduced()) {
      this.#applyReducedTransition(!wasReduced);
      return;
    }

    this.#draw(0);
    this.#resumeSway();
  }

  /** コンテナの大きさとスクロール源の状態を再計測して再描画する． */
  refresh(): void {
    if (this.#isDisposed) {
      return;
    }
    if (this.#source) {
      const metrics = readScrollMetrics(this.#source, this.#axis);
      if (metrics) {
        this.#lastScrollPos = metrics.pos;
      }
    }
    this.#fit(true);
  }

  /**
   * 連動するスクロール源を替え，進捗を表すスタイルでは今のスクロール位置に合わせる．
   * null を渡すと，スクロールに反応しなくなる．
   */
  setSource(source?: SwellSource): void {
    if (this.#isDisposed) {
      return;
    }
    const next = resolveSourceTarget(this.#container, this.#style, source);
    if (next !== this.#source) {
      this.#unbindSource();
      this.#source = next;
      this.#bindSource();
      this.#watchSelfScroll();
      this.#pinCanvas();
    }
    const progress = this.#readSourceProgress();
    if (progress !== undefined) {
      this.to(progress);
    }
  }

  /** 動作中に進捗・オーバースクロール・速度を受け取るリスナーを登録する． */
  onUpdate(listener: SwellListener): () => void {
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

  /** 描画とすべてのイベント購読を解放し，コンテナのスタイルを元に戻す． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#unbindSource();
    if (this.#isSelfScrolling) {
      this.#container.removeEventListener("scroll", this.#handleSelfScroll);
    }
    this.#stopReducedMotionWatch();
    this.#visibility?.disconnect();
    this.#backdrop.remove();
    this.#listeners.clear();
  }

  #resolveInitialProgress(explicitProgress: number | undefined): number {
    if (explicitProgress !== undefined) {
      return clampUnit(explicitProgress, "progress");
    }
    const isBoundary = this.#style === "divider" || this.#style === "marble";
    return this.#readSourceProgress() ?? (isBoundary ? DEFAULT_DIVIDER_PROGRESS : 0);
  }

  /** スクロール位置を表す割合．位置を表さないスタイルや，スクロールできない場合は undefined． */
  #readSourceProgress(): number | undefined {
    if (this.#style !== "meniscus" || !this.#source) {
      return undefined;
    }
    const metrics = readScrollMetrics(this.#source, this.#axis);
    return metrics && metrics.maxScroll > 0
      ? Math.min(Math.max(metrics.pos / metrics.maxScroll, 0), 1)
      : undefined;
  }

  #resolveLayerCount(): number {
    if (this.#explicitLayers !== undefined) {
      return this.#explicitLayers;
    }
    if (this.#style === "marble") {
      return this.#fills.length > 1
        ? Math.min(this.#fills.length, MAX_LAYERS)
        : DEFAULT_MARBLE_LAYERS;
    }
    return Math.min(this.#fills.length, MAX_LAYERS);
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  #updateWaveSprings(): void {
    const tensionFactor = 1.25 - this.#tension * 0.45;
    this.#waves.forEach((wave, order) => {
      wave.setSpring({
        response: (0.44 - order * 0.045) * tensionFactor,
        dampingRatio: 0.28 + order * 0.04,
      });
    });
  }

  #injectWave(place: number, speed: number): void {
    const sigma = PULL_MIN_SIGMA + this.#tension * (PULL_MAX_SIGMA - PULL_MIN_SIGMA);
    this.#waves.forEach((wave, order) => {
      const mode = order + 1;
      const weight = 1 / (mode * (1 + sigma * order));
      wave.velocity += speed * weight * Math.cos(mode * Math.PI * place);
    });
  }

  #applyScroll(deltaPx: number, progress: number | undefined, fromDomEvent: boolean): void {
    if (
      this.#isDisposed ||
      !Number.isFinite(deltaPx) ||
      (progress !== undefined && !Number.isFinite(progress))
    ) {
      return;
    }
    const clampedProgress =
      progress !== undefined ? Math.min(Math.max(progress, 0), 1) : undefined;

    if (this.#style === "overscroll") {
      if (
        !fromDomEvent &&
        !this.#isPulling &&
        !this.#isReduced() &&
        clampedProgress !== undefined
      ) {
        const scaled = Math.abs(deltaPx * this.#sensitivity);
        if (clampedProgress <= 0 && deltaPx < 0) {
          this.#impulseOverscroll(true, scaled * COLLISION_OVERSCROLL_GAIN);
          this.#wake();
        } else if (clampedProgress >= 1 && deltaPx > 0) {
          this.#impulseOverscroll(false, scaled * COLLISION_OVERSCROLL_GAIN);
          this.#wake();
        }
      }
      return;
    }

    if (this.#isReduced()) {
      if (clampedProgress !== undefined) {
        this.#level.jumpTo(clampedProgress);
        this.#draw(0);
        this.#notify();
      }
      return;
    }

    if (clampedProgress !== undefined) {
      this.#level.target = clampedProgress;
      this.#completion.beginIfMoving();
    }

    const scaled = deltaPx * this.#sensitivity;
    this.#phase.target += scaled * PHASE_PER_PX;
    if (!this.#isVisible) {
      // 見えていない間は波を立てず，戻ったときに続きから描けるよう位置だけを進める．
      this.#level.jumpTo(this.#level.target);
      this.#phase.jumpTo(this.#phase.target);
      this.#notify();
      return;
    }

    const energy = Math.min(Math.abs(scaled) * ACTIVITY_PER_PX, 1);
    if (energy > 0) {
      this.#activity.current = Math.min(1, Math.max(this.#activity.current, energy) + energy * 0.25);
    }

    const tiltKick = clampMagnitude(scaled * TILT_IMPULSE, MAX_TILT_VELOCITY);
    this.#tilt.velocity = clampMagnitude(this.#tilt.velocity + tiltKick, MAX_TILT_VELOCITY * 2);

    const accel = scaled - this.#lastDeltaPx;
    this.#lastDeltaPx = scaled;
    if (Math.abs(accel) > 1) {
      this.#injectWave(0.5, clampMagnitude(accel * SCROLL_WAVE_GAIN, WAVE_BASE_SPEED * 0.6));
    }

    this.#wake();
  }

  #resolveOverscrollSign(isStart: boolean): -1 | 0 | 1 {
    if (this.#edge === "both") {
      return isStart ? 1 : -1;
    }
    if (this.#edge === "top" || this.#edge === "left") {
      return isStart ? 1 : 0;
    }
    return isStart ? 0 : 1;
  }

  #hasActiveWave(): boolean {
    return this.#waves.some((wave) => !wave.isAtRest());
  }

  /**
   * 自分自身がスクロールする要素では，Canvasも中身と一緒に流れるため，見えている範囲へ戻す．
   * overscroll で何も描いていない間はずらさず，Canvasがスクロールできる長さを伸ばすのを防ぐ．
   */
  #pinCanvas(): void {
    const isShown =
      this.#style !== "overscroll" ||
      this.#isPulling ||
      !this.#overscroll.isAtRest() ||
      this.#hasActiveWave();
    let transform = "";
    if (this.#isSelfScrolling && isShown) {
      const { scrollLeft, scrollTop, scrollWidth, scrollHeight, clientWidth, clientHeight } =
        this.#container;
      const x = clampOffset(scrollLeft, scrollWidth - clientWidth);
      const y = clampOffset(scrollTop, scrollHeight - clientHeight);
      transform = `translate(${x}px, ${y}px)`;
    }
    if (transform !== this.#pinnedTransform) {
      this.#pinnedTransform = transform;
      this.#canvas.style.transform = transform;
    }
  }

  #setRubberBandOverscroll(sign: -1 | 1, excessPx: number): void {
    this.#overscroll.current = sign * Math.min(excessPx, MAX_OVERSCROLL_PX);
    this.#overscroll.target = 0;
    this.#overscroll.velocity = 0;
    this.#completion.beginIfMoving();
    if (this.#edge === "both") {
      this.#lastEdgeSign = sign;
    }
    this.#draw(0);
    this.#notify();
    this.#wake();
  }

  #impulseOverscroll(isStart: boolean, magnitude: number): void {
    if (magnitude <= 0 || this.#isReduced() || this.#isPulling) {
      return;
    }
    const dir = this.#resolveOverscrollSign(isStart);
    if (dir === 0) {
      return;
    }
    if (this.#edge === "both") {
      this.#lastEdgeSign = dir;
    }
    const impulse = Math.min(magnitude, MAX_OVERSCROLL_IMPULSE);
    this.#overscroll.velocity = clampMagnitude(
      this.#overscroll.velocity + dir * impulse,
      MAX_OVERSCROLL_IMPULSE,
    );
    this.#overscroll.current = clampMagnitude(this.#overscroll.current, MAX_OVERSCROLL_PX);
    this.#completion.beginIfMoving();
    this.#pullPlace.target = 0.5;
    this.#injectWave(0.5, -Math.min(magnitude * 0.25, WAVE_BASE_SPEED * 0.7));
  }

  readonly #handleSourceScroll = (): void => {
    if (this.#isDisposed || !this.#source) {
      return;
    }
    const metrics = readScrollMetrics(this.#source, this.#axis);
    if (!metrics) {
      return;
    }
    const prevPos = this.#lastScrollPos;
    const deltaPx = metrics.pos - prevPos;
    this.#lastScrollPos = metrics.pos;

    if (this.#style === "overscroll") {
      if (this.#isPulling || this.#isReduced()) {
        return;
      }
      if (metrics.pos < 0) {
        const sign = this.#resolveOverscrollSign(true);
        if (sign !== 0) {
          this.#setRubberBandOverscroll(sign, -metrics.pos);
        }
      } else if (metrics.maxScroll > 0 && metrics.pos > metrics.maxScroll) {
        const sign = this.#resolveOverscrollSign(false);
        if (sign !== 0) {
          this.#setRubberBandOverscroll(sign, metrics.pos - metrics.maxScroll);
        }
      } else if (metrics.pos <= 0 && prevPos > 0 && deltaPx < 0) {
        this.#impulseOverscroll(
          true,
          Math.abs(deltaPx * this.#sensitivity) * COLLISION_OVERSCROLL_GAIN,
        );
        this.#wake();
      } else if (
        metrics.maxScroll > 0 &&
        metrics.pos >= metrics.maxScroll &&
        prevPos < metrics.maxScroll &&
        deltaPx > 0
      ) {
        this.#impulseOverscroll(
          false,
          Math.abs(deltaPx * this.#sensitivity) * COLLISION_OVERSCROLL_GAIN,
        );
        this.#wake();
      } else if (!this.#overscroll.isAtRest() || this.#hasActiveWave()) {
        this.#wake();
      }
      return;
    }

    const progress =
      this.#style === "meniscus" && metrics.maxScroll > 0
        ? Math.min(Math.max(metrics.pos / metrics.maxScroll, 0), 1)
        : undefined;
    this.#applyScroll(deltaPx, progress, true);
  };

  readonly #handleSourceWheel = (event: Event): void => {
    if (this.#isDisposed || !this.#source) {
      return;
    }
    const wheel = event as WheelEvent;
    const rawDelta =
      this.#axis === "x"
        ? Number.isFinite(wheel.deltaX) && wheel.deltaX !== 0
          ? wheel.deltaX
          : wheel.shiftKey
            ? wheel.deltaY
            : 0
        : wheel.deltaY;
    if (!Number.isFinite(rawDelta) || rawDelta === 0) {
      return;
    }
    const metrics = readScrollMetrics(this.#source, this.#axis) ?? { pos: 0, maxScroll: 0 };
    const atStart = metrics.pos <= BOUNDARY_EPSILON;
    const atEnd = metrics.maxScroll <= 0 || metrics.pos >= metrics.maxScroll - BOUNDARY_EPSILON;

    if (this.#style === "overscroll") {
      if ((atStart && rawDelta < 0) || (atEnd && rawDelta > 0)) {
        this.#impulseOverscroll(
          rawDelta < 0,
          Math.abs(rawDelta * this.#sensitivity) * WHEEL_OVERSCROLL_GAIN,
        );
        this.#wake();
      }
      return;
    }

    // 通常のスクロール可能領域では scroll イベントに任せ，境界端や非スクロール領域のみ wheel で補う．
    if (metrics.maxScroll === 0 || (atStart && rawDelta < 0) || (atEnd && rawDelta > 0)) {
      this.#applyScroll(rawDelta, undefined, true);
    }
  };

  #bindSource(): void {
    if (!this.#source || typeof this.#source.addEventListener !== "function") {
      return;
    }
    const metrics = readScrollMetrics(this.#source, this.#axis);
    if (metrics) {
      this.#lastScrollPos = metrics.pos;
    }
    this.#source.addEventListener("scroll", this.#handleSourceScroll, { passive: true });
    this.#source.addEventListener("wheel", this.#handleSourceWheel, { passive: true });
  }

  readonly #handleSelfScroll = (): void => this.#pinCanvas();

  /** スクロール源を替えたあとも，中身と一緒に流れるCanvasを見えている範囲へ戻し続ける． */
  #watchSelfScroll(): void {
    if (!this.#isSelfScrolling && this.#source === this.#container) {
      this.#isSelfScrolling = true;
      this.#container.addEventListener("scroll", this.#handleSelfScroll, { passive: true });
    }
  }

  #unbindSource(): void {
    if (!this.#source || typeof this.#source.removeEventListener !== "function") {
      return;
    }
    this.#source.removeEventListener("scroll", this.#handleSourceScroll);
    this.#source.removeEventListener("wheel", this.#handleSourceWheel);
  }

  #applyReducedTransition(forceNotify: boolean): void {
    stopTask(this.#advance);
    stopTask(this.#draw);
    const prevProgress = this.progress;
    const prevOverscroll = this.overscroll;
    this.#snapReducedState();
    this.#draw(0);
    if (forceNotify || this.progress !== prevProgress || this.overscroll !== prevOverscroll) {
      this.#notify();
    }
  }

  #handleMotionPreferenceChange(): void {
    if (this.#isDisposed) {
      return;
    }
    if (this.#isReduced()) {
      this.#applyReducedTransition(true);
      return;
    }
    // 動きを減らす間は平らな形で描いているので，揺らし続けない場合も描き直す．
    this.#draw(0);
    this.#resumeSway();
  }

  #snapReducedState(): void {
    this.#level.jumpTo(this.#level.target);
    this.#phase.jumpTo(this.#phase.target);
    this.#tilt.jumpTo(0);
    this.#activity.jumpTo(0);
    if (!this.#isPulling) {
      this.#overscroll.jumpTo(0);
    }
    for (const wave of this.#waves) {
      wave.jumpTo(0);
    }
  }

  #resolveActiveEdge(): ActiveEdge {
    if (this.#edge !== "both") {
      return this.#edge;
    }
    if (this.#overscroll.current > 0) {
      this.#lastEdgeSign = 1;
    } else if (this.#overscroll.current < 0) {
      this.#lastEdgeSign = -1;
    }
    const sign = this.#lastEdgeSign;
    return this.#axis === "x"
      ? sign > 0
        ? "left"
        : "right"
      : sign > 0
        ? "top"
        : "bottom";
  }

  #fit(force = false): void {
    if (this.#isDisposed) {
      return;
    }
    const width = this.#container.clientWidth;
    const height = this.#container.clientHeight;
    const ratio = readPixelRatio();
    if (!force && width === this.#width && height === this.#height && ratio === this.#pixelRatio) {
      return;
    }
    this.#width = width;
    this.#height = height;
    this.#pixelRatio = ratio;
    const activeEdge = this.#resolveActiveEdge();
    const isHorizontal = activeEdge === "left" || activeEdge === "right";
    this.#across = isHorizontal ? width : height;
    this.#along = isHorizontal ? height : width;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    applyEdgeTransform(this.#context, activeEdge, ratio, width, height);
    this.#draw(0);
  }

  /** 揺らし続ける設定で，今それが見えるなら，止まっていたループを動かす． */
  #resumeSway(): void {
    if (this.#sway > 0 && this.#isVisible && !this.#isReduced()) {
      this.#wake();
    }
  }

  #wake(): void {
    if (!this.#isDisposed) {
      startTask(this.#advance, "update");
    }
  }

  #notify(): void {
    if (this.#listeners.size === 0) {
      return;
    }
    const state: SwellState = {
      progress: this.progress,
      overscroll: this.overscroll,
      velocity:
        this.#phase.velocity / PHASE_PER_PX +
        this.#level.velocity * this.#across +
        this.#overscroll.velocity,
    };
    notifyListeners(this.#listeners, state);
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    if (this.#isDisposed) {
      return false;
    }
    if (this.#isReduced()) {
      this.#snapReducedState();
      startTask(this.#draw, "render");
      this.#notify();
      return false;
    }

    this.#elapsedSeconds += deltaSeconds;
    const activeSway = this.#isVisible ? this.#sway : 0;
    let isMoving = activeSway > 0;

    isMoving = this.#level.step(deltaSeconds) || isMoving;
    isMoving = this.#phase.step(deltaSeconds) || isMoving;
    isMoving = this.#tilt.step(deltaSeconds) || isMoving;
    isMoving = this.#activity.step(deltaSeconds) || isMoving;
    if (!this.#isPulling) {
      isMoving = this.#overscroll.step(deltaSeconds) || isMoving;
    }
    isMoving = this.#pullPlace.step(deltaSeconds) || isMoving;
    for (const wave of this.#waves) {
      isMoving = wave.step(deltaSeconds) || isMoving;
    }

    this.#lastDeltaPx = this.#phase.isAtRest()
      ? 0
      : this.#lastDeltaPx * Math.exp(-8 * deltaSeconds);

    startTask(this.#draw, "render");
    this.#notify();
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed || !this.#isVisible || this.#width <= 0 || this.#height <= 0) {
      return false;
    }
    this.#pinCanvas();
    const ratio = readPixelRatio();
    if (ratio !== this.#pixelRatio) {
      this.#fit(true);
      return false;
    }

    const activeEdge = this.#resolveActiveEdge();
    const isHorizontal = activeEdge === "left" || activeEdge === "right";
    this.#across = isHorizontal ? this.#width : this.#height;
    this.#along = isHorizontal ? this.#height : this.#width;
    if (this.#across <= 0 || this.#along <= 0) {
      return false;
    }

    applyEdgeTransform(this.#context, activeEdge, ratio, this.#width, this.#height);
    this.#context.clearRect(
      -OVERSCAN,
      -OVERSCAN,
      this.#across + OVERSCAN * 2,
      this.#along + OVERSCAN * 2,
    );

    const params: DrawParams = {
      style: this.#style,
      across: this.#across,
      along: this.#along,
      amplitude: this.#amplitude,
      tension: this.#tension,
      meniscus: this.#meniscus,
      warp: this.#warp,
      sway: this.#isVisible ? this.#sway : 0,
      level: this.#level.current,
      phase: this.#phase.current,
      tilt: this.#tilt.current,
      activity: this.#activity.current,
      overscrollMag:
        this.#edge === "both" ? Math.abs(this.#overscroll.current) : this.#overscroll.current,
      pullPlace: this.#pullPlace.current,
      elapsed: this.#elapsedSeconds,
      waves: this.#waves,
      layerCount: this.#layerCount,
      fills: this.#fills,
      topBuffer: this.#topBuffer,
      bottomBuffer: this.#bottomBuffer,
    };

    const isReduced = this.#isReduced();
    if (this.#style === "marble") {
      renderMarbleStyle(this.#context, params, isReduced);
    } else {
      renderAreaStyle(this.#context, params, isReduced);
    }
    return false;
  };
}

/**
 * container の背面にスクロール連動の波形区切り・メニスカス・墨流し・オーバースクロール液面を描く．
 * @param container 液体Canvasを配置する親要素．
 * @param options スタイル・辺・スクロール源・波高などの設定．
 * @returns 波面制御と破棄を行う Swell インスタンス．
 */
export function createSwell(container: HTMLElement, options: SwellOptions = {}): Swell {
  return new Swell(container, options);
}
