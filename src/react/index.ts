"use client";
// すべての液体パターンを React から使うための薄いフック．
// 動きは要素に直接書き込むため，アニメーション中に再レンダリングは起こらない．

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Bead, createBead, type BeadOptions } from "../bead/bead.js";
import { createBridge, type Bridge, type BridgeEdgeSpec, type BridgeOptions } from "../bridge/bridge.js";
import { createBrim, type Brim, type BrimOptions } from "../brim/brim.js";
import { enableDrag, type Drag, type DragOptions } from "../core/drag.js";
import {
  animate,
  type Motion,
  type MotionChannel,
  type MotionOptions,
  type MotionValues,
} from "../core/motion.js";
import { Fluid, type FluidShapeOptions } from "../fluid/fluid.js";
import type { FluidOptions } from "../fluid/fluidSurface.js";
import { createFlow, type Flow, type FlowOptions } from "../flow/flow.js";
import {
  createPlume,
  type Plume,
  type PlumeAnchor,
  type PlumeOptions,
  type PlumeTarget,
} from "../plume/plume.js";
import { createRipple, type Ripple, type RippleOptions } from "../ripple/ripple.js";
import { createSplash, type Splash, type SplashOptions } from "../splash/splash.js";
import { createSwell, type Swell, type SwellOptions, type SwellSource } from "../swell/swell.js";
import { createSwirl, type Swirl, type SwirlOptions } from "../swirl/swirl.js";
import { createTide, type Tide, type TideOptions } from "../tide/tide.js";
import { createVeil, type Veil, type VeilOptions } from "../veil/veil.js";
import { createWake, type Wake, type WakeOptions } from "../wake/wake.js";
import { createBleed, type Bleed, type BleedOptions } from "../bleed/bleed.js";
import { createBlot, type Blot, type BlotOptions } from "../blot/blot.js";
import { createCrest, type Crest, type CrestOptions } from "../crest/crest.js";
import { createSeam, type Seam, type SeamOptions } from "../seam/seam.js";
import { createWell, type Well, type WellOptions } from "../well/well.js";
import { createLens, type Lens, type LensOptions } from "../lens/lens.js";
import { createWeir, type Weir, type WeirOptions } from "../weir/weir.js";
import { createDrip, type Drip, type DripOptions } from "../drip/drip.js";
import {
  attachLiquid,
  type AttachLiquidOptions,
  type LiquidAttachment,
  type LiquidChanges,
} from "../recipes/attach.js";

type ElementRef = RefObject<HTMLElement | null>;

export interface DragHookOptions extends Omit<DragOptions, "bounds"> {
  /** 動かせる範囲．範囲にする要素の ref も渡せる． */
  bounds?: DragOptions["bounds"] | ElementRef | undefined;
}

export interface FluidShapeHookOptions extends Omit<FluidShapeOptions, "bondTo"> {
  /** 糸で結ぶ相手の要素の ref．省くと，登録されているすべての要素と結ばれる． */
  bondTo?: readonly ElementRef[];
}

export interface PlumeHookOptions extends Omit<PlumeOptions, "panel" | "anchor" | "open"> {
  /** パネルとなる要素・矩形・ref．省略時は container 全体がパネルとなる． */
  panel?: PlumeTarget | ElementRef | undefined;
  /** 湧き出し起点となるアンカー．要素・座標・定位置に加えて ref も渡せる． */
  anchor?: PlumeAnchor | ElementRef | undefined;
}

export interface BridgeHookEdgeSpec extends Omit<BridgeEdgeSpec, "from" | "to"> {
  /** 始点要素またはその ref． */
  from: HTMLElement | ElementRef;
  /** 終点要素またはその ref． */
  to: HTMLElement | ElementRef;
}

export interface BridgeHookOptions extends Omit<BridgeOptions, "steps" | "edges"> {
  /** ステッパー／タイムライン用の連続要素列．要素または ref の配列を渡せる． */
  steps?: readonly (HTMLElement | ElementRef)[] | undefined;
  /** 接続するエッジ定義の一覧．from / to には要素または ref を渡せる． */
  edges?: readonly BridgeHookEdgeSpec[] | undefined;
}

export interface SwellHookOptions extends Omit<SwellOptions, "source"> {
  /** 自動購読するスクロール源．要素の ref も渡せる． */
  source?: SwellSource | ElementRef | undefined;
}

export interface BleedHookOptions extends Omit<BleedOptions, "target"> {
  /** 文章を探す範囲の要素またはその ref．省くと ref が指す要素の全体．替えると作り直す． */
  target?: HTMLElement | ElementRef | null | undefined;
}

