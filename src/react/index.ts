"use client";
// コア，融合，境界線を React から使うための薄いフック．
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

// サーバー側では要素がなく，useLayoutEffect が警告を出す版もあるため，何もしない useEffect に替える．
const useBrowserLayoutEffect = typeof document === "undefined" ? useEffect : useLayoutEffect;

/**
 * ref が指す要素ごとに1回だけ attach を呼び，要素が替わるか画面から消えたら後始末をする．
 * 再レンダリングでは作り直さない．
 */
function useAttachment<Handle extends { dispose(): void }>(
  ref: ElementRef,
  attach: (element: HTMLElement) => Handle,
): RefObject<Handle | null> {
  const attachedElement = useRef<HTMLElement | null>(null);
  const handle = useRef<Handle | null>(null);

  useBrowserLayoutEffect(() => {
    const element = ref.current;
    if (element !== attachedElement.current) {
      handle.current?.dispose();
      handle.current = element && attach(element);
      attachedElement.current = element;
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
    const changed = names.filter((name) => values[name] !== requested.current[name]);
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

/** 要素を液体に加える．options は，要素を加えるときの値だけが使われる． */
export function useFluidShape(
  fluid: Fluid,
  ref: ElementRef,
  { radius, bondTo }: FluidShapeHookOptions = {},
): void {
  useAttachment(ref, (element) => {
    fluid.add(element, {
      ...(radius !== undefined && { radius }),
      // 相手の要素がまだ用意されていないことがあるため，実際に結ぶときに読む．
      ...(bondTo && { bondTo: () => bondTo.map((partner) => partner.current) }),
    });
    return { dispose: () => fluid.remove(element) };
  });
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
  const tide = useAttachment(ref, (element) =>
    createTide(element, { colors, values, axis, sway }),
  );

  useBrowserLayoutEffect(() => {
    tide.current?.configure({ colors, sway });
    // 前回と同じ値なら境界線は動かないため，変わったかどうかを調べる必要はない．
    tide.current?.to(values);
  });
  return tide;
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
  const flow = useAttachment(containerRef, (element) => createFlow(element, resolved));

  useBrowserLayoutEffect(() => {
    flow.current?.configure(resolved);
    flow.current?.select(activeRef?.current ?? null);
  });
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
 * ref が指す要素の任意の辺からたわみ・せり出しを行う液体膜を描く．
 */
export function useVeil(
  ref: ElementRef,
  progress: number,
  options: Omit<VeilOptions, "progress"> = {},
): RefObject<Veil | null> {
  const { edge, fill, tension, response, dampingRatio, respectReducedMotion } = options;
  const veil = useAttachment(ref, (element) =>
    createVeil(element, { edge, fill, tension, response, dampingRatio, respectReducedMotion, progress }),
  );

  useBrowserLayoutEffect(() => {
    veil.current?.configure({ fill, tension, response, dampingRatio, respectReducedMotion });
    veil.current?.to(progress);
  });
  return veil;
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
      ...(active !== appliedActive.current && { active }),
      ...(progress !== appliedProgress.current && { progress }),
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

function resolvePlumeTarget(target: PlumeTarget | ElementRef | undefined): PlumeTarget | undefined {
  if (!target) {
    return undefined;
  }
  return isRef(target) ? (target.current ?? undefined) : target;
}

function resolvePlumeAnchor(anchor: PlumeAnchor | ElementRef | undefined): PlumeAnchor {
  if (!anchor) {
    return "center";
  }
  return isRef(anchor) ? (anchor.current ?? "center") : anchor;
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
  const appliedAnchor = useRef<PlumeAnchor>("center");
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
    const panelChanged = !isSamePlumeBox(appliedPanel.current, nextPanel);
    const anchorChanged = !isSamePlumeBox(appliedAnchor.current, nextAnchor);
    if (isOpen !== appliedOpen.current) {
      appliedOpen.current = isOpen;
      appliedPanel.current = nextPanel;
      appliedAnchor.current = nextAnchor;
      if (isOpen) {
        instance.open({ panel: nextPanel, anchor: nextAnchor });
      } else {
        if (panelChanged) {
          instance.setPanel(nextPanel);
        }
        if (anchorChanged) {
          instance.setAnchor(nextAnchor);
        }
        instance.close();
      }
      return;
    }
    if (panelChanged) {
      appliedPanel.current = nextPanel;
      instance.setPanel(nextPanel);
    }
    if (anchorChanged) {
      appliedAnchor.current = nextAnchor;
      instance.setAnchor(nextAnchor);
    }
  });
  return plume;
}

function resolveElement(target: HTMLElement | ElementRef): HTMLElement | null {
  return isRef(target) ? target.current : target;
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

function sameBridgeSteps(
  a: readonly HTMLElement[] | undefined,
  b: readonly HTMLElement[] | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.length !== b.length) {
    return false;
  }
  return a.every((element, index) => element === b[index]);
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
    if (!sameBridgeSteps(appliedSteps.current, nextSteps)) {
      appliedSteps.current = nextSteps;
      instance.setSteps(nextSteps ?? []);
    }
    if (step !== appliedStep.current) {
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
 * style・edge・axis・source・layers は初回マウント時の値が使われ，progress 変更時は滑らかに追従する．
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
  const swell = useAttachment(ref, (element) => {
    const resolvedSource: SwellSource | undefined =
      source === undefined ? undefined : isRef(source) ? source.current : source;
    appliedProgress.current = progress;
    return createSwell(element, {
      ...settings,
      style,
      edge,
      axis,
      ...(resolvedSource !== undefined && { source: resolvedSource }),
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
    if (progress !== appliedProgress.current) {
      appliedProgress.current = progress;
      if (progress !== undefined) {
        instance.to(progress);
      }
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
