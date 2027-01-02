// UIデザインの名前から，合う液体パターンを選んで要素に付ける．
// パターンごとに異なる操作を「値を渡す・1回動かす・元に戻す・操作と連動する」の4つにそろえる．

import { createBead, type Bead, type BeadStyle } from "../bead/index.js";
import { createBleed, type Bleed, type BleedStyle } from "../bleed/index.js";
import { createBlot, type Blot, type BlotStyle } from "../blot/index.js";
import { createBridge, type Bridge } from "../bridge/index.js";
import { createBrim, type Brim } from "../brim/index.js";
import { clampFinite, toLocalPoint } from "../core/backdrop.js";
import { reportTaskError, startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { prefersReducedMotion } from "../core/motionPreference.js";
import { createCrest, type Crest, type CrestStyle } from "../crest/index.js";
import { createDrip, type Drip, type DripStyle } from "../drip/index.js";
import { createFlow, type Flow } from "../flow/index.js";
import { createFluid, type Fluid } from "../fluid/index.js";
import { createLens, type Lens, type LensStyle } from "../lens/index.js";
import { createPlume, type Plume, type PlumeStyle } from "../plume/index.js";
import { createRipple, type Ripple, type RippleStyle } from "../ripple/index.js";
import { createSeam, type Seam, type SeamStyle } from "../seam/index.js";
import { createSplash, type Splash, type SplashStyle } from "../splash/index.js";
import { createSwell, type Swell, type SwellStyle } from "../swell/index.js";
import { createSwirl, type Swirl, type SwirlStyle } from "../swirl/index.js";
import { createTide, type Tide } from "../tide/index.js";
import { createVeil, type Veil } from "../veil/index.js";
import { createWake, type Wake, type WakeStyle } from "../wake/index.js";
import { createWeir, type Weir, type WeirStyle } from "../weir/index.js";
import { createWell, type Well, type WellStyle } from "../well/index.js";
import { getLiquidRecipe, type LiquidPatternName, type LiquidRecipe } from "./catalog.js";

export type AnyLiquidInstance =
  | Fluid
  | Flow
  | Ripple
  | Veil
  | Tide
  | Swirl
  | Bead
  | Wake
  | Brim
  | Plume
  | Bridge
  | Swell
  | Splash
  | Bleed
  | Blot
  | Crest
  | Seam
  | Well
  | Lens
  | Weir
  | Drip;

/** 液体で表す実際のデータ． */
export interface LiquidData {
  /**
   * 1つの値．割合を表す型では 0〜max，項目を選ぶ型（flow, bridge, lens, well）では項目の番号（0から）．
   * drip では，雫が落ちる横の位置になる．入力中を示す typing では，0.5以上のときに点を出す．
   */
  value?: number | undefined;
  /** 値の列．グラフ（weir），波形（crest），割合の比較（tide）で使い，value より優先する． */
  values?: readonly number[] | undefined;
  /** 満杯とみなす値．value の既定は 1，values の既定は，グラフでは列の中の最大値，波形では 1． */
  max?: number | undefined;
}

/** attachLiquid の共通オプション． */
export interface AttachLiquidOptions extends LiquidData {
  /** 使うパターンを，名前から選ばずに直接指定する．style と操作との連動も，そのパターンの既定になる． */
  pattern?: LiquidPatternName | undefined;
  /** パターン固有のスタイル（例: "ink", "marker", "bars", "spotlight"）． */
  style?: string | undefined;
  /** 液体の色．既定は半透明の墨． */
  fill?: string | undefined;
  /** クリックやポインタの動きに合わせて，自動で動かすかどうか．既定は true． */
  autoBind?: boolean | undefined;
  /**
   * 対象となる項目（タブ，手順，点など）．要素の一覧か，要素の中を探すCSSセレクタで渡す．
   * fluid, flow, bridge, lens では，渡さないと何も描かない．
   */
  items?: string | ArrayLike<HTMLElement> | undefined;
}

/** update で変えられる内容． */
export type LiquidChanges = Pick<AttachLiquidOptions, "value" | "values" | "max" | "items">;

/** attachLiquid の戻り値．どのパターンでも同じ方法で操作できる． */
export interface LiquidAttachment {
  readonly design: string;
  readonly recipe: LiquidRecipe;
  readonly pattern: LiquidPatternName;
  /** パターンそのもの．固有の操作をしたいときに使う． */
  readonly instance: AnyLiquidInstance;
  /** 1回だけ動かす．value を渡すと，その値まで動かす．データを表す型では，省くと値を変えずに揺らす． */
  trigger(value?: number): void;
  /** データや項目を変える．渡さなかった項目は今のまま残る．value だけを渡すと，前の values に替わる． */
  update(changes: LiquidChanges): void;
  /** trigger や操作による変化を取り消し，最後に渡したデータの状態に戻す． */
  clear(): void;
  /** 指示した動きが終わるまで待つ．途中で破棄されると false になる． */
  settled(): Promise<boolean>;
  /** 指示した動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void;
  /** 連動と描画をやめ，要素を元に戻す．何度呼んでもよい． */
  dispose(): void;
}

interface DriverContext {
  readonly element: HTMLElement;
  readonly style: string | undefined;
  /** 利用者が指定した色．なければ既定の色． */
  readonly fill: string;
  /** 利用者が指定した色． */
  readonly givenFill: string | undefined;
  readonly isBound: boolean;
  readonly items: readonly HTMLElement[];
  readonly data: LiquidData;
  /** 値を渡されていないときに表す割合（0〜1）． */
  readonly initialLevel: number;
}

/** パターンごとに異なる操作を，そろえた形で呼ぶためのつなぎ役． */
interface LiquidDriver {
  readonly instance: AnyLiquidInstance;
  /** データの状態へ動かす．データを受け取らないパターンにはない． */
  apply?(data: LiquidData): void;
  /** 表すデータそのものが変わったときに呼ぶ．1回だけ動かすときと同じ動きでよければ省く． */
  sync?(data: LiquidData): void;
  /** 値を渡さずに trigger したときの動き． */
  pulse?(): void;
  /** 操作による変化を取り消し，data の状態に戻す． */
  reset(data: LiquidData): void;
  setItems?(items: readonly HTMLElement[], data: LiquidData): void;
  /** 操作と連動させる．パターン自身が操作を受け取る場合はない． */
  bind?(signal: AbortSignal): void;
  /** つなぎ役が自分で進めている動きを止める． */
  stop?(): void;
}

const DEFAULT_FILL = "rgba(20, 24, 28, 0.22)";
const TIDE_COLORS = ["rgba(31, 75, 115, 0.28)", "rgba(20, 24, 28, 0.14)"] as const;
const HIDDEN = "transparent";
// 境目からこの距離（px）までを，つかめる範囲とする．
const SEAM_GRAB_RANGE = 24;
const WELL_INSET = 0.15;
/** 航跡が要素を横切るのにかける秒数． */
const SWEEP_SECONDS = 0.45;
const ITEM_PATTERNS: ReadonlySet<LiquidPatternName> = new Set(["fluid", "flow", "bridge", "lens"]);
// 中に要素を置いても表示されないため，液体を描けない要素．
const CHILDLESS_TAGS =
  /^(AUDIO|BR|CANVAS|HR|IFRAME|IMG|INPUT|METER|PROGRESS|SELECT|TEXTAREA|VIDEO)$/i;
const SELECTED_ITEM =
  '[aria-selected="true"],[aria-checked="true"],[aria-current]:not([aria-current="false"]),input:checked';
// 状態を割合で表せる入力欄．文字の入力欄や，上限のわからない数値の入力欄は含めない．
const LEVEL_INPUT =
  'input[type="checkbox"],input[type="radio"],input[type="range"],input[type="number"][max]';
const SCROLLABLE = /^(auto|scroll|overlay)$/;
const PRESSED = '[aria-checked="true"],[aria-pressed="true"]';
const DATA_PREFIX = "suminagashi";

function hasData({ value, values }: LiquidData): boolean {
  return value !== undefined || values !== undefined;
}

/** value を 0〜1 の割合に直す．値がなければ undefined を返す． */
function toRatio({ value, max }: LiquidData): number | undefined {
  return value === undefined ? undefined : clampFinite(value / toMax(max), 0, 1, 0);
}

function toMax(max: number | undefined): number {
  return max !== undefined && Number.isFinite(max) && max > 0 ? max : 1;
}

/** 今選ばれている項目の番号を，HTMLの状態から読む．見つからなければ -1 を返す． */
function findSelectedIndex(items: readonly HTMLElement[]): number {
  return items.findIndex(
    (item) => item.matches(SELECTED_ITEM) || item.querySelector(SELECTED_ITEM) !== null,
  );
}

function findItemIndex(items: readonly HTMLElement[], event: Event): number {
  return items.findIndex((item) => item.contains(event.target as Node));
}

/** 0〜1 の度合いで表すパターン（開閉や広がり）のつなぎ役． */
function driveLevel(
  instance: AnyLiquidInstance,
  { element, data, initialLevel }: DriverContext,
  moveTo: (level: number) => void,
): LiquidDriver & { getLevel(): number } {
  let level = toRatio(data) ?? initialLevel;
  const move = (next: number): void => {
    level = next;
    moveTo(next);
  };
  const toggle = (): void => move(level < 0.5 ? 1 : 0);
  return {
    instance,
    apply: (next) => move(toRatio(next) ?? level),
    pulse: toggle,
    reset: (next) => move(toRatio(next) ?? initialLevel),
    bind: (signal) => element.addEventListener("click", toggle, { signal }),
    getLevel: () => level,
  };
}

function driveFluid({ element, fill, items }: DriverContext): LiquidDriver {
  const fluid = createFluid(element, { fill });
  const setItems = (next: readonly HTMLElement[]): void => {
    fluid.clear();
    next.forEach((item) => fluid.add(item));
  };
  setItems(items);
  return {
    instance: fluid,
    pulse: () => fluid.refresh(),
    reset: () => fluid.refresh(),
    setItems,
  };
}

function driveFlow({ element, fill, items: firstItems, data }: DriverContext): LiquidDriver {
  const flow = createFlow(element, { fill });
  let items = firstItems;
  const findItem = ({ value }: LiquidData): HTMLElement | undefined => {
    const selected = findSelectedIndex(items);
    return items[Math.round(clampFinite(value, 0, items.length - 1, selected))];
  };
  flow.select(findItem(data) ?? null, { immediate: true });
  return {
    instance: flow,
    apply: (next) => flow.select(findItem(next) ?? null),
    pulse: () => flow.refresh(),
    reset: (next) => flow.select(findItem(next) ?? null),
    setItems(nextItems, next) {
      items = nextItems;
      const { activeElement } = flow;
      const kept = activeElement && items.includes(activeElement) ? activeElement : null;
      flow.select(findItem(next) ?? kept);
    },
    bind: (signal) =>
      element.addEventListener(
        "click",
        (event) => {
          const item = items[findItemIndex(items, event)];
          if (item) {
            flow.select(item);
          }
        },
        { signal },
      ),
  };
}

function driveBridge({ element, fill, items: firstItems, data }: DriverContext): LiquidDriver {
  let items = firstItems;
  /** 途中の手順がわからなければ，すべての項目をつなぐ． */
  const findStep = ({ value }: LiquidData): number => {
    const selected = findSelectedIndex(items);
    const last = Math.max(items.length - 1, 0);
    return clampFinite(value ?? (selected < 0 ? last : selected), 0, last, last);
  };
  const bridge = createBridge(element, { fill, steps: items, step: findStep(data) });
  const show = (next: LiquidData): void => bridge.toStep(findStep(next));
  return {
    instance: bridge,
    apply: show,
    pulse: () => bridge.pulse(),
    reset: show,
    setItems(nextItems, next) {
      items = nextItems;
      bridge.setSteps(items);
      show(next);
    },
  };
}

function driveLens({ element, style, fill, items: firstItems, data }: DriverContext): LiquidDriver {
  let items = firstItems;
  const isDock = (style ?? "dock") === "dock";
  /** dock で，ポインタが離れている間も拡大しておく位置． */
  let restFocus: number | null = null;
  const findActive = ({ value }: LiquidData): number =>
    value ?? Math.max(findSelectedIndex(items), 0);
  /** 項目の数がわからない間は，点を見せない． */
  const readLook = (): { count: number; fill: string } => ({
    count: Math.max(items.length, 1),
    fill: items.length > 0 ? fill : HIDDEN,
  });
  const lens = createLens(element, {
    ...readLook(),
    style: style as LensStyle | undefined,
    activeIndex: findActive(data),
  });
  const show = (next: LiquidData): void => {
    // dock には選択の印がないため，番号で示した点を拡大する．
    restFocus = isDock ? (next.value ?? null) : null;
    lens.setFocus(restFocus);
    lens.setActive(findActive(next));
  };
  show(data);
  return {
    instance: lens,
    apply: show,
    pulse() {
      if (items.length > 0) {
        lens.push();
      }
    },
    reset: show,
    setItems(nextItems, next) {
      items = nextItems;
      lens.configure(readLook());
      show(next);
    },
    bind(signal) {
      element.addEventListener(
        "pointermove",
        ({ clientX, clientY }) => {
          if (items.length === 0) {
            return;
          }
          // 描く点の数には上限があるため，項目の数ではなく，実際の点の数から間隔を求める．
          const interval = element.clientWidth / (lens.getSnapshot().count + 1);
          lens.setFocus(toLocalPoint(element, clientX, clientY).x / interval - 1);
        },
        { signal },
      );
      element.addEventListener("pointerleave", () => lens.setFocus(restFocus), { signal });
      element.addEventListener(
        "click",
        (event) => {
          const index = findItemIndex(items, event);
          if (index >= 0) {
            lens.setActive(index);
          }
        },
        { signal },
      );
    },
  };
}

function driveWell({ element, style, fill, items: firstItems, data }: DriverContext): LiquidDriver {
  const well = createWell(element, { style: style as WellStyle | undefined, fill });
  let items = firstItems;
  /** 注目している項目の番号．閉じているときは -1．項目があとから届くことがあるため，範囲には収めない． */
  let current = -1;
  const focus = (index: number): void => {
    current = index;
    const item = items[Math.min(index, items.length - 1)];
    if (item) {
      well.focusElement(item);
      return;
    }
    const { clientWidth: width, clientHeight: height } = element;
    well.focusRect({
      x: width * WELL_INSET + element.scrollLeft,
      y: height * WELL_INSET + element.scrollTop,
      width: width * (1 - WELL_INSET * 2),
      height: height * (1 - WELL_INSET * 2),
    });
  };
  const close = (): void => {
    current = -1;
    well.clear();
  };
  /** 次の項目へ移り，最後まで進んだら閉じる． */
  const advance = (): void => {
    if (current + 1 < Math.max(items.length, 1)) {
      focus(current + 1);
    } else {
      close();
    }
  };
  const show = ({ value }: LiquidData): void => {
    if (value === undefined) {
      close();
    } else {
      focus(Math.round(clampFinite(value, 0, Number.MAX_SAFE_INTEGER, 0)));
    }
  };
  if (data.value !== undefined) {
    show(data);
  }
  return {
    instance: well,
    apply: show,
    pulse: advance,
    reset: show,
    setItems(nextItems) {
      items = nextItems;
      if (current >= 0) {
        focus(current);
      }
    },
    bind: (signal) => element.addEventListener("click", advance, { signal }),
  };
}

/** 比べる量の列．負の値や数値でない値は0とみなす．使える値が1つもなければ，何も表さない． */
function toShares(values: readonly number[]): readonly number[] {
  return values.some(Number.isFinite)
    ? values.map((value) => clampFinite(value, 0, Number.MAX_SAFE_INTEGER, 0))
    : [];
}

/** 割合の比較．データが渡されるまでは，架空の割合を見せないように透明にしておく． */
function driveTide({ element, givenFill, data }: DriverContext): LiquidDriver {
  const colors = [givenFill ?? TIDE_COLORS[0], TIDE_COLORS[1]];
  const tide = createTide(element, { colors: [HIDDEN], values: [1, 1] });
  let isShown = false;
  const show = (next: LiquidData): void => {
    const ratio = toRatio(next);
    const shares = next.values
      ? toShares(next.values)
      : ratio === undefined
        ? []
        : [ratio, 1 - ratio];
    if (shares.length === 0) {
      isShown = false;
      tide.configure({ colors: [HIDDEN] });
    } else if (isShown) {
      tide.to(shares);
    } else {
      isShown = true;
      tide.configure({ colors });
      tide.set(shares);
    }
  };
  show(data);
  const pulse = (): void => {
    if (isShown) {
      tide.push(0);
    }
  };
  return { instance: tide, apply: show, pulse, reset: show };
}

/** グラフ．データが渡されるまでは何も描かない． */
function driveWeir({ element, style, fill, data }: DriverContext): LiquidDriver {
  const readSeries = (next: LiquidData): { values: readonly number[]; maxValue: number } => {
    const ratio = toRatio(next);
    if (next.values) {
      return { values: next.values, maxValue: next.max ?? 0 };
    }
    return { values: ratio === undefined ? [] : [ratio], maxValue: 1 };
  };
  const weir = createWeir(element, {
    style: style as WeirStyle | undefined,
    fill,
    ...readSeries(data),
  });
  const show = (next: LiquidData): void => {
    const { values, maxValue } = readSeries(next);
    weir.configure({ maxValue });
    weir.setValues(values);
  };
  return { instance: weir, apply: show, pulse: () => weir.push(), reset: show };
}

function driveCrest({ element, style, fill, data }: DriverContext): LiquidDriver {
  const crest = createCrest(element, { style: style as CrestStyle | undefined, fill });
  const show = (next: LiquidData): void => {
    if (next.values) {
      crest.setValues(next.values.map((value) => value / toMax(next.max)));
    } else {
      crest.setLevel(toRatio(next) ?? 0);
    }
  };
  if (hasData(data)) {
    show(data);
  }
  return { instance: crest, apply: show, pulse: () => crest.push(), reset: show };
}

/** スイッチやつまみ．中に入力欄があれば，その状態に合わせる． */
function driveBead({ element, style, fill, data }: DriverContext): LiquidDriver {
  const input = element.querySelector<HTMLInputElement>(LEVEL_INPUT);
  const readRatio = (next: LiquidData): number => toRatio(next) ?? readInputRatio(element, input);
  const bead = createBead(element, {
    style: style as BeadStyle | undefined,
    fill,
    value: readRatio(data),
  });
  const show = (next: LiquidData): void => bead.to(readRatio(next));
  return {
    instance: bead,
    apply: show,
    pulse: () => bead.toggle(),
    reset: show,
    bind(signal) {
      if (input) {
        // クリックで切り替えると，ラベルを押したときに入力欄の分と合わせて2回動いてしまう．
        element.addEventListener("input", () => show({}), { signal });
      } else {
        element.addEventListener("click", () => bead.toggle(), { signal });
      }
    },
  };
}

function readInputRatio(element: HTMLElement, input: HTMLInputElement | null): number {
  if (!input) {
    return element.matches(PRESSED) || element.querySelector(PRESSED) ? 1 : 0;
  }
  if (input.type === "checkbox" || input.type === "radio") {
    return input.checked ? 1 : 0;
  }
  const min = input.min === "" ? 0 : Number(input.min);
  const max = input.max === "" ? 100 : Number(input.max);
  return clampFinite((Number(input.value) - min) / (max - min), 0, 1, 0);
}

/** 要素自身か，それを囲む要素のうち，縦にスクロールする最も近いもの．なければページとする． */
function findScroller(element: HTMLElement): HTMLElement | "window" {
  let node: HTMLElement | null = element;
  while (node && node !== document.body && node !== document.documentElement) {
    // 横だけを auto にした要素も，計算後の値では縦が auto になるため，大きさでも見分ける．
    const isHorizontal = node.scrollWidth > node.clientWidth && node.scrollHeight <= node.clientHeight;
    if (SCROLLABLE.test(getComputedStyle(node).overflowY) && !isHorizontal) {
      return node;
    }
    node = node.parentElement;
  }
  return "window";
}

/** 液面．値を渡されている間はその値を表し，なければスクロールに付いていく． */
function driveSwell({ element, style, fill, isBound, data }: DriverContext): LiquidDriver {
  const scroller = isBound ? findScroller(element) : null;
  const swell = createSwell(element, {
    style: style as SwellStyle | undefined,
    fill,
    progress: toRatio(data),
    source: scroller,
  });
  const initialProgress = swell.progress;
  const moveTo = (next: LiquidData): void => swell.to(toRatio(next) ?? initialProgress);
  const show = (next: LiquidData): void => {
    moveTo(next);
    swell.setSource(next.value === undefined ? scroller : null);
  };
  if (data.value !== undefined) {
    swell.setSource(null);
  }
  return { instance: swell, apply: moveTo, sync: show, pulse: () => swell.push(), reset: show };
}

function driveSwirl({ element, style, fill, data }: DriverContext): LiquidDriver {
  const swirl = createSwirl(element, {
    style: style as SwirlStyle | undefined,
    fill,
    progress: toRatio(data) ?? null,
  });
  const show = (next: LiquidData): void => swirl.setProgress(toRatio(next) ?? null);
  return { instance: swirl, apply: show, pulse: () => swirl.pulse(), reset: show };
}

/** 境目．近くをつかんで引くとたわみ，離すと戻る．境目の位置は，データでだけ変わる． */
function driveSeam({ element, style, fill, data }: DriverContext): LiquidDriver {
  const initialRatio = 0.5;
  const seam = createSeam(element, {
    style: style as SeamStyle | undefined,
    fill,
    ratio: toRatio(data) ?? initialRatio,
  });
  const show = (next: LiquidData): void => seam.setRatio(toRatio(next) ?? initialRatio);
  let isGrabbed = false;
  const measure = ({ clientX, clientY }: PointerEvent): { offset: number; focus: number } => {
    const { x, y } = toLocalPoint(element, clientX, clientY);
    return {
      offset: x - seam.getSnapshot().ratio * element.clientWidth,
      focus: y / Math.max(element.clientHeight, 1),
    };
  };
  const letGo = (): void => {
    if (isGrabbed) {
      isGrabbed = false;
      seam.release();
    }
  };
  return {
    instance: seam,
    apply: show,
    pulse: () => seam.push(),
    reset(next) {
      isGrabbed = false;
      seam.release();
      show(next);
    },
    bind(signal) {
      element.addEventListener(
        "pointerdown",
        (event) => {
          isGrabbed = Math.abs(measure(event).offset) <= SEAM_GRAB_RANGE;
        },
        { signal },
      );
      element.addEventListener(
        "pointermove",
        (event) => {
          if (isGrabbed) {
            const { offset, focus } = measure(event);
            seam.pull(offset, focus);
          }
        },
        { signal },
      );
      // 要素の外で離しても，たわんだまま残らないようにする．
      window.addEventListener("pointerup", letGo, { signal });
      window.addEventListener("pointercancel", letGo, { signal });
    },
  };
}

/** 波紋．押した瞬間に広げるため，押す操作のないキーボードでの決定は，別に受け取る． */
function driveRipple({ element, style, fill, isBound }: DriverContext): LiquidDriver {
  const ripple = createRipple(element, {
    style: style as RippleStyle | undefined,
    fill,
    ...(!isBound && { trigger: "manual" }),
  });
  return {
    instance: ripple,
    pulse: () => ripple.drop(),
    reset: () => ripple.clear(),
    bind(signal) {
      const dropOnKeyboardClick = (event: MouseEvent): void => {
        // 回数が0のclickは，ポインタを使わずに起きている．離す操作がないため，塗りも残さない．
        if (event.detail === 0) {
          ripple.drop(undefined, undefined, { hold: false });
        }
      };
      element.addEventListener("click", dropOnKeyboardClick, { signal });
    },
  };
}

/** 雫は1回ごとの動きなので取り消すと消え，入力中を示す点は出したままの状態として扱う． */
function driveDrip({ element, style, fill, data }: DriverContext): LiquidDriver {
  const drip = createDrip(element, { style: style as DripStyle | undefined, fill });
  const isTyping = style === "typing";
  const showTyping = (next: LiquidData): void => drip.setTyping((toRatio(next) ?? 0) >= 0.5);
  const show = (next: LiquidData): void =>
    isTyping ? showTyping(next) : drip.drop(toRatio(next));
  const pulse = (): void =>
    isTyping ? drip.setTyping(!drip.getSnapshot().typing) : drip.drop();
  if (data.value !== undefined) {
    show(data);
  }
  return {
    instance: drip,
    apply: show,
    pulse,
    reset: isTyping ? showTyping : () => drip.clear(),
    bind: (signal) => element.addEventListener("click", pulse, { signal }),
  };
}

/** 航跡．操作がなくても1回だけ動かせるように，要素の中央を横切る跡を描く． */
function driveWake({ element, style, fill, isBound }: DriverContext): LiquidDriver {
  const wake = createWake(element, {
    style: style as WakeStyle | undefined,
    fill,
    ...(!isBound && { trigger: "manual" }),
  });
  let elapsedSeconds = 0;
  const sweep: FrameTask = (deltaSeconds) => {
    elapsedSeconds += deltaSeconds;
    const progress = elapsedSeconds / SWEEP_SECONDS;
    if (progress >= 1) {
      wake.leave();
      return false;
    }
    const place = prefersReducedMotion() ? 0.5 : progress;
    wake.move(
      element.clientWidth * place + element.scrollLeft,
      element.clientHeight / 2 + element.scrollTop,
    );
    return true;
  };
  const stop = (): void => stopTask(sweep);
  return {
    instance: wake,
    pulse() {
      elapsedSeconds = 0;
      // 直後に settled を呼ばれても待てるよう，最初の位置はすぐに置く．
      sweep(0);
      startTask(sweep);
    },
    reset() {
      stop();
      wake.clear();
    },
    stop,
  };
}

function driveBleed(context: DriverContext): LiquidDriver {
  const { element, style, fill, givenFill, data, initialLevel } = context;
  const bleed = createBleed(element, {
    style: style as BleedStyle | undefined,
    // 黒塗りだけは，半透明の既定の色では文字が透けるため，Bleed の既定に任せる．
    fill: style === "redact" ? givenFill : fill,
    progress: toRatio(data) ?? initialLevel,
  });
  const driver = driveLevel(bleed, context, (level) => bleed.setProgress(level));
  // 黒塗りは，重ねている間だけ外す．ほかの塗りは，重ねている間だけ付ける．
  const hoveredProgress = style === "redact" ? 0 : 1;
  return {
    ...driver,
    bind(signal) {
      element.addEventListener("pointerenter", () => bleed.setProgress(hoveredProgress), {
        signal,
      });
      element.addEventListener("pointerleave", () => bleed.setProgress(driver.getLevel()), {
        signal,
      });
    },
  };
}

const DRIVERS: Readonly<Record<LiquidPatternName, (context: DriverContext) => LiquidDriver>> = {
  fluid: driveFluid,
  flow: driveFlow,
  bridge: driveBridge,
  lens: driveLens,
  well: driveWell,
  tide: driveTide,
  weir: driveWeir,
  crest: driveCrest,
  bead: driveBead,
  swell: driveSwell,
  swirl: driveSwirl,
  seam: driveSeam,
  drip: driveDrip,
  bleed: driveBleed,
  blot(context) {
    const { element, style, fill, data } = context;
    const blot = createBlot(element, {
      style: style as BlotStyle | undefined,
      fill,
      progress: toRatio(data),
    });
    return driveLevel(blot, context, (level) => blot.setProgress(level));
  },
  veil(context) {
    const { element, fill, data } = context;
    const veil = createVeil(element, { fill, progress: toRatio(data) });
    return driveLevel(veil, context, (level) => veil.to(level));
  },
  plume(context) {
    const { element, style, fill, data } = context;
    const isOpen = (toRatio(data) ?? 0) >= 0.5;
    const plume = createPlume(element, { style: style as PlumeStyle | undefined, fill, open: isOpen });
    return driveLevel(plume, context, (level) => (level >= 0.5 ? plume.open() : plume.close()));
  },
  ripple: driveRipple,
  splash({ element, style, fill, isBound }) {
    const splash = createSplash(element, {
      style: style as SplashStyle | undefined,
      fill,
      ...(!isBound && { trigger: "manual" }),
    });
    return { instance: splash, pulse: () => splash.burst(), reset: () => splash.clear() };
  },
  wake: driveWake,
  brim({ element, fill, isBound }) {
    const brim = createBrim(element, { fill, ...(!isBound && { trigger: "manual" }) });
    return {
      instance: brim,
      pulse: () => brim.pulse(),
      reset() {
        brim.blur();
        brim.leave();
      },
    };
  },
};

function assertPattern(pattern: string): asserts pattern is LiquidPatternName {
  if (!Object.hasOwn(DRIVERS, pattern)) {
    const names = Object.keys(DRIVERS).join(", ");
    throw new RangeError(`"${pattern}" という液体パターンはありません．使えるのは ${names} です`);
  }
}

function resolveItems(
  element: HTMLElement,
  items: AttachLiquidOptions["items"],
): readonly HTMLElement[] {
  // 空の文字列はセレクタとして使えないため，省いたときと同じに扱う．
  if (!items) {
    return [];
  }
  return Array.from(
    typeof items === "string" ? element.querySelectorAll<HTMLElement>(items) : items,
  );
}

/** 付けても見えない使い方を，開発中に気づけるように知らせる． */
function warnInvisible(
  element: HTMLElement,
  design: string,
  pattern: LiquidPatternName,
  items: readonly HTMLElement[],
): void {
  if (CHILDLESS_TAGS.test(element.tagName)) {
    const name = element.tagName.toLowerCase();
    console.warn(
      `suminagashi: <${name}> の中には "${design}" の液体を描けません．囲む要素に付けてください`,
    );
  }
  if (ITEM_PATTERNS.has(pattern) && items.length === 0) {
    console.warn(
      `suminagashi: "${design}"（${pattern}）は，items に項目の要素を渡すまで何も描きません`,
    );
  }
}

/**
 * UIデザインの名前（UIlearn の300種と，UIサンプルのカテゴリ）に合う液体を，要素に付ける．
 * 割合やグラフの型は value か values，項目を選ぶ型は items を渡すと描き始める．
 */
export function attachLiquid(
  element: HTMLElement,
  design: string,
  options: AttachLiquidOptions = {},
): LiquidAttachment {
  if (!element) {
    throw new TypeError("液体を付ける要素が見つかりません");
  }
  const recipe = getLiquidRecipe(design);
  const pattern = options.pattern ?? recipe.pattern;
  assertPattern(pattern);
  const items = resolveItems(element, options.items);
  warnInvisible(element, design, pattern, items);

  let data: LiquidData = { value: options.value, values: options.values, max: options.max };
  const isBound = options.autoBind ?? true;
  const style = options.style ?? (pattern === recipe.pattern ? recipe.style : undefined);
  const isRecipeLook = pattern === recipe.pattern && style === recipe.style;
  const driver = DRIVERS[pattern]({
    element,
    style,
    fill: options.fill ?? DEFAULT_FILL,
    givenFill: options.fill,
    isBound,
    items,
    data,
    // 別の見た目を指定されたときは，名前に合わせた初期の状態を使わない．
    initialLevel: (isRecipeLook ? recipe.initialLevel : undefined) ?? 0,
  });
  const binding = new AbortController();
  const release = (): void => {
    binding.abort();
    driver.stop?.();
    driver.instance.dispose();
  };
  if (isBound) {
    try {
      driver.bind?.(binding.signal);
    } catch (cause) {
      release();
      throw cause;
    }
  }
  let isDisposed = false;

  return {
    design,
    recipe,
    pattern,
    instance: driver.instance,
    trigger(value) {
      if (isDisposed) {
        return;
      }
      if (value === undefined || !driver.apply) {
        driver.pulse?.();
      } else {
        driver.apply({ value, max: data.max });
      }
    },
    update({ items: nextItems, ...changes }) {
      if (isDisposed) {
        return;
      }
      const hadData = hasData(data);
      // values は value より優先するため，残したままでは，あとから渡した value が無視される．
      const isReplacingValues = changes.value !== undefined && !("values" in changes);
      data = { ...data, ...(isReplacingValues && { values: undefined }), ...changes };
      if (nextItems !== undefined) {
        driver.setItems?.(resolveItems(element, nextItems), data);
      }
      if (Object.keys(changes).length === 0) {
        return;
      }
      if (hasData(data)) {
        (driver.sync ?? driver.apply)?.(data);
      } else if (hadData) {
        driver.reset(data);
      }
    },
    clear() {
      if (!isDisposed) {
        driver.reset(data);
      }
    },
    settled: () => driver.instance.settled(),
    onComplete: (listener) => driver.instance.onComplete(listener),
    dispose() {
      if (!isDisposed) {
        isDisposed = true;
        release();
      }
    },
  };
}

function parseNumber(text: string, name: string): number {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value)) {
    throw new RangeError(`${name} の "${text}" を数値として読めません`);
  }
  return value;
}

