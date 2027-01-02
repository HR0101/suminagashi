// 要素を指やマウスで動かす．指に1対1で追従し，離すと速度を引き継いで滑るか，指定した位置に収まる．

import {
  applyRubberBand,
  clamp,
  findNearest,
  invertRubberBand,
  VelocityTracker,
  type DragBounds,
  type DragPoint,
} from "./dragMath.js";
import type { Motion, MotionElement, MotionValues } from "./motion.js";
import { Spring, type SpringConfig } from "./springSolver.js";

export type DragAxis = "both" | "x" | "y";

/** 離した瞬間の状態．projected は，滑った先の位置を範囲内に収めた値． */
export interface DragRelease {
  x: number;
  y: number;
  velocityX: number;
  velocityY: number;
  projectedX: number;
  projectedY: number;
  /** pointercancel や lostpointercapture 等で操作が打ち切られた場合は true． */
  canceled: boolean;
}

export interface DragOptions {
  /** 動かせる向き．既定は "both"． */
  axis?: DragAxis | undefined;
  /**
   * 動かせる範囲．要素を渡すと，その内側に収める（ドラッグの開始時に大きさを読む）．
   * 関数を渡すと，ドラッグを始めるたびに呼ばれる．
   */
  bounds?: DragBounds | HTMLElement | (() => DragBounds | HTMLElement | null) | undefined;
  /** ドラッグを開始できる要素または CSS セレクタ．省くと要素全体で開始する． */
  handle?: string | Element | undefined;
  /** ドラッグを開始しない子要素の CSS セレクタ． */
  ignore?: string | undefined;
  /** 範囲を越えて引ける最大の距離（px）．0にすると端で止まる． */
  overdrag?: number | undefined;
  /** 離したあとに滑る長さ（秒）．速度にこの値を掛けた距離だけ進む．0にすると滑らない． */
  glide?: number | undefined;
  /** 離したあとに収まる位置．候補の一覧か，位置を決める関数を渡す． */
  snapTo?: readonly DragPoint[] | ((release: Readonly<DragRelease>) => DragPoint) | undefined;
  /** 収まる位置や端へ戻るときのばね．省いた項目は animate で指定した値を使う． */
  releaseSpring?: Partial<SpringConfig> | undefined;
  onStart?: (() => void) | undefined;
  onMove?: ((point: Readonly<DragPoint>) => void) | undefined;
  onEnd?: ((release: Readonly<DragRelease>) => void) | undefined;
  /** 操作が打ち切られたときに呼ばれる．省いた場合は onEnd が canceled: true で呼ばれる． */
  onCancel?: ((release: Readonly<DragRelease>) => void) | undefined;
}

export interface Drag {
  /** 実際に動かしている間だけ true になる．押しただけの段階では false のまま． */
  readonly isDragging: boolean;
  /** 設定を変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る． */
  configure(options: DragOptions): void;
  /** ドラッグ中であれば操作を打ち切って終了する． */
  cancel(): void;
  /** ドラッグ操作の有効・無効を切り替える． */
  setEnabled(enabled: boolean): void;
  /** イベントの受け取りをやめ，要素のスタイルを元に戻す． */
  dispose(): void;
}

const DEFAULT_OVERDRAG = 90;
const DEFAULT_GLIDE_SECONDS = 0.25;
// 押したあと，この距離（px）を超えて動いたらドラッグとみなす．
const START_DISTANCE = 4;
const PRIMARY_BUTTON = 0;
// ドラッグの直後に届くクリックを無視する時間．
const CLICK_GRACE_MS = 50;
const TOUCH_ACTIONS: Readonly<Record<DragAxis, string>> = { both: "none", x: "pan-y", y: "pan-x" };
// 文字の入力や選択が必要な要素の上では，ドラッグを始めない．
const EDITABLE_SELECTOR =
  "input, textarea, select, [contenteditable]:not([contenteditable=false i])";
// 編集できる範囲の中でも，これを付けた部分は編集できない．
const READ_ONLY_SELECTOR = "[contenteditable=false i]";

const activeDrags = new WeakMap<Motion<MotionElement>, Drag>();

function sanitizeNonNegative(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(value, 0) : fallback;
}

/**
 * 押した場所から要素自身までを，内側から順に返す．Shadow DOM の中からも外へたどる．
 * 要素の外側にある祖先は，取っ手や除外，編集できるかどうかの判定に含めない．
 */
function* listPressedElements(event: Event, element: MotionElement): Generator<Element> {
  for (const node of event.composedPath()) {
    if (node instanceof Element) {
      yield node;
      if (node === element) {
        return;
      }
    }
  }
}

