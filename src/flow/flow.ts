// タブ・セグメント・ナビ選択間を，液体のように伸びて流れるハイライトで結ぶ．
// 先行する液滴と遅れて追従する液滴の 2 つを FluidSurface で融合させ，移動時のくびれと合流を表す．

import { measureFrame, placeBackdrop, toLocalRect, type Backdrop } from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { onReducedMotionChange, prefersReducedMotion } from "../core/motionPreference.js";
import { SpringValue } from "../core/springValue.js";
import type { FluidShape } from "../fluid/field.js";
import { FluidSurface, type FluidContext2D } from "../fluid/fluidSurface.js";

export interface FlowOptions {
  /** 液体の塗り．文字列・グラデーション・パターンを指定できる．既定は "#14181c"． */
  fill?: string | CanvasGradient | CanvasPattern | undefined;
  /** 選択要素の周囲に加える余白（px）．既定は 0． */
  padding?: number | undefined;
  /** 角の丸み（px）．省略時は選択要素の border-radius（左上）を使う． */
  radius?: number | undefined;
  /** 粘り気（0〜1）．高いほど後尾の液滴が遅れ，伸びてつながりやすくなる．既定は 0.6． */
  viscosity?: number | undefined;
  /** 先行する液滴の速さ（秒）．小さいほど機敏に動く．既定は 0.28． */
  response?: number | undefined;
  /** 減衰比．1で弾まなくなる．既定は 0.82． */
  dampingRatio?: number | undefined;
  /** 輪郭を求める格子の幅（px）．既定は 5． */
  cellSize?: number | undefined;
  /** 2つの液滴がつながる間隔（px）．省略時は viscosity から自動計算する． */
  mergeDistance?: number | undefined;
  /** つながる間隔の何倍まで伸びてからちぎれるか．既定は 2.8． */
  stretch?: number | undefined;
  /** 輪郭パス構築後のカスタム描画フック． */
  renderPath?: ((context: FluidContext2D, trace: () => void) => void) | undefined;
  /** OSの「視差効果を減らす」設定に従い，伸び縮みの動きを省くかどうか．既定は true． */
  respectReducedMotion?: boolean | undefined;
}

export interface FlowSelectOptions {
  /** 動きを伴わずに即座に目標へ移るかどうか． */
  immediate?: boolean | undefined;
}

interface DropletState {
  readonly shape: FluidShape;
  readonly centerX: SpringValue;
  readonly centerY: SpringValue;
  readonly halfWidth: SpringValue;
  readonly halfHeight: SpringValue;
  readonly radius: SpringValue;
  readonly blend: SpringValue;
}

interface MeasuredRect {
  centerX: number;
  centerY: number;
  halfWidth: number;
  halfHeight: number;
  radius: number;
}

const DEFAULT_FILL = "#14181c";
const DEFAULT_PADDING = 0;
const DEFAULT_VISCOSITY = 0.6;
const DEFAULT_RESPONSE = 0.28;
const DEFAULT_DAMPING_RATIO = 0.82;
const DEFAULT_CELL_SIZE = 5;
const DEFAULT_STRETCH = 2.8;
const BASE_MERGE_DISTANCE = 18;
const VISCOSITY_MERGE_GAIN = 30;
const TRAIL_RESPONSE_FACTOR = 0.9;
const PERCENT = 100;
const MERGE_FADE_DISTANCE = 28;
const POSITION_REST = { restDistance: 0.05, restSpeed: 1 };
const SIZE_REST = { restDistance: 0.05, restSpeed: 1 };
const BLEND_REST = { restDistance: 0.002, restSpeed: 0.02 };