export interface WellHookOptions extends WellOptions {
  /** open が true の間，注目させる要素またはその ref．省くと全体を覆う． */
  target?: HTMLElement | ElementRef | null | undefined;
}

export interface LiquidHookOptions extends Omit<AttachLiquidOptions, "items"> {
  /** 対象となる項目．要素または ref の配列か，要素の中を探すCSSセレクタで渡す． */
  items?: string | readonly (HTMLElement | ElementRef)[] | undefined;
}

// サーバー側では要素がなく，useLayoutEffect が警告を出す版もあるため，何もしない useEffect に替える．
const useBrowserLayoutEffect = typeof document === "undefined" ? useEffect : useLayoutEffect;

/**
 * ref が指す要素ごとに1回だけ attach を呼び，要素が替わるか画面から消えたら後始末をする．
 * 再レンダリングでは，readIdentity の返す値が変わらない限り作り直さない．
 * ref の中身はレンダリングのあとに決まるため，値ではなく，読むための関数を受け取る．
 */
function useAttachment<Handle extends { dispose(): void }>(
  ref: ElementRef,
  attach: (element: HTMLElement) => Handle,
  readIdentity: () => unknown = () => null,
): RefObject<Handle | null> {
  const attachedElement = useRef<HTMLElement | null>(null);
  const attachedIdentity = useRef<unknown>(null);
  const handle = useRef<Handle | null>(null);

  useBrowserLayoutEffect(() => {
    const element = ref.current;
    const identity = readIdentity();
    if (element !== attachedElement.current || !Object.is(identity, attachedIdentity.current)) {
      handle.current?.dispose();
      handle.current = element && attach(element);
      attachedElement.current = element;
      attachedIdentity.current = identity;
    }
  });
  useBrowserLayoutEffect(
    () => () => {
      handle.current?.dispose();
      handle.current = null;
      attachedElement.current = null;
    },
    [],
  );
  return handle;
}

/**
 * 要素を values の位置や大きさへ動かす．最初の表示では動かさず，値が変わると今の速度から続けて動く．
 * 変わっていない値は指示し直さないため，ドラッグで動かした位置は再レンダリングでは戻らない．
 */
export function useMotion(
  ref: ElementRef,
  values: MotionValues = {},
  options: MotionOptions = {},
): RefObject<Motion | null> {
  const requested = useRef(values);
  const motion = useAttachment(ref, (element) => {
    const created = animate(element, options);
    created.set(values);
    requested.current = values;
    return created;
  });

  useBrowserLayoutEffect(() => {
    const names = Object.keys(values) as MotionChannel[];
    const changed = names.filter((name) => !Object.is(values[name], requested.current[name]));
    requested.current = values;
    motion.current?.configure(options);
    if (changed.length > 0) {
      motion.current?.to(Object.fromEntries(changed.map((name) => [name, values[name]])));
    }
  });
  return motion;
}

/** 要素をドラッグできるようにする．関数を毎回新しく渡しても，最新のものが呼ばれる． */
export function useDrag(ref: ElementRef, options: DragHookOptions = {}): RefObject<Drag | null> {
  const {
    axis,
    bounds,
    handle,
    ignore,
    overdrag,
    glide,
    snapTo,
    releaseSpring,
    onStart,
    onMove,
    onEnd,
    onCancel,
  } = options;
  // 前回だけ指定した項目が残らないよう，省かれた項目も undefined として渡す．
  const resolved: DragOptions = {
    axis,
    bounds: isRef(bounds) ? () => bounds.current : bounds,
    handle,
    ignore,
    overdrag,
    glide,
    snapTo,
    releaseSpring,
    onStart,
    onMove,
    onEnd,
    onCancel,
  };
  const drag = useAttachment(ref, (element) => enableDrag(animate(element), resolved));

  useBrowserLayoutEffect(() => {
    drag.current?.configure(resolved);
  });
  return drag;
}

function isRef(value: unknown): value is ElementRef {
  return typeof value === "object" && value !== null && "current" in value;
}

/** ref が指す要素の背面に液体を描く．戻り値は useFluidShape に渡す． */
export function useFluid(
  ref: ElementRef,
  {
    mergeDistance,
    stretch,
    cellSize,
    fill,
    blendRange,
    holdSeconds,
    maxPixelRatio,
    renderPath,
    onMerge,
    onTear,
    respectReducedMotion,
  }: FluidOptions = {},
): Fluid {
  const options = {
    mergeDistance,
    stretch,
    cellSize,
    fill,
    blendRange,
    holdSeconds,
    maxPixelRatio,
    renderPath,
    onMerge,
    onTear,
    respectReducedMotion,
  };
  const [fluid] = useState(() => new Fluid(options));
  useAttachment(ref, (element) => {
    fluid.attach(element);
    // 子の要素は，親より先に登録を済ませている．ここで登録まで消すと，子の液体が描かれなくなる．
    return { dispose: () => fluid.detach() };
  });

  useBrowserLayoutEffect(() => {
    fluid.configure(options);
  });
  return fluid;
}