/** 押した場所から要素自身までのどこかに，条件に合うものがあるかどうか． */
function isPressedOn(event: Event, element: MotionElement, matcher: string | Element): boolean {
  for (const node of listPressedElements(event, element)) {
    if (typeof matcher === "string" ? node.matches(matcher) : node === matcher) {
      return true;
    }
  }
  return false;
}

/** 押した場所で文字を入力できるかどうか．最も内側の指定に従う． */
function isPressedOnEditable(event: Event, element: MotionElement): boolean {
  for (const node of listPressedElements(event, element)) {
    if (node.matches(EDITABLE_SELECTOR)) {
      return true;
    }
    if (node.matches(READ_ONLY_SELECTOR)) {
      return false;
    }
  }
  return false;
}

/**
 * animate で作った動きに，ドラッグの操作を付ける．
 * @param motion ドラッグ操作を付ける Motion インスタンス．
 * @param initialOptions 軸・範囲・滑り・スナップ等の初期設定．
 * @returns 設定変更と破棄を行う Drag コントローラ．
 */
export function enableDrag(
  motion: Motion<MotionElement>,
  initialOptions: DragOptions = {},
): Drag {
  activeDrags.get(motion)?.dispose();
  const { element } = motion;
  const { style } = element;
  const { touchAction, userSelect, webkitUserSelect } = style;
  const tracker = new VelocityTracker();
  let options: DragOptions = {};
  let usesX = true;
  let usesY = true;
  let isEnabled = true;
  let isDisposed = false;
  let pointerId: number | undefined;
  let isDragging = false;
  let clientX = 0;
  let clientY = 0;
  // 指の位置に足すと，範囲による補正をかける前の要素の位置になる値．
  let grabX = 0;
  let grabY = 0;
  let interruptedTarget: MotionValues | undefined;
  let clearClickSuppression: (() => void) | undefined;
  let bounds: Required<DragBounds> = resolveBounds(motion, undefined);

  function configure(next: DragOptions): void {
    if (isDisposed) {
      return;
    }
    options = { ...options, ...next };
    const axis = options.axis ?? "both";
    usesX = axis !== "y";
    usesY = axis !== "x";
    style.touchAction = TOUCH_ACTIONS[axis];
  }

  function handleDown(event: PointerEvent): void {
    const isIgnored = options.ignore ? isPressedOn(event, element, options.ignore) : false;
    const isOnHandle = options.handle ? isPressedOn(event, element, options.handle) : true;
    if (
      !isEnabled ||
      isDisposed ||
      pointerId !== undefined ||
      !event.isPrimary ||
      event.button !== PRIMARY_BUTTON ||
      isPressedOnEditable(event, element) ||
      isIgnored ||
      !isOnHandle
    ) {
      return;
    }
    pointerId = event.pointerId;
    clientX = event.clientX;
    clientY = event.clientY;
    catchMotion();
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleCancel);
  }

  function handleMove(event: PointerEvent): void {
    if (event.pointerId !== pointerId) {
      return;
    }
    // 画面の外でボタンを離すと pointerup が届かないことがあるため，ここでも確かめる．
    if (event.buttons === 0) {
      finishUnseenRelease();
      return;
    }
    if (!isDragging) {
      const movedX = usesX ? event.clientX - clientX : 0;
      const movedY = usesY ? event.clientY - clientY : 0;
      if (Math.hypot(movedX, movedY) >= START_DISTANCE) {
        startDrag(event);
      }
      return;
    }
    clientX = event.clientX;
    clientY = event.clientY;
    follow(event.timeStamp);
  }

  function handleUp(event: PointerEvent): void {
    if (event.pointerId !== pointerId) {
      return;
    }
    if (!isDragging) {
      cancelPress();
      return;
    }
    const velocity = tracker.estimate(event.timeStamp);
    endPress();
    suppressNextClick();
    release(velocity);
  }

  /** 画面の外で離されていた場合．いつ離したかは分からないため，速度は引き継がずに収める． */
  function finishUnseenRelease(): void {
    if (!isDragging) {
      cancelPress();
      return;
    }
    endPress();
    release({ x: 0, y: 0 });
  }

  /** スクロールへの切り替えや要素の削除などで，ブラウザが操作を打ち切った場合． */
  function handleCancel(event: PointerEvent): void {
    if (event.pointerId === pointerId) {
      cancelPress();
    }
  }

  /** 動いている途中で押されたら，その場で止める． */
  function catchMotion(): void {
    const x = motion.get("x");
    const y = motion.get("y");
    const target = pickAxes(motion.getTarget("x"), motion.getTarget("y"));
    motion.setHeld(true);
    if (x !== (target.x ?? x) || y !== (target.y ?? y)) {
      interruptedTarget = target;
      motion.set(pickAxes(x, y));
    }
  }

  /** ドラッグで動かす向きだけを取り出す．動かさない向きは，続いている動きに任せる． */
  function pickAxes(x: number, y: number): MotionValues {
    return { ...(usesX && { x }), ...(usesY && { y }) };
  }

  const handleDownListener: EventListener = (event) => handleDown(event as PointerEvent);
  const handleCancelListener: EventListener = (event) => handleCancel(event as PointerEvent);

  function startDrag(event: PointerEvent): void {
    const x = motion.get("x");
    const y = motion.get("y");
    const overdrag = sanitizeNonNegative(options.overdrag, DEFAULT_OVERDRAG);
    isDragging = true;
    interruptedTarget = undefined;
    bounds = resolveBounds(motion, options.bounds);
    // ドラッグと判定した地点を基準にし，判定までに動いた分だけ要素が飛ぶのを防ぐ．
    grabX = invertRubberBand(x, bounds.left, bounds.right, overdrag) - event.clientX;
    grabY = invertRubberBand(y, bounds.top, bounds.bottom, overdrag) - event.clientY;
    tracker.reset();
    tracker.add(event.timeStamp, x, y);
    element.addEventListener("lostpointercapture", handleCancelListener);
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // 合成イベントや切り離し直後の要素では失敗することがあるため，リスナーは維持して継続する．
    }
    options.onStart?.();
  }

  function follow(timeMs: number): void {
    const overdrag = sanitizeNonNegative(options.overdrag, DEFAULT_OVERDRAG);
    motion.set(
      pickAxes(
        applyRubberBand(clientX + grabX, bounds.left, bounds.right, overdrag),
        applyRubberBand(clientY + grabY, bounds.top, bounds.bottom, overdrag),
      ),
    );
    // 指ではなく表示位置の速度を記録し，端で重くなっている間の速度も自然に引き継ぐ．
    const currentX = motion.get("x");
    const currentY = motion.get("y");
    tracker.add(timeMs, currentX, currentY);
    options.onMove?.({ x: currentX, y: currentY });
  }

  function release(velocity: DragPoint, canceled = false): void {
    const x = motion.get("x");
    const y = motion.get("y");
    // 動きを減らす設定では，離した場所から遠くへ飛ばさない．
    const glide = motion.isReduced() ? 0 : sanitizeNonNegative(options.glide, DEFAULT_GLIDE_SECONDS);
    const glideX = x + velocity.x * glide;
    const glideY = y + velocity.y * glide;
    const result: DragRelease = {
      x,
      y,
      velocityX: velocity.x,
      velocityY: velocity.y,
      projectedX: clamp(glideX, bounds.left, bounds.right),
      projectedY: clamp(glideY, bounds.top, bounds.bottom),
      canceled,
    };
    const target = canceled
      ? { x: result.projectedX, y: result.projectedY }
      : chooseTarget(result);
    if (usesX) {
      settleAxis("x", target.x, glideX, velocity.x, glide);
    }
    if (usesY) {
      settleAxis("y", target.y, glideY, velocity.y, glide);
    }
    if (canceled && options.onCancel) {
      options.onCancel(result);
      return;
    }
    options.onEnd?.(result);
  }

  function chooseTarget(result: DragRelease): DragPoint {
    const { snapTo } = options;
    if (typeof snapTo === "function") {
      return snapTo(result);
    }
    return findNearest(snapTo ?? [], result.projectedX, result.projectedY);
  }

  /** 滑った先がそのまま目標なら減速するだけ，そうでなければばねで引き寄せる． */
  function settleAxis(
    axis: "x" | "y",
    target: number,
    glideTarget: number,
    velocity: number,
    glide: number,
  ): void {
    let spring = options.releaseSpring;
    let startVelocity = velocity;
    const isFreeGlide = options.snapTo === undefined && target === glideTarget;
    if (isFreeGlide) {
      // 臨界減衰のばねで，目標を「速度×滑る秒数」先に置くと，指数的に減速する動きと一致する．
      // 滑らない設定で速度を残すと行き過ぎてから戻るため，その場合は速度を捨てる．
      spring = glide > 0 ? new Spring({ response: 2 * Math.PI * glide, dampingRatio: 1 }) : spring;
      startVelocity = glide > 0 ? velocity : 0;
    }
    motion.to({ [axis]: target }, { velocity: { [axis]: startVelocity }, ...(spring && { spring }) });
  }

  /** 押しただけで離した場合や，操作が打ち切られた場合に，元の動きへ戻す． */
  function cancelPress(): void {
    const wasDragging = isDragging;
    const target = interruptedTarget;
    endPress();
    if (wasDragging) {
      release({ x: 0, y: 0 }, true);
    } else if (target) {
      motion.to(target);
    }
  }

  function endPress(): void {
    const capturedId = pointerId;
    pointerId = undefined;
    isDragging = false;
    interruptedTarget = undefined;
    window.removeEventListener("pointermove", handleMove);
    window.removeEventListener("pointerup", handleUp);
    window.removeEventListener("pointercancel", handleCancel);
    element.removeEventListener("lostpointercapture", handleCancelListener);
    if (capturedId !== undefined) {
      try {
        if (element.hasPointerCapture(capturedId)) {
          element.releasePointerCapture(capturedId);
        }
      } catch {
        // 既にキャプチャが失われている場合は無視する．
      }
    }
    motion.setHeld(false);
  }

  /** ドラッグの終わりをボタンなどのクリックと取り違えないようにする． */
  function suppressNextClick(): void {
    clearClickSuppression?.();
    const listenerOptions = { capture: true };
    const suppress = (event: Event): void => {
      if (
        typeof Node !== "undefined" &&
        event.target instanceof Node &&
        !element.contains(event.target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      clearClickSuppression?.();
    };
    const timer = setTimeout(() => clearClickSuppression?.(), CLICK_GRACE_MS);
    clearClickSuppression = () => {
      clearTimeout(timer);
      window.removeEventListener("click", suppress, listenerOptions);
      clearClickSuppression = undefined;
    };
    window.addEventListener("click", suppress, listenerOptions);
  }

  configure(initialOptions);
  // Safari は接頭辞の付いた名前だけに対応しているため，両方を指定する．
  style.userSelect = "none";
  style.webkitUserSelect = "none";
  element.addEventListener("pointerdown", handleDownListener);
  element.addEventListener("dragstart", preventDefault);

  const dispose = (): void => {
    if (isDisposed) {
      return;
    }
    isDisposed = true;
    unsubscribeDispose();
    if (activeDrags.get(motion) === controller) {
      activeDrags.delete(motion);
    }
    clearClickSuppression?.();
    if (pointerId !== undefined) {
      endPress();
    }
    element.removeEventListener("pointerdown", handleDownListener);
    element.removeEventListener("dragstart", preventDefault);
    Object.assign(style, { touchAction, userSelect, webkitUserSelect });
  };

  const controller: Drag = {
    get isDragging() {
      return isDragging;
    },
    configure,
    cancel() {
      if (pointerId !== undefined) {
        cancelPress();
      }
    },
    setEnabled(enabled: boolean) {
      isEnabled = enabled;
      if (!enabled && pointerId !== undefined) {
        cancelPress();
      }
    },
    dispose,
  };

  const unsubscribeDispose = motion.onDispose(dispose);
  activeDrags.set(motion, controller);
  return controller;
}

function preventDefault(event: Event): void {
  event.preventDefault();
}

/** 動かせる範囲を，元の位置からのずれで求める． */
function resolveBounds(
  motion: Motion<MotionElement>,
  source: DragOptions["bounds"],
): Required<DragBounds> {
  const bounds = (typeof source === "function" ? source() : source) ?? {};
  if (!("getBoundingClientRect" in bounds)) {
    return sortBounds(
      toLimit(bounds.left, -Infinity),
      toLimit(bounds.right, Infinity),
      toLimit(bounds.top, -Infinity),
      toLimit(bounds.bottom, Infinity),
    );
  }
  const outer = bounds.getBoundingClientRect();
  const inner = motion.element.getBoundingClientRect();
  const x = motion.get("x");
  const y = motion.get("y");
  // 範囲より要素が大きい場合は，左右や上下が逆転する．
  return sortBounds(
    x + outer.left - inner.left,
    x + outer.right - inner.right,
    y + outer.top - inner.top,
    y + outer.bottom - inner.bottom,
  );
}

/** 省いた側や，有限でない値を渡された側には，制限を設けない． */
function toLimit(value: number | undefined, unlimited: number): number {
  return value !== undefined && Number.isFinite(value) ? value : unlimited;
}

/** 逆転している範囲は，小さい方を最小値にする． */
function sortBounds(
  left: number,
  right: number,
  top: number,
  bottom: number,
): Required<DragBounds> {
  return {
    left: Math.min(left, right),
    right: Math.max(left, right),
    top: Math.min(top, bottom),
    bottom: Math.max(top, bottom),
  };
}
