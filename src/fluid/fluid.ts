// animate で動く要素の背後に，同じ動きをする液体を描く．
// 液体は背面のCanvasに描き，要素の文字や操作は通常のDOMのまま残す．

import {
  measureFrame,
  placeBackdrop,
  readPixelRatio,
  toLocalRect,
  type Backdrop,
  type LocalFrame,
} from "../core/backdrop.js";
import { Completion } from "../core/completion.js";
import { startTask, stopTask, type FrameTask } from "../core/frameLoop.js";
import { animate, type Motion } from "../core/motion.js";
import { onReducedMotionChange } from "../core/motionPreference.js";
import type { FluidShape } from "./field.js";
import { FluidSurface, type FluidOptions } from "./fluidSurface.js";

export interface FluidShapeOptions {
  /** 角の丸み（px）．省くと，要素の border-radius（左上）を使う． */
  radius?: number;
  /**
   * 糸で結ぶ相手の要素．省くと，登録されているすべての要素と結ばれる．
   * メニューの項目を親とだけ結びたい場合などに使う．関数を渡すと，実際に結ぶときに呼ばれる．
   */
  bondTo?: readonly HTMLElement[] | (() => readonly (HTMLElement | null)[]);
}

/** 登録した要素1つ分の情報．home は，動かす前の中心の位置． */
interface Member {
  readonly element: HTMLElement;
  readonly options: FluidShapeOptions;
  readonly shape: FluidShape;
  /** bond と unbond で個別に指定した相手．bondTo より優先する． */
  readonly bondOverrides: Map<HTMLElement, boolean>;
  motion: Motion;
  unsubscribe: () => void;
  isOnSurface: boolean;
  homeX: number;
  homeY: number;
  halfWidth: number;
  halfHeight: number;
  radius: number;
}

/** Canvasとつながっている間だけ持つもの． */
interface Attachment {
  readonly container: HTMLElement;
  readonly surface: FluidSurface;
  readonly backdrop: Backdrop;
  readonly stopReducedMotionWatch: () => void;
  width: number;
  height: number;
}

const PERCENT = 100;
// この倍率より小さく縮んだ図形は，混ざり方も弱める．
// 大きさが0になった瞬間に影響が消えるので，直前まで強く混ざっていると，隣の形が1フレームで飛んで見える．
const FULL_BLEND_SCALE = 0.1;

export class Fluid {
  readonly #options: FluidOptions;
  readonly #members = new Map<HTMLElement, Member>();
  #attachment: Attachment | undefined;
  /** 糸の動き．結び方を変えたあとは，次に描くまで動くかどうかがわからない． */
  #strandState: "still" | "unknown" | "moving" = "still";
  readonly #completion = new Completion(() => this.#strandState === "still");

  constructor(options: FluidOptions = {}) {
    this.#options = { ...options };
  }