/** 要素を液体に加える．options は，要素を加えるときの値だけが使われ，fluid が替わると移し替える． */
export function useFluidShape(
  fluid: Fluid,
  ref: ElementRef,
  { radius, bondTo }: FluidShapeHookOptions = {},
): void {
  useAttachment(
    ref,
    (element) => {
      fluid.add(element, {
        ...(radius !== undefined && { radius }),
        // 相手の要素がまだ用意されていないことがあるため，実際に結ぶときに読む．
        ...(bondTo && { bondTo: () => bondTo.map((partner) => partner.current) }),
      });
      return { dispose: () => fluid.remove(element) };
    },
    () => fluid,
  );
}

/**
 * ref が指す要素の背面に，勢力の割合と液体の境界線を描く．values が変わると，波打ちながら動く．
 * axis は最初の値だけが使われる．票が入った瞬間に波を立てるには，戻り値の push を呼ぶ．
 */
export function useTide(
  ref: ElementRef,
  values: readonly number[],
  { colors, axis, sway = 0 }: Omit<TideOptions, "values">,
): RefObject<Tide | null> {
  return useConfigured(
    ref,
    { colors, values, sway },
    (element) => createTide(element, { colors, values, axis, sway }),
    (tide, previous) => {
      if (!isSameList(colors, previous.colors) || !Object.is(sway, previous.sway)) {
        tide.configure({ colors, sway });
      }
      if (!isSameList(values, previous.values)) {
        tide.to(values);
      }
    },
  );
}

/**
 * ref が指す要素の背面に，activeRef が指す選択要素間を流れる液体インジケータを描く．
 */
export function useFlow(
  containerRef: ElementRef,
  activeRef: ElementRef | null,
  options: FlowOptions = {},
): RefObject<Flow | null> {
  const {
    fill,
    padding,
    radius,
    viscosity,
    response,
    dampingRatio,
    cellSize,
    mergeDistance,
    stretch,
    renderPath,
    respectReducedMotion,
  } = options;
  const resolved: FlowOptions = {
    fill,
    padding,
    radius,
    viscosity,
    response,
    dampingRatio,
    cellSize,
    mergeDistance,
    stretch,
    renderPath,
    respectReducedMotion,
  };
  const flow = useConfigured(
    containerRef,
    resolved,
    (element) => createFlow(element, resolved),
    (instance, previous) => {
      if (!isSameOptions(resolved, previous)) {
        instance.configure(resolved);
      }
      // 再レンダリングで位置だけが変わることもあるため，同じ要素でも渡して測り直す．
      instance.select(activeRef?.current ?? null);
    },
  );
  return flow;
}

/**
 * ref が指す要素の背面に，タップやクリックに反応して広がる有機的な波紋を描く．
 */
export function useRipple(
  ref: ElementRef,
  options: RippleOptions = {},
): RefObject<Ripple | null> {
  const {
    fill,
    style,
    trigger,
    wobble,
    response,
    fadeResponse,
    lineWidth,
    maxRadius,
    respectReducedMotion,
  } = options;
  const resolved: RippleOptions = {
    fill,
    style,
    trigger,
    wobble,
    response,
    fadeResponse,
    lineWidth,
    maxRadius,
    respectReducedMotion,
  };
  const ripple = useAttachment(ref, (element) => createRipple(element, resolved));

  useBrowserLayoutEffect(() => {
    ripple.current?.configure(resolved);
  });
  return ripple;
}

/**
 * ref が指す要素の任意の辺からたわみ・せり出しを行う液体膜を描く．edge を変えると作り直す．
 */
export function useVeil(
  ref: ElementRef,
  progress: number,
  options: Omit<VeilOptions, "progress"> = {},
): RefObject<Veil | null> {
  const { edge, fill, tension, response, dampingRatio, respectReducedMotion } = options;
  const settings = { fill, tension, response, dampingRatio, respectReducedMotion };
  return useConfigured(
    ref,
    { settings, progress },
    (element) => createVeil(element, { ...settings, edge, progress }),
    (veil, previous) => {
      if (!isSameOptions(settings, previous.settings)) {
        veil.configure(settings);
      }
      // open などで動かした状態を，再レンダリングで戻さない．
      if (!Object.is(progress, previous.progress)) {
        veil.to(progress);
      }
    },
    () => edge,
  );
}

