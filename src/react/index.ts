"use client";
// コア，融合，境界線を React から使うための薄いフック．
// 動きは要素に直接書き込むため，アニメーション中に再レンダリングは起こらない．

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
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
import { createRipple, type Ripple, type RippleOptions } from "../ripple/ripple.js";
import { createTide, type Tide, type TideOptions } from "../tide/tide.js";
import { createVeil, type Veil, type VeilOptions } from "../veil/veil.js";

type ElementRef = RefObject<HTMLElement | null>;

export interface DragHookOptions extends Omit<DragOptions, "bounds"> {
  /** 動かせる範囲．範囲にする要素の ref も渡せる． */
  bounds?: DragOptions["bounds"] | ElementRef | undefined;
}

export interface FluidShapeHookOptions extends Omit<FluidShapeOptions, "bondTo"> {
  /** 糸で結ぶ相手の要素の ref．省くと，登録されているすべての要素と結ばれる． */
  bondTo?: readonly ElementRef[];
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

function isRef(bounds: DragHookOptions["bounds"]): bounds is ElementRef {
  return typeof bounds === "object" && "current" in bounds;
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