  /** 液体を描く場所を決める．要素の登録は，これより前でも後でもよい． */
  attach(container: HTMLElement): void {
    this.detach();
    this.#completion.revive();
    const canvas = document.createElement("canvas");
    const surface = new FluidSurface(canvas, this.#options);
    // 大きさの通知は，監視を始めた直後にも1回届く．測定と最初の描画はその中でまとめて行う．
    const backdrop = placeBackdrop(container, canvas, () => this.refresh());
    const stopReducedMotionWatch = onReducedMotionChange(() => this.#requestDraw());
    this.#attachment = {
      container,
      surface,
      backdrop,
      stopReducedMotionWatch,
      width: 0,
      height: 0,
    };
    for (const member of this.#members.values()) {
      backdrop.observer.observe(member.element);
    }
  }

  /**
   * 要素を液体に加える．要素の背景は，液体が見えるように透明にしておく．
   * @param element 液体として描く要素．
   * @param options 角の丸みや結合相手の指定．
   */
  add(element: HTMLElement, options: FluidShapeOptions = {}): void {
    this.remove(element);
    const member: Member = {
      element,
      options,
      shape: { centerX: 0, centerY: 0, halfWidth: 0, halfHeight: 0, radius: 0, blend: 1 },
      bondOverrides: new Map(),
      motion: animate(element),
      unsubscribe: () => {},
      isOnSurface: false,
      homeX: 0,
      homeY: 0,
      halfWidth: 0,
      halfHeight: 0,
      radius: 0,
    };
    this.#members.set(element, member);
    this.#follow(member);
    this.#attachment?.backdrop.observer.observe(element);
  }

  /** 要素が登録済みかどうかを返す． */
  has(element: HTMLElement): boolean {
    return this.#members.has(element);
  }

  /** 登録された2つの要素を糸で結ぶ．描き始める前に呼んでもよく，attach し直しても残る． */
  bond(elementA: HTMLElement, elementB: HTMLElement): void {
    const memberA = this.#members.get(elementA);
    const memberB = this.#members.get(elementB);
    if (memberA && memberB) {
      overrideBond(memberA, memberB, true);
      this.#attachment?.surface.bond(memberA.shape, memberB.shape);
      this.#requestStretch();
    }
  }

  /** 2つの要素を結ぶ糸を解除する． */
  unbond(elementA: HTMLElement, elementB: HTMLElement): void {
    const memberA = this.#members.get(elementA);
    const memberB = this.#members.get(elementB);
    if (memberA && memberB) {
      overrideBond(memberA, memberB, false);
      this.#attachment?.surface.unbond(memberA.shape, memberB.shape);
      this.#requestDraw();
    }
  }

  /** 2つの要素が現在つながっているかどうかを返す． */
  isBonded(elementA: HTMLElement, elementB: HTMLElement): boolean {
    const memberA = this.#members.get(elementA);
    const memberB = this.#members.get(elementB);
    if (!memberA || !memberB) {
      return false;
    }
    return this.#attachment?.surface.isBonded(memberA.shape, memberB.shape) ?? false;
  }

  /** すべての要素の登録を外し，描画を消去する． */
  clear(): void {
    for (const member of this.#members.values()) {
      member.unsubscribe();
      member.isOnSurface = false;
      this.#attachment?.backdrop.observer.unobserve(member.element);
    }
    this.#members.clear();
    this.#attachment?.surface.clear();
    this.#strandState = "still";
    this.#completion.cancel();
  }

  /** 要素を液体から外す．要素の動きはそのまま残る． */
  remove(element: HTMLElement): void {
    const member = this.#members.get(element);
    if (!member) {
      return;
    }
    member.unsubscribe();
    this.#members.delete(element);
    for (const other of this.#members.values()) {
      other.bondOverrides.delete(element);
    }
    this.#attachment?.backdrop.observer.unobserve(element);
    this.#attachment?.surface.removeShape(member.shape);
    this.#requestDraw();
  }

  /**
   * つながる間隔や色を変える．省いた項目は今の値のまま残り，undefined を渡した項目は既定に戻る．
   * @param options 更新する液体オプション．
   */
  configure(options: FluidOptions): void {
    const current = this.#options;
    const names = Object.keys(options) as (keyof FluidOptions)[];
    if (names.every((name) => options[name] === current[name])) {
      return;
    }
    Object.assign(current, options);
    this.#attachment?.surface.configure(current);
    this.#requestStretch();
  }

  /**
   * 要素の位置と大きさを測り直して描く．大きさが変わった場合は自動で呼ばれる．
   * 大きさを変えずに要素の配置だけを変えた場合は，これを呼ぶ．
   */
  refresh(): void {
    const attachment = this.#attachment;
    if (!attachment) {
      return;
    }
    const { container, surface } = attachment;
    attachment.width = container.clientWidth;
    attachment.height = container.clientHeight;
    const frame = measureFrame(container);
    for (const member of this.#members.values()) {
      measureMember(member, frame);
      if (!member.isOnSurface) {
        surface.addShape(member.shape, this.#findPartners(member));
        member.isOnSurface = true;
      }
    }
    // 配置が変わると，糸が伸び始めたり切れ始めたりする．動いている糸があれば，続きをループに任せる．
    if (this.#draw(0)) {
      this.#requestDraw();
    }
  }

  /**
   * 糸の伸び縮みが終わるまで待つ．途中で外したり破棄したりすると false になる．
   * 要素の動きは対象にしないため，animate の settled で待つ．
   */
  settled(): Promise<boolean> {
    return this.#completion.settled();
  }

  /** 糸の伸び縮みが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    return this.#completion.onComplete(listener);
  }

  /** 液体を消し，すべての要素の登録も外す． */
  dispose(): void {
    this.#completion.dispose();
    for (const member of this.#members.values()) {
      member.unsubscribe();
    }
    this.#members.clear();
    this.detach();
  }

  /** 液体を消す．要素の登録は残るので，attach を呼ぶと同じ要素で描き直す． */
  detach(): void {
    if (!this.#attachment) {
      return;
    }
    stopTask(this.#draw);
    this.#strandState = "still";
    this.#completion.cancel(false);
    this.#attachment.stopReducedMotionWatch();
    this.#attachment.surface.dispose();
    this.#attachment.backdrop.remove();
    this.#attachment = undefined;
    for (const member of this.#members.values()) {
      member.isOnSurface = false;
    }
  }

  /** 要素の動きを受け取る．動きが先に破棄された場合は，新しく作られたものに付け替える． */
  #follow(member: Member): void {
    member.unsubscribe = member.motion.onUpdate(() => {
      if (member.motion.isDisposed) {
        member.motion = animate(member.element);
        this.#follow(member);
      }
      this.#requestDraw();
    });
  }

  /** 既に加わっている図形のうち，互いに結ぶことを認めているものを選ぶ． */
  #findPartners(member: Member): FluidShape[] {
    return [...this.#members.values()]
      .filter((other) => other.isOnSurface && canBond(member, other))
      .map((other) => other.shape);
  }

  /** 結び方が変わり，糸が動き始めるかもしれないときに呼ぶ． */
  #requestStretch(): void {
    if (this.#attachment) {
      if (this.#strandState === "still") {
        this.#strandState = "unknown";
        this.#completion.watch();
      }
      this.#requestDraw();
    }
  }

  #requestDraw(): void {
    if (this.#attachment) {
      startTask(this.#draw, "render");
    }
  }

  /** すべての要素が進んだあとに呼ばれ，同じフレームの位置で液体を描く． */
  readonly #draw: FrameTask = (deltaSeconds) => {
    if (!this.#attachment) {
      return false;
    }
    const { surface, width, height } = this.#attachment;
    // 画素の細かさは，別の画面へ移すと変わるため毎回渡す．同じなら何も起こらない．
    surface.resize(width, height, readPixelRatio());
    for (const member of this.#members.values()) {
      updateShape(member);
    }
    // 動きを減らす設定に従うかどうかは，respectReducedMotion を受け取っている surface が判断する．
    const isMoving = surface.step(deltaSeconds);
    if (surface.hasSkipped || (isMoving && this.#strandState !== "moving")) {
      this.#completion.begin();
    }
    this.#strandState = isMoving ? "moving" : "still";
    surface.draw();
    return isMoving;
  };
}

function overrideBond(memberA: Member, memberB: Member, isAllowed: boolean): void {
  memberA.bondOverrides.set(memberB.element, isAllowed);
  memberB.bondOverrides.set(memberA.element, isAllowed);
}

function canBond(memberA: Member, memberB: Member): boolean {
  return (
    memberA.bondOverrides.get(memberB.element) ??
    (allowsBond(memberA, memberB) && allowsBond(memberB, memberA))
  );
}

function allowsBond({ options: { bondTo } }: Member, other: Member): boolean {
  const partners = typeof bondTo === "function" ? bondTo() : bondTo;
  return !partners || partners.includes(other.element);
}

/** 要素の配置を読み取る．今の移動量を差し引き，動かす前の中心を求める． */
function measureMember(member: Member, frame: LocalFrame): void {
  const { element } = member;
  if (!element.isConnected) {
    // 文書から外れた要素は位置を測れない．大きさだけを0にして，液体を消す．
    member.halfWidth = 0;
    member.halfHeight = 0;
    return;
  }
  const { x, y, width, height } = toLocalRect(frame, element.getBoundingClientRect());
  const { transform, borderTopLeftRadius } = getComputedStyle(element);
  const applied = new DOMMatrix(transform);
  // 拡大と回転は中心を動かさないため，中心の位置から移動量だけを引けばよい．
  member.homeX = x + width / 2 - applied.e;
  member.homeY = y + height / 2 - applied.f;
  member.halfWidth = element.offsetWidth / 2;
  member.halfHeight = element.offsetHeight / 2;
  const radius = parseFloat(borderTopLeftRadius);
  member.radius =
    member.options.radius ??
    (borderTopLeftRadius.includes("%")
      ? (radius / PERCENT) * Math.min(element.offsetWidth, element.offsetHeight)
      : radius);
}

/** 要素の今の動きを図形に写す． */
function updateShape({ motion, shape, homeX, homeY, halfWidth, halfHeight, radius }: Member): void {
  const opacity = Math.min(Math.max(motion.get("opacity"), 0), 1);
  // 見えない要素の液体は描かず，ほかの図形の輪郭にも影響させない．
  const scale = opacity > 0 ? Math.max(motion.get("scale"), 0) : 0;
  const scaleX = scale * Math.max(motion.get("scaleX"), 0);
  const scaleY = scale * Math.max(motion.get("scaleY"), 0);
  shape.centerX = homeX + motion.get("x");
  shape.centerY = homeY + motion.get("y");
  shape.halfWidth = halfWidth * scaleX;
  shape.halfHeight = halfHeight * scaleY;
  // 縦横で倍率が違うと角は楕円になるが，液体の角は円だけなので，小さい方に合わせる．
  const smallerScale = Math.min(scaleX, scaleY);
  shape.radius = radius * smallerScale;
  // 大きさが0の図形も，混ざる強さが残っていると，その位置に液体があるように隣の輪郭を引き寄せる．
  const hasArea = shape.halfWidth > 0 && shape.halfHeight > 0;
  shape.blend = hasArea ? opacity * Math.min(smallerScale / FULL_BLEND_SCALE, 1) : 0;
}

/**
 * container の背面に液体を描けるようにする．
 * @param container 液体Canvasを背面に配置する親要素．
 * @param options つながる距離や色などの初期設定．
 * @returns 要素の追加・削除・破棄を行う Fluid インスタンス．
 */
export function createFluid(container: HTMLElement, options: FluidOptions = {}): Fluid {
  const fluid = new Fluid(options);
  fluid.attach(container);
  return fluid;
}