/**
 * ref が指す要素の背面に，ローダー・進捗リング・オーブ・シマーを描く．
 */
export function useSwirl(
  ref: ElementRef,
  options: SwirlOptions = {},
): RefObject<Swirl | null> {
  const {
    style,
    fill,
    active,
    progress,
    speed,
    lineWidth,
    radius,
    wobble,
    response,
    respectReducedMotion,
  } = options;
  const appliedActive = useRef(active);
  const appliedProgress = useRef(progress);
  const swirl = useAttachment(ref, (element) => {
    appliedActive.current = active;
    appliedProgress.current = progress;
    return createSwirl(element, {
      style,
      fill,
      active,
      progress,
      speed,
      lineWidth,
      radius,
      wobble,
      response,
      respectReducedMotion,
    });
  });

  useBrowserLayoutEffect(() => {
    const next: SwirlOptions = {
      style,
      fill,
      speed,
      lineWidth,
      radius,
      wobble,
      response,
      respectReducedMotion,
      ...(!Object.is(active, appliedActive.current) && { active }),
      ...(!Object.is(progress, appliedProgress.current) && { progress }),
    };
    appliedActive.current = active;
    appliedProgress.current = progress;
    swirl.current?.configure(next);
  });
  return swirl;
}

/**
 * ref が指す要素の背面に，1D の水玉・メニスカス液体（トグル／スライダー／プログレス）を描く．
 */
export function useBead(
  ref: ElementRef,
  value: number,
  options: Omit<BeadOptions, "value"> = {},
): RefObject<Bead | null> {
  const {
    style,
    axis,
    fill,
    trackFill,
    padding,
    viscosity,
    response,
    dampingRatio,
    showKnob,
    respectReducedMotion,
  } = options;
  const settings = {
    style,
    axis,
    fill,
    trackFill,
    padding,
    viscosity,
    response,
    dampingRatio,
    showKnob,
    respectReducedMotion,
  };
  const bead = useAttachment(ref, (element) => createBead(element, { ...settings, value }));

  useBrowserLayoutEffect(() => {
    bead.current?.configure(settings);
    bead.current?.to(value);
  });
  return bead;
}

/**
 * ref が指す要素の背面に，ポインタへ連続追従する墨跡トレイルまたはマグネットスポットを描く．
 */
export function useWake(
  ref: ElementRef,
  options: WakeOptions = {},
): RefObject<Wake | null> {
  const {
    fill,
    style,
    trigger,
    radius,
    length,
    response,
    dampingRatio,
    fadeResponse,
    viscosity,
    respectReducedMotion,
  } = options;
  const resolved: WakeOptions = {
    fill,
    style,
    trigger,
    radius,
    length,
    response,
    dampingRatio,
    fadeResponse,
    viscosity,
    respectReducedMotion,
  };
  const wake = useAttachment(ref, (element) => createWake(element, resolved));

  useBrowserLayoutEffect(() => {
    wake.current?.configure(resolved);
  });
  return wake;
}

/**
 * ref が指す要素の外周に沿う液体ボーダー（フォーカスリング・ホバー発光）を描く．
 */
export function useBrim(
  ref: ElementRef,
  options: BrimOptions = {},
): RefObject<Brim | null> {
  const {
    fill,
    lineWidth,
    radius,
    trigger,
    swell,
    response,
    dampingRatio,
    respectReducedMotion,
  } = options;
  const resolved: BrimOptions = {
    fill,
    lineWidth,
    radius,
    trigger,
    swell,
    response,
    dampingRatio,
    respectReducedMotion,
  };
  const brim = useAttachment(ref, (element) => createBrim(element, resolved));

  useBrowserLayoutEffect(() => {
    brim.current?.configure(resolved);
  });
  return brim;
}

/** アンカーを省いた場合や，アンカーの要素が画面にない場合の起点． */
const DEFAULT_PLUME_ANCHOR: PlumeAnchor = "center";

function resolvePlumeTarget(target: PlumeTarget | ElementRef | undefined): PlumeTarget | undefined {
  if (!target) {
    return undefined;
  }
  return isRef(target) ? (target.current ?? undefined) : target;
}

function resolvePlumeAnchor(anchor: PlumeAnchor | ElementRef | undefined): PlumeAnchor {
  if (!anchor) {
    return DEFAULT_PLUME_ANCHOR;
  }
  return isRef(anchor) ? (anchor.current ?? DEFAULT_PLUME_ANCHOR) : anchor;
}