function clampUnit(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function createDroplet(response: number, dampingRatio: number): DropletState {
  const positionSpring = { response, dampingRatio, ...POSITION_REST };
  const sizeSpring = { response, dampingRatio, ...SIZE_REST };
  const blendSpring = { response, dampingRatio, ...BLEND_REST };
  return {
    shape: { centerX: 0, centerY: 0, halfWidth: 0, halfHeight: 0, radius: 0, blend: 0 },
    centerX: new SpringValue(0, positionSpring),
    centerY: new SpringValue(0, positionSpring),
    halfWidth: new SpringValue(0, sizeSpring),
    halfHeight: new SpringValue(0, sizeSpring),
    radius: new SpringValue(0, sizeSpring),
    blend: new SpringValue(0, blendSpring),
  };
}

function syncDroplets(lead: DropletState, trail: DropletState): void {
  const leadBlend = Math.min(Math.max(lead.blend.current, 0), 1);
  const trailBlend = Math.min(Math.max(trail.blend.current, 0), 1);
  // 2 滴が完全に重なったときに smooth min で輪郭が膨張しないよう，近づいたら追従滴を溶かし消す．
  const separation = Math.hypot(
    lead.centerX.current - trail.centerX.current,
    lead.centerY.current - trail.centerY.current,
  );
  const sizeDiff =
    Math.abs(lead.halfWidth.current - trail.halfWidth.current) +
    Math.abs(lead.halfHeight.current - trail.halfHeight.current);
  const trailActivity = Math.min(Math.max((separation + sizeDiff) / MERGE_FADE_DISTANCE, 0), 1);
  const effectiveTrailBlend = trailBlend * trailActivity;

  syncSingleDroplet(lead, leadBlend, leadBlend > 0 ? 1 : 0);
  syncSingleDroplet(trail, effectiveTrailBlend, effectiveTrailBlend > 0 ? 1 : 0);
}

function syncSingleDroplet(droplet: DropletState, blend: number, scale: number): void {
  droplet.shape.centerX = droplet.centerX.current;
  droplet.shape.centerY = droplet.centerY.current;
  droplet.shape.halfWidth = Math.max(droplet.halfWidth.current, 0) * scale;
  droplet.shape.halfHeight = Math.max(droplet.halfHeight.current, 0) * scale;
  droplet.shape.radius = Math.max(droplet.radius.current, 0) * scale;
  droplet.shape.blend = blend;
}

function stepDroplet(droplet: DropletState, deltaSeconds: number): boolean {
  let isMoving = false;
  isMoving = droplet.centerX.step(deltaSeconds) || isMoving;
  isMoving = droplet.centerY.step(deltaSeconds) || isMoving;
  isMoving = droplet.halfWidth.step(deltaSeconds) || isMoving;
  isMoving = droplet.halfHeight.step(deltaSeconds) || isMoving;
  isMoving = droplet.radius.step(deltaSeconds) || isMoving;
  isMoving = droplet.blend.step(deltaSeconds) || isMoving;
  return isMoving;
}

function isDropletMoving({ centerX, centerY, halfWidth, halfHeight, radius, blend }: DropletState): boolean {
  return ![centerX, centerY, halfWidth, halfHeight, radius, blend].every((value) => value.isAtRest());
}

function jumpDroplet(droplet: DropletState, rect: MeasuredRect, blend: number): void {
  droplet.centerX.jumpTo(rect.centerX);
  droplet.centerY.jumpTo(rect.centerY);
  droplet.halfWidth.jumpTo(rect.halfWidth);
  droplet.halfHeight.jumpTo(rect.halfHeight);
  droplet.radius.jumpTo(rect.radius);
  droplet.blend.jumpTo(blend);
}

/** その形が，すでに行き先になっているかどうか． */
function isHeadingTo(droplet: DropletState, rect: MeasuredRect): boolean {
  return (
    droplet.centerX.target === rect.centerX &&
    droplet.centerY.target === rect.centerY &&
    droplet.halfWidth.target === rect.halfWidth &&
    droplet.halfHeight.target === rect.halfHeight &&
    droplet.radius.target === rect.radius &&
    droplet.blend.target === 1
  );
}

function targetDroplet(droplet: DropletState, rect: MeasuredRect, blend: number): void {
  droplet.centerX.target = rect.centerX;
  droplet.centerY.target = rect.centerY;
  droplet.halfWidth.target = rect.halfWidth;
  droplet.halfHeight.target = rect.halfHeight;
  droplet.radius.target = rect.radius;
  droplet.blend.target = blend;
}

function setDropletSpring(droplet: DropletState, response: number, dampingRatio: number): void {
  const spring = { response, dampingRatio };
  droplet.centerX.setSpring(spring);
  droplet.centerY.setSpring(spring);
  droplet.halfWidth.setSpring(spring);
  droplet.halfHeight.setSpring(spring);
  droplet.radius.setSpring(spring);
  droplet.blend.setSpring(spring);
}

/** タブやナビゲーションの選択状態間を，伸びて合流する液体で追従させる． */
export class Flow {
  readonly #container: HTMLElement;
  readonly #surface: FluidSurface;
  readonly #backdrop: Backdrop;
  readonly #stopReducedMotionWatch: () => void;
  readonly #lead: DropletState;
  readonly #trail: DropletState;
  readonly #completion = new Completion(
    () => !isDropletMoving(this.#lead) && !isDropletMoving(this.#trail),
  );
  #options: FlowOptions = {};
  #activeElement: HTMLElement | null = null;
  #observedElement: HTMLElement | null = null;
  #padding = DEFAULT_PADDING;
  #viscosity = DEFAULT_VISCOSITY;
  #response = DEFAULT_RESPONSE;
  #dampingRatio = DEFAULT_DAMPING_RATIO;
  #respectsReducedMotion = true;
  #width = 0;
  #height = 0;
  #isDisposed = false;

  constructor(container: HTMLElement, options: FlowOptions = {}) {
    const canvas = document.createElement("canvas");
    this.#container = container;
    this.#surface = new FluidSurface(canvas);
    this.#lead = createDroplet(DEFAULT_RESPONSE, DEFAULT_DAMPING_RATIO);
    this.#trail = createDroplet(
      DEFAULT_RESPONSE * (1 + DEFAULT_VISCOSITY * TRAIL_RESPONSE_FACTOR),
      DEFAULT_DAMPING_RATIO,
    );
    this.#surface.addShape(this.#lead.shape, []);
    this.#surface.addShape(this.#trail.shape, [this.#lead.shape]);
    this.configure(options);
    this.#backdrop = placeBackdrop(container, canvas, () => this.#handleResize());
    this.#stopReducedMotionWatch = onReducedMotionChange(() => this.#wake());
    this.refresh();
  }

  /** 現在選択されている要素．未選択時は null． */
  get activeElement(): HTMLElement | null {
    return this.#activeElement;
  }

  /**
   * 液体の移動先となる要素を選択する．null を渡すと滑らかに消える．
   * @param element 選択する要素．非表示にする場合は null．
   * @param options 即時切り替えなどの指定．
   */
  select(element: HTMLElement | null, options: FlowSelectOptions = {}): void {
    if (this.#isDisposed) {
      return;
    }
    const previous = this.#activeElement;
    this.#activeElement = element;
    this.#observeElement(element);
    const shouldJump = Boolean(options.immediate) || this.#isReduced();
    const droplets = [this.#lead, this.#trail];
    if (!element) {
      // 何も選んでいないまま，もう一度外された場合は，変わるものがない．
      if (!previous && droplets.every(({ blend }) => blend.target === 0 && blend.isAtRest())) {
        return;
      }
      if (!options.immediate) {
        this.#completion.begin();
      }
      if (shouldJump) {
        this.#lead.blend.jumpTo(0);
        this.#trail.blend.jumpTo(0);
      } else {
        this.#lead.blend.target = 0;
        this.#trail.blend.target = 0;
      }
      this.#wake();
      return;
    }
    const rect = this.#measureElement(element);
    if (!rect) {
      return;
    }
    // 同じ要素を選び直されても，行き先が変わらなければ起こさない．
    const isSameGoal = droplets.every((droplet) => isHeadingTo(droplet, rect));
    const isRepeated = element === previous && isSameGoal;
    if (isRepeated && !shouldJump) {
      return;
    }
    if (!isRepeated && !options.immediate) {
      this.#completion.begin();
    }
    const isInitialReveal = !previous && this.#lead.blend.current <= 0 && this.#trail.blend.current <= 0;
    if (shouldJump || isInitialReveal) {
      jumpDroplet(this.#lead, rect, 1);
      jumpDroplet(this.#trail, rect, 1);
      this.#surface.settle();
      this.#draw(0);
      return;
    }
    targetDroplet(this.#lead, rect, 1);
    targetDroplet(this.#trail, rect, 1);
    this.#wake();
  }

  /**
   * 色・粘り気・速度などの設定を変更する．省いた項目は今の値のまま残る．
   * @param options 更新するオプション．
   */
  configure(options: FlowOptions): void {
    if (this.#isDisposed) {
      return;
    }
    const { radius: previousRadius } = this.#options;
    const previousPadding = this.#padding;
    this.#options = { ...this.#options, ...options };
    this.#padding = nonNegativeOr(this.#options.padding, DEFAULT_PADDING);
    this.#viscosity = clampUnit(this.#options.viscosity ?? DEFAULT_VISCOSITY, DEFAULT_VISCOSITY);
    this.#response = positiveOr(this.#options.response, DEFAULT_RESPONSE);
    this.#dampingRatio = positiveOr(this.#options.dampingRatio, DEFAULT_DAMPING_RATIO);
    this.#respectsReducedMotion = this.#options.respectReducedMotion ?? true;
    const trailResponse = this.#response * (1 + this.#viscosity * TRAIL_RESPONSE_FACTOR);
    setDropletSpring(this.#lead, this.#response, this.#dampingRatio);
    setDropletSpring(this.#trail, trailResponse, this.#dampingRatio);
    const mergeDistance =
      this.#options.mergeDistance ?? BASE_MERGE_DISTANCE + this.#viscosity * VISCOSITY_MERGE_GAIN;
    this.#surface.configure({
      fill: this.#options.fill ?? DEFAULT_FILL,
      cellSize: this.#options.cellSize ?? DEFAULT_CELL_SIZE,
      mergeDistance,
      stretch: this.#options.stretch ?? DEFAULT_STRETCH,
      renderPath: this.#options.renderPath,
      respectReducedMotion: this.#respectsReducedMotion,
    });
    const hasNewOutline = this.#padding !== previousPadding || this.#options.radius !== previousRadius;
    if (hasNewOutline && this.#activeElement) {
      this.select(this.#activeElement);
    }
    this.#draw(0);
  }

  /** コンテナや選択要素の位置・大きさを測り直して描き直す． */
  refresh(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#readSize();
    const rect = this.#activeElement && this.#measureElement(this.#activeElement);
    if (rect) {
      jumpDroplet(this.#lead, rect, 1);
      jumpDroplet(this.#trail, rect, 1);
    }
    this.#surface.resize(this.#width, this.#height, readPixelRatio());
    this.#surface.settle();
    this.#draw(0);
  }

  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** 液体を消し，コンテナのスタイルと監視を元に戻す． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#completion.dispose();
    stopTask(this.#advance);
    stopTask(this.#draw);
    this.#stopReducedMotionWatch();
    this.#surface.dispose();
    this.#backdrop.remove();
    this.#activeElement = null;
    this.#observedElement = null;
  }

  /**
   * 大きさの通知を受け取る．要素の監視を始めた直後にも必ず1回届くため，
   * 流れている途中なら，その動きを止めずに向かう先だけを直す．
   */
  #handleResize(): void {
    if (this.#isDisposed) {
      return;
    }
    const isFlowing = isDropletMoving(this.#lead) || isDropletMoving(this.#trail);
    if (!isFlowing || this.#isReduced()) {
      this.refresh();
      return;
    }
    this.#readSize();
    const rect = this.#activeElement && this.#measureElement(this.#activeElement);
    if (rect) {
      targetDroplet(this.#lead, rect, 1);
      targetDroplet(this.#trail, rect, 1);
    }
    this.#draw(0);
    this.#wake();
  }

  #readSize(): void {
    this.#width = this.#container.clientWidth;
    this.#height = this.#container.clientHeight;
  }

  #isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  #observeElement(element: HTMLElement | null): void {
    if (element === this.#observedElement) {
      return;
    }
    if (this.#observedElement) {
      this.#backdrop.observer.unobserve(this.#observedElement);
    }
    this.#observedElement = element;
    if (element) {
      this.#backdrop.observer.observe(element);
    }
  }

  /** 選択要素の位置を測る．文書から外れた要素は測れないため，液体は最後の位置に残す． */
  #measureElement(element: HTMLElement): MeasuredRect | undefined {
    if (element.isConnected === false) {
      return undefined;
    }
    const frame = measureFrame(this.#container);
    const { x, y, width, height } = toLocalRect(frame, element.getBoundingClientRect());
    const { radius } = this.#options;
    const isRadiusGiven = radius !== undefined && Number.isFinite(radius) && radius >= 0;
    return {
      centerX: x + width / 2,
      centerY: y + height / 2,
      halfWidth: width / 2 + this.#padding,
      halfHeight: height / 2 + this.#padding,
      radius: isRadiusGiven ? radius : readCornerRadius(element, width, height) + this.#padding,
    };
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
    let isMoving = false;
    if (this.#isReduced()) {
      this.#lead.centerX.jumpTo(this.#lead.centerX.target);
      this.#lead.centerY.jumpTo(this.#lead.centerY.target);
      this.#lead.halfWidth.jumpTo(this.#lead.halfWidth.target);
      this.#lead.halfHeight.jumpTo(this.#lead.halfHeight.target);
      this.#lead.radius.jumpTo(this.#lead.radius.target);
      this.#lead.blend.jumpTo(this.#lead.blend.target);
      this.#trail.centerX.jumpTo(this.#trail.centerX.target);
      this.#trail.centerY.jumpTo(this.#trail.centerY.target);
      this.#trail.halfWidth.jumpTo(this.#trail.halfWidth.target);
      this.#trail.halfHeight.jumpTo(this.#trail.halfHeight.target);
      this.#trail.radius.jumpTo(this.#trail.radius.target);
      this.#trail.blend.jumpTo(this.#trail.blend.target);
      this.#surface.settle();
    } else {
      isMoving = stepDroplet(this.#lead, deltaSeconds) || isMoving;
      isMoving = stepDroplet(this.#trail, deltaSeconds) || isMoving;
      syncDroplets(this.#lead, this.#trail);
      isMoving = this.#surface.step(deltaSeconds) || isMoving;
    }
    startTask(this.#draw, "render");
    return isMoving;
  };

  readonly #draw: FrameTask = () => {
    if (this.#isDisposed) {
      return false;
    }
    this.#surface.resize(this.#width, this.#height, readPixelRatio());
    syncDroplets(this.#lead, this.#trail);
    this.#surface.draw();
    return false;
  };
}

function readCornerRadius(element: HTMLElement, width: number, height: number): number {
  const { borderTopLeftRadius } = getComputedStyle(element);
  const parsed = Number.parseFloat(borderTopLeftRadius);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return borderTopLeftRadius.includes("%") ? (parsed / PERCENT) * Math.min(width, height) : parsed;
}

function readPixelRatio(): number {
  return typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio)
    ? devicePixelRatio
    : 1;
}

/**
 * container の背面に，タブやナビの選択間を流れる液体インジケータを作成する．
 * @param container 液体Canvasを配置する親要素．
 * @param options 色・余白・粘り気・速度などの設定．
 * @returns 選択制御と破棄を行う Flow インスタンス．
 */
export function createFlow(container: HTMLElement, options: FlowOptions = {}): Flow {
  return new Flow(container, options);
}