/** data-suminagashi-* 属性を，attachLiquid のオプションに直す．空の属性は，省いたものとみなす． */
function readAttributes({ dataset }: HTMLElement): AttachLiquidOptions {
  const read = (name: string): string | undefined =>
    dataset[`${DATA_PREFIX}${name}`]?.trim() || undefined;
  const readNumber = (name: "Value" | "Max"): number | undefined => {
    const text = read(name);
    return text === undefined ? undefined : parseNumber(text, name.toLowerCase());
  };
  return {
    fill: read("Fill"),
    style: read("Style"),
    // 綴りの間違いは，attachLiquid が見つける．
    pattern: read("Pattern") as LiquidPatternName | undefined,
    items: read("Items"),
    value: readNumber("Value"),
    values: read("Values")
      ?.split(",")
      .map((text) => parseNumber(text, "values")),
    max: readNumber("Max"),
  };
}

/**
 * `data-suminagashi="<デザインの名前>"` を持つ要素を探し，まとめて液体を付ける．
 * 1つが失敗しても，エラーとして報告したうえで残りの要素に付ける．
 * root を省くとページ全体を探し，サーバー側のように画面のない環境では何もしない．
 */
export function attachLiquidAll(
  root: ParentNode | undefined = typeof document === "undefined" ? undefined : document,
): {
  readonly attachments: readonly LiquidAttachment[];
  dispose(): void;
} {
  const attachments: LiquidAttachment[] = [];
  for (const element of root?.querySelectorAll<HTMLElement>("[data-suminagashi]") ?? []) {
    const design = element.dataset[DATA_PREFIX]?.trim();
    if (!design) {
      continue;
    }
    try {
      attachments.push(attachLiquid(element, design, readAttributes(element)));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      reportTaskError(new Error(`"${design}" の液体を付けられません：${reason}`, { cause }));
    }
  }
  return {
    attachments,
    dispose: () => attachments.forEach((attachment) => attachment.dispose()),
  };
}