function isSamePlumeBox(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null ||
    typeof (a as { getBoundingClientRect?: unknown }).getBoundingClientRect === "function" ||
    typeof (b as { getBoundingClientRect?: unknown }).getBoundingClientRect === "function"
  ) {
    return false;
  }
  const left = a as { x?: unknown; y?: unknown; width?: unknown; height?: unknown; radius?: unknown };
  const right = b as { x?: unknown; y?: unknown; width?: unknown; height?: unknown; radius?: unknown };
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height &&
    left.radius === right.radius
  );
}

/**
 * ref が指す要素の背面に，吹き出し首・湧き出し分離を行う液体オーバーレイを描く．
 * 初回マウント時は isOpen に応じて即時配置し，以後の変更で開閉やアンカーを追従させる．
 */
export function usePlume(
  ref: ElementRef,
  isOpen: boolean,
  options: PlumeHookOptions = {},
): RefObject<Plume | null> {
  const {
    panel,
    anchor,
    fill,
    style,
    padding,
    radius,
    neckWidth,
    tipRadius,
    tension,
    wobble,
    response,
    dampingRatio,
    renderPath,
    respectReducedMotion,
  } = options;
  const settings = {
    fill,
    style,
    padding,
    radius,
    neckWidth,
    tipRadius,
    tension,
    wobble,
    response,
    dampingRatio,
    renderPath,
    respectReducedMotion,
  };
  const appliedOpen = useRef(isOpen);
  const appliedPanel = useRef<PlumeTarget | undefined>(undefined);
  const appliedAnchor = useRef<PlumeAnchor>(DEFAULT_PLUME_ANCHOR);
  const plume = useAttachment(ref, (element) => {
    const nextPanel = resolvePlumeTarget(panel);
    const nextAnchor = resolvePlumeAnchor(anchor);
    appliedOpen.current = isOpen;
    appliedPanel.current = nextPanel;
    appliedAnchor.current = nextAnchor;
    return createPlume(element, {
      ...settings,
      panel: nextPanel,
      anchor: nextAnchor,
      open: isOpen,
    });
  });

  useBrowserLayoutEffect(() => {
    const instance = plume.current;
    if (!instance) {
      return;
    }
    instance.configure(settings);
    const nextPanel = resolvePlumeTarget(panel);
    const nextAnchor = resolvePlumeAnchor(anchor);
    // 閉じると同時に外れたパネルを全体に置き換えると，縮む途中で全体へ広がるため，開くときまで待つ．
    const canChangePanel = isOpen || nextPanel !== undefined;
    const canChangeAnchor = isOpen || nextAnchor !== DEFAULT_PLUME_ANCHOR;
    if (canChangePanel && !isSamePlumeBox(appliedPanel.current, nextPanel)) {
      appliedPanel.current = nextPanel;
      instance.setPanel(nextPanel);
    }
    if (canChangeAnchor && !isSamePlumeBox(appliedAnchor.current, nextAnchor)) {
      appliedAnchor.current = nextAnchor;
      instance.setAnchor(nextAnchor);
    }
    if (isOpen !== appliedOpen.current) {
      appliedOpen.current = isOpen;
      if (isOpen) {
        instance.open();
      } else {
        instance.close();
      }
    }
  });
  return plume;
}

function resolveElement(target: HTMLElement | ElementRef | null | undefined): HTMLElement | null {
  return isRef(target) ? target.current : (target ?? null);
}

function resolveBridgeSteps(
  steps: readonly (HTMLElement | ElementRef)[] | undefined,
): HTMLElement[] | undefined {
  if (!steps) {
    return undefined;
  }
  return steps.map(resolveElement).filter((element): element is HTMLElement => element !== null);
}

function resolveBridgeEdges(
  edges: readonly BridgeHookEdgeSpec[] | undefined,
): BridgeEdgeSpec[] | undefined {
  if (!edges) {
    return undefined;
  }
  const resolved: BridgeEdgeSpec[] = [];
  for (const spec of edges) {
    const from = resolveElement(spec.from);
    const to = resolveElement(spec.to);
    if (from && to) {
      resolved.push({ ...spec, from, to });
    }
  }
  return resolved;
}

function sameBridgeEdges(
  a: readonly BridgeEdgeSpec[] | undefined,
  b: readonly BridgeEdgeSpec[] | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.length !== b.length) {
    return false;
  }
  return a.every((left, index) => {
    const right = b[index]!;
    return (
      left.from === right.from &&
      left.to === right.to &&
      left.id === right.id &&
      left.fromPort === right.fromPort &&
      left.toPort === right.toPort &&
      left.progress === right.progress &&
      left.lineWidth === right.lineWidth &&
      left.curvature === right.curvature &&
      left.sag === right.sag &&
      left.immediate === right.immediate
    );
  });
}

/**
 * ref が指す要素の背面に，ステッパーやノード間を結ぶ毛管液橋（capillary bridge）を描く．
 */
export function useBridge(
  ref: ElementRef,
  options: BridgeHookOptions = {},
): RefObject<Bridge | null> {
  const {
    steps,
    step,
    edges,
    fill,
    trackFill,
    lineWidth,
    meniscus,
    curvature,
    sag,
    viscosity,
    response,
    dampingRatio,
    port,
    respectReducedMotion,
  } = options;
  const settings = {
    fill,
    trackFill,
    lineWidth,
    meniscus,
    curvature,
    sag,
    viscosity,
    response,
    dampingRatio,
    port,
    respectReducedMotion,
  };
  const appliedSteps = useRef<HTMLElement[] | undefined>(undefined);
  const appliedStep = useRef(step);
  const appliedEdges = useRef<BridgeEdgeSpec[] | undefined>(undefined);
  const bridge = useAttachment(ref, (element) => {
    const nextSteps = resolveBridgeSteps(steps);
    const nextEdges = resolveBridgeEdges(edges);
    appliedSteps.current = nextSteps;
    appliedStep.current = step;
    appliedEdges.current = nextEdges;
    return createBridge(element, {
      ...settings,
      ...(nextSteps !== undefined && { steps: nextSteps }),
      ...(step !== undefined && { step }),
      ...(nextEdges !== undefined && { edges: nextEdges }),
    });
  });

  useBrowserLayoutEffect(() => {
    const instance = bridge.current;
    if (!instance) {
      return;
    }
    instance.configure(settings);
    const nextSteps = resolveBridgeSteps(steps);
    let isStepLimited = false;
    if (!isSameList(appliedSteps.current, nextSteps)) {
      // 手順が足りずに手前で止まっていた位置は，手順が変わったら合わせ直す．
      isStepLimited = (step ?? 0) > (appliedSteps.current?.length ?? 0) - 1;
      appliedSteps.current = nextSteps;
      instance.setSteps(nextSteps ?? []);
    }
    if (isStepLimited || !Object.is(step, appliedStep.current)) {
      appliedStep.current = step;
      if (step !== undefined) {
        instance.toStep(step);
      }
    }
    const nextEdges = resolveBridgeEdges(edges);
    if (!sameBridgeEdges(appliedEdges.current, nextEdges)) {
      appliedEdges.current = nextEdges;
      instance.setEdges(nextEdges ?? []);
    }
  });
  return bridge;
}

/**
 * ref が指す要素の背面に，スクロール連動の波形区切り・メニスカス・墨流し・オーバースクロール液面を描く．
 * style・edge・axis・layers は初回マウント時の値が使われ，progress と source の変更には続けて追従する．
 */
export function useSwell(
  ref: ElementRef,
  options: SwellHookOptions = {},
): RefObject<Swell | null> {
  const {
    style,
    edge,
    axis,
    source,
    progress,
    layers,
    fill,
    amplitude,
    tension,
    meniscus,
    warp,
    sway,
    sensitivity,
    response,
    dampingRatio,
    respectReducedMotion,
  } = options;
  const settings = {
    fill,
    amplitude,
    tension,
    meniscus,
    warp,
    sway,
    sensitivity,
    response,
    dampingRatio,
    respectReducedMotion,
  };
  const appliedProgress = useRef(progress);
  const appliedSource = useRef<SwellSource | undefined>(undefined);
  const readSource = (): SwellSource | undefined => (isRef(source) ? source.current : source);
  const swell = useAttachment(ref, (element) => {
    const resolvedSource = readSource();
    appliedProgress.current = progress;
    appliedSource.current = resolvedSource;
    return createSwell(element, {
      ...settings,
      style,
      edge,
      axis,
      source: resolvedSource,
      progress,
      layers,
    });
  });

  useBrowserLayoutEffect(() => {
    const instance = swell.current;
    if (!instance) {
      return;
    }
    instance.configure(settings);
    if (!Object.is(progress, appliedProgress.current)) {
      appliedProgress.current = progress;
      if (progress !== undefined) {
        instance.to(progress);
      }
    }
  });
  // 囲む要素の ref は，この部品の準備が終わったあとに決まるため，すべての準備を待ってから読み直す．
  useEffect(() => {
    const resolvedSource = readSource();
    if (swell.current && resolvedSource !== appliedSource.current) {
      appliedSource.current = resolvedSource;
      swell.current.setSource(resolvedSource);
    }
  });
  return swell;
}

/**
 * ref が指す要素の背面および周囲余白に，クリックやドロップに反応する粘性飛沫を描く．
 */
export function useSplash(
  ref: ElementRef,
  options: SplashOptions = {},
): RefObject<Splash | null> {
  const {
    fill,
    style,
    trigger,
    count,
    radius,
    viscosity,
    bleed,
    response,
    fadeResponse,
    respectReducedMotion,
  } = options;
  const resolved: SplashOptions = {
    fill,
    style,
    trigger,
    count,
    radius,
    viscosity,
    bleed,
    response,
    fadeResponse,
    respectReducedMotion,
  };
  const splash = useAttachment(ref, (element) => createSplash(element, resolved));

  useBrowserLayoutEffect(() => {
    splash.current?.configure(resolved);
  });
  return splash;
}

/**
 * useAttachment に加えて，再レンダリングのたびに update を呼ぶ．
 * previous は前回の options で，付けた直後は今の options と同じになる．
 * changes は options に，前回だけ渡された項目を undefined として加えたもので，configure に渡すと既定に戻る．
 */
function useConfigured<Handle extends { dispose(): void }, Options extends object>(
  ref: ElementRef,
  options: Options,
  attach: (element: HTMLElement) => Handle,
  update: (handle: Handle, previous: Options, changes: Options) => void,
  readIdentity?: () => unknown,
): RefObject<Handle | null> {
  const previous = useRef(options);
  const handle = useAttachment(
    ref,
    (element) => {
      previous.current = options;
      return attach(element);
    },
    readIdentity,
  );

  useBrowserLayoutEffect(() => {
    if (handle.current) {
      const cleared = Object.fromEntries(
        Object.keys(previous.current).map((name) => [name, undefined]),
      );
      update(handle.current, previous.current, { ...cleared, ...options });
    }
    previous.current = options;
  });
  return handle;
}

/** 設定の中身が同じかどうか．同じ項目を持つもの同士を比べる． */
function isSameOptions<Options extends object>(first: Options, second: Options): boolean {
  const names = Object.keys(first) as (keyof Options)[];
  return names.every((name) => Object.is(first[name], second[name]));
}

/** 配列は再レンダリングのたびに新しくなるため，中身で比べる． */
function isSameList(
  first: readonly unknown[] | undefined,
  second: readonly unknown[] | undefined,
): boolean {
  return (
    first === second ||
    (first?.length === second?.length &&
      (first?.every((item, index) => Object.is(item, second?.[index])) ?? false))
  );
}

/** ref が指す要素の文章の行に沿って，ハイライト・下線・打ち消し・黒塗りを描く． */
export function useBleed(
  ref: ElementRef,
  { target, ...options }: BleedHookOptions = {},
): RefObject<Bleed | null> {
  const { progress } = options;
  const readTarget = (): HTMLElement | undefined => resolveElement(target) ?? undefined;
  return useConfigured(
    ref,
    options,
    (element) => createBleed(element, { ...options, target: readTarget() }),
    (bleed, previous, changes) => {
      bleed.configure(changes);
      if (progress !== undefined && !Object.is(progress, previous.progress)) {
        bleed.setProgress(progress);
      }
    },
    readTarget,
  );
}

/** ref が指す要素を，指定した位置から広がる墨で覆う・現す． */
export function useBlot(ref: ElementRef, options: BlotOptions = {}): RefObject<Blot | null> {
  const { origin, progress } = options;
  return useConfigured(
    ref,
    options,
    (element) => createBlot(element, options),
    (blot, previous, { origin: _, ...look }) => {
      blot.configure(look);
      // spread などで変えた起点を，再レンダリングで戻さない．
      if (origin && !isSameList([origin.x, origin.y], [previous.origin?.x, previous.origin?.y])) {
        blot.setOrigin(origin);
      }
      if (progress !== undefined && !Object.is(progress, previous.progress)) {
        blot.setProgress(progress);
      }
    },
  );
}

/** ref が指す要素の背面に，値の列を波形や棒で描く．値は，戻り値の setValues か setLevel で渡す． */
export function useCrest(ref: ElementRef, options: CrestOptions = {}): RefObject<Crest | null> {
  return useConfigured(
    ref,
    options,
    (element) => createCrest(element, options),
    (crest, _, changes) => crest.configure(changes),
    () => options.bands,
  );
}

/** ref が指す要素の背面に，引くとたわむ境目を描く． */
export function useSeam(ref: ElementRef, options: SeamOptions = {}): RefObject<Seam | null> {
  const { ratio } = options;
  return useConfigured(
    ref,
    options,
    (element) => createSeam(element, options),
    (seam, previous, changes) => {
      seam.configure(changes);
      if (ratio !== undefined && !Object.is(ratio, previous.ratio)) {
        seam.setRatio(ratio);
      }
    },
  );
}

/** ref が指す要素に，target の周りを残して暗くする照明や，target の後ろの窪みを描く． */
export function useWell(
  ref: ElementRef,
  { target, open, ...look }: WellHookOptions = {},
): RefObject<Well | null> {
  /**
   * 最後に合わせた状態．注目している要素か，全体を覆っていれば null，閉じていれば false．
   * open を省いている間は，戻り値の操作で変わるため，わからないことを undefined で表す．
   */
  const shown = useRef<HTMLElement | null | false>(undefined);
  return useConfigured(
    ref,
    look,
    (element) => {
      const isOpenWithoutTarget = open === true && resolveElement(target) === null;
      shown.current = isOpenWithoutTarget ? null : false;
      return createWell(element, { ...look, open: isOpenWithoutTarget });
    },
    (well, _, changes) => {
      well.configure(changes);
      if (open === undefined) {
        shown.current = undefined;
        return;
      }
      const wanted = open && resolveElement(target);
      if (wanted === shown.current) {
        return;
      }
      shown.current = wanted;
      if (wanted === false) {
        well.clear();
      } else if (wanted === null) {
        well.cover();
      } else {
        well.focusElement(wanted);
      }
    },
  );
}

/** ref が指す要素の背面に，ページの位置やドックの拡大を表す点を描く． */
export function useLens(ref: ElementRef, options: LensOptions = {}): RefObject<Lens | null> {
  const { activeIndex } = options;
  return useConfigured(
    ref,
    options,
    (element) => createLens(element, options),
    (lens, previous, changes) => {
      const { count } = lens.getSnapshot();
      lens.configure(changes);
      if (activeIndex === undefined) {
        return;
      }
      // 点が足りずに手前で止まっていた位置は，点の数が変わったら合わせ直す．
      const isLimited = activeIndex > count - 1 && lens.getSnapshot().count !== count;
      if (isLimited || !Object.is(activeIndex, previous.activeIndex)) {
        lens.setActive(activeIndex);
      }
    },
  );
}

/** ref が指す要素の背面に，数値の列を液面の高さで表すグラフを描く． */
export function useWeir(ref: ElementRef, options: WeirOptions = {}): RefObject<Weir | null> {
  const { values = [] } = options;
  return useConfigured(
    ref,
    options,
    (element) => createWeir(element, options),
    (weir, previous, changes) => {
      weir.configure(changes);
      if (!isSameList(values, previous.values ?? [])) {
        weir.setValues(values);
      }
    },
  );
}

/** ref が指す要素の背面に，落ちる雫や，入力中を示す点を描く． */
export function useDrip(ref: ElementRef, options: DripOptions = {}): RefObject<Drip | null> {
  return useConfigured(
    ref,
    options,
    (element) => createDrip(element, options),
    (drip, _, changes) => drip.configure(changes),
  );
}

/**
 * UIデザインの名前に合う液体を，ref が指す要素に付ける．
 * value，values，max，items が変わると続けて動き，それ以外が変わると付け直す．
 */
export function useLiquid(
  ref: ElementRef,
  design: string,
  options: LiquidHookOptions = {},
): RefObject<LiquidAttachment | null> {
  const { items, value, values, max, ...look } = options;
  const { pattern, style, fill, autoBind } = look;
  const applied = useRef<LiquidChanges & { items?: readonly HTMLElement[] }>({});
  /** セレクタは，同じ文字列でも見つかる要素が変わるため，そのつど探し直す． */
  const readItems = (element: HTMLElement): readonly HTMLElement[] => {
    // 空の文字列はセレクタとして使えないため，省いたときと同じに扱う．
    const found = items || [];
    return typeof found === "string"
      ? [...element.querySelectorAll<HTMLElement>(found)]
      : found.flatMap((item) => resolveElement(item) ?? []);
  };

  const liquid = useAttachment(
    ref,
    (element) => {
      applied.current = { items: readItems(element), value, values, max };
      return attachLiquid(element, design, { ...look, ...applied.current });
    },
    () => JSON.stringify([design, pattern, style, fill, autoBind]),
  );

  useBrowserLayoutEffect(() => {
    if (!ref.current || !liquid.current) {
      return;
    }
    const previous = applied.current;
    const nextItems = readItems(ref.current);
    applied.current = { items: nextItems, value, values, max };
    const isDataChanged =
      !isSameList([value, max], [previous.value, previous.max]) ||
      !isSameList(values, previous.values);
    const isItemsChanged = !isSameList(nextItems, previous.items);
    if (isDataChanged || isItemsChanged) {
      liquid.current.update({
        ...(isDataChanged && { value, values, max }),
        ...(isItemsChanged && { items: nextItems }),
      });
    }
  });
  return liquid;
}
