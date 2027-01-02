// 要素の位置，拡大率，回転，不透明度を，ばねでまとめて動かす．

import { notifyListeners, startTask, stopTask, type FrameTask } from "./frameLoop.js";
import { prefersReducedMotion } from "./motionPreference.js";
import { toSpring, type Spring, type SpringConfig } from "./springSolver.js";
import { SpringValue } from "./springValue.js";

/** 動かせる値．x と y は px，rotate は度，scale/scaleX/scaleY と opacity は倍率で表す． */
export interface MotionValues {
  x?: number;
  y?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  rotate?: number;
  opacity?: number;
}

export type MotionElement = HTMLElement | SVGElement;
export type MotionChannel = keyof MotionValues;

export interface MotionOptions extends Partial<SpringConfig> {
  /**
   * OSの「動きを減らす」設定に従うかどうか．既定は true．
   * 従う場合，位置，拡大率，回転はすぐに目標へ切り替わり，不透明度だけが変化する．
   */
  respectReducedMotion?: boolean;
}

export interface MoveOptions {
  /** この動きだけに使うばね．省いた項目は animate で指定した値を使う． */
  spring?: Partial<SpringConfig>;
  /** 動き始めの速度（1秒あたり）．省くと今の速度を引き継ぐ． */
  velocity?: MotionValues;
  /** 中断シグナル．発火するとその場で動きを止める． */
  signal?: AbortSignal | undefined;
}

interface ChannelSettings {
  initial: number;
  restDistance: number;
  restSpeed: number;
}

// 静止とみなす差は，目に見えない大きさを値の単位ごとに決める．
const CHANNEL_SETTINGS: Readonly<Record<MotionChannel, ChannelSettings>> = {
  x: { initial: 0, restDistance: 0.05, restSpeed: 1 },
  y: { initial: 0, restDistance: 0.05, restSpeed: 1 },
  scale: { initial: 1, restDistance: 0.0005, restSpeed: 0.01 },
  scaleX: { initial: 1, restDistance: 0.0005, restSpeed: 0.01 },
  scaleY: { initial: 1, restDistance: 0.0005, restSpeed: 0.01 },
  rotate: { initial: 0, restDistance: 0.05, restSpeed: 1 },
  opacity: { initial: 1, restDistance: 0.002, restSpeed: 0.02 },
};

// 書き込む桁数を抑え，文字列を短くする．
const PIXEL_PRECISION = 100;
const RATIO_PRECISION = 10_000;

function roundTo(value: number, precision: number): number {
  return Math.round(value * precision) / precision;
}

/** 値を反映する前にすべて確かめ，一部だけが変わった状態を残さない． */
function assertValues(values: MotionValues, label: string): void {
  for (const [name, value] of Object.entries(values)) {
    if (!(name in CHANNEL_SETTINGS)) {
      throw new TypeError(`${label}の ${name} は動かせる値ではありません`);
    }
    // NaN はいつまでも静止と判定されず，ループが止まらなくなるため受け付けない．
    if (value !== undefined && !Number.isFinite(value)) {
      throw new RangeError(
        `${label}の ${name} には有限の数値を指定してください（受け取った値: ${value}）`,
      );
    }
  }
}

/** 1つの要素の動き．animate で作る．要素の transform はこのクラスが上書きする． */
export class Motion<E extends MotionElement = HTMLElement> {
  readonly #channels: Partial<Record<MotionChannel, SpringValue>> = {};
  readonly #activeChannels: SpringValue[] = [];
  readonly #updateListeners = new Set<(deltaSeconds: number) => void>();
  readonly #startListeners = new Set<() => void>();
  readonly #completeListeners = new Set<() => void>();
  readonly #disposeListeners = new Set<() => void>();
  readonly #originalStyle: { transform: string; opacity: string; willChange: string };
  #settleResolvers: ((isSettled: boolean) => void)[] = [];
  #abortCleanup: (() => void) | undefined;
  #spring: Spring;
  #respectsReducedMotion = true;
  #writtenTransform = "";
  #writtenOpacity = "";
  #isHeld = false;
  #isMoving = false;
  /** to で始まった動きの途中かどうか．set で値を反映するだけのフレームは，動きに含めない． */
  #hasStarted = false;
  #hasWoken = false;
  #promotedWillChange = "";
  #isDisposed = false;

  constructor(
    readonly element: E,
    options: MotionOptions = {},
  ) {
    const { transform, opacity, willChange } = element.style;
    this.#originalStyle = { transform, opacity, willChange };
    this.#spring = toSpring(options);
    this.configure(options);
  }

  /** ばねなどの既定の設定を変える．動いている途中でもよい． */
  configure(options: MotionOptions): void {
    if (options.response !== undefined || options.dampingRatio !== undefined) {
      this.#spring = toSpring(options, this.#spring);
    }
    this.#respectsReducedMotion = options.respectReducedMotion ?? this.#respectsReducedMotion;
  }

  /**
   * 目標へ動かす．動作中に呼ぶと，今の位置と速度から新しい目標へ向かう．
   * @param values 動かす目標値．
   * @param options この移動だけに使うばね設定や初期速度．
   */
  to(values: MotionValues, options: MoveOptions = {}): void {
    if (this.#isDisposed || options.signal?.aborted) {
      return;
    }
    assertValues(values, "目標");
    assertValues(options.velocity ?? {}, "速度");
    this.#bindAbortSignal(options.signal);
    const hadStarted = this.#hasStarted;
    const spring = options.spring ? toSpring(options.spring, this.#spring) : this.#spring;
    const isReduced = this.isReduced();
    let hasMotionTarget = false;
    this.#forEachValue(values, (name, target) => {
      const channel = this.#getChannel(name);
      if (isReduced && name !== "opacity") {
        channel.jumpTo(target);
        return;
      }
      const velocity = options.velocity?.[name];
      if (velocity !== undefined) {
        channel.velocity = velocity;
      }
      channel.setSpring(spring);
      channel.target = target;
      hasMotionTarget = true;
    });
    if (hasMotionTarget) {
      this.#promote();
    }
    this.#hasStarted = true;
    this.#wake();
    if (!hadStarted) {
      notifyListeners(this.#startListeners, undefined);
    }
  }

  /**
   * 動きを伴わずに値を変える．画面への反映は次の描画でまとめて行う．
   * @param values 即時反映する値．
   */
  set(values: MotionValues): void {
    if (this.#isDisposed) {
      return;
    }
    assertValues(values, "値");
    let hasChanged = this.#writtenTransform === "";
    this.#forEachValue(values, (name, value) => {
      const existing = this.#channels[name];
      const channel = existing ?? this.#getChannel(name);
      const beforeCurrent = channel.current;
      const beforeTarget = channel.target;
      const beforeVelocity = channel.velocity;
      channel.jumpTo(value);
      if (
        !existing ||
        beforeCurrent !== channel.current ||
        beforeTarget !== channel.target ||
        beforeVelocity !== 0
      ) {
        hasChanged = true;
      }
    });
    if (hasChanged) {
      this.#wake();
    }
  }

  /**
   * ドラッグなど，外から位置を決め続ける操作の始まりと終わりを伝える．
   * 保持している間は，set で位置が変わらなくても静止したとはみなさない．
   */
  setHeld(isHeld: boolean): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isHeld = isHeld;
    if (isHeld) {
      this.#promote();
    } else if (this.#isMoving || this.#hasMovingChannel()) {
      this.#wake();
    } else {
      this.#hasStarted = false;
      this.#demote();
      this.#resolveSettled(true);
    }
  }

  /** 今の位置で止める． */
  stop(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#clearAbortSignal();
    for (const channel of this.#activeChannels) {
      channel.jumpTo(channel.current);
    }
    if (!this.#isHeld) {
      this.#write();
      const hasUnsentUpdate = this.#hasWoken;
      this.#hasWoken = false;
      this.#hasStarted = false;
      this.#isMoving = false;
      stopTask(this.#advance);
      this.#demote();
      this.#resolveSettled(true);
      // set の直後に止めると次のフレームが来ないため，付いて動く液体などにはここで知らせる．
      if (hasUnsentUpdate) {
        notifyListeners(this.#updateListeners, 0);
      }
    }
  }

  /** 「動きを減らす」設定に従って，移動を省く状態かどうか． */
  isReduced(): boolean {
    return this.#respectsReducedMotion && prefersReducedMotion();
  }

  /** 今の値．画面には次の描画で反映される． */
  get(channel: MotionChannel): number {
    return this.#channels[channel]?.current ?? CHANNEL_SETTINGS[channel].initial;
  }

  /** 今の速度（1秒あたり）． */
  getVelocity(channel: MotionChannel): number {
    return this.#channels[channel]?.velocity ?? 0;
  }

  /** 向かっている目標．静止中は今の値と同じになる． */
  getTarget(channel: MotionChannel): number {
    return this.#channels[channel]?.target ?? CHANNEL_SETTINGS[channel].initial;
  }

  /** 値が変わるフレームごとに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onUpdate(listener: (deltaSeconds: number) => void): () => void {
    this.#updateListeners.add(listener);
    return () => {
      this.#updateListeners.delete(listener);
    };
  }

  /** 静止状態から to で動き始めるときに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onStart(listener: () => void): () => void {
    this.#startListeners.add(listener);
    return () => {
      this.#startListeners.delete(listener);
    };
  }

  /** to で始まった動きがすべて静止したときに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    this.#completeListeners.add(listener);
    return () => {
      this.#completeListeners.delete(listener);
    };
  }

  /** 破棄されるときに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onDispose(listener: () => void): () => void {
    this.#disposeListeners.add(listener);
    return () => {
      this.#disposeListeners.delete(listener);
    };
  }

  /** 静止したら true，その前に破棄されたら false で解決する．途中で目標が変わった場合は待ち続ける． */
  settled(): Promise<boolean> {
    if (this.#isDisposed || (!this.#isMoving && !this.#isHeld)) {
      return Promise.resolve(!this.#isDisposed);
    }
    return new Promise((resolve) => {
      this.#settleResolvers.push(resolve);
    });
  }

  /** 破棄したかどうか．破棄したあとの指示は無視される． */
  get isDisposed(): boolean {
    return this.#isDisposed;
  }

  /** 動きを止め，要素のスタイルを元に戻す．onUpdate と onDispose の登録先に知らせる． */
  dispose(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isDisposed = true;
    this.#isMoving = false;
    this.#isHeld = false;
    this.#clearAbortSignal();
    stopTask(this.#advance);
    this.#promotedWillChange = "";
    Object.assign(this.element.style, this.#originalStyle);
    motions.delete(this.element);
    this.#resolveSettled(false);
    const updateListeners = new Set(this.#updateListeners);
    const disposeListeners = new Set(this.#disposeListeners);
    this.#updateListeners.clear();
    this.#disposeListeners.clear();
    this.#startListeners.clear();
    this.#completeListeners.clear();
    notifyListeners(updateListeners, 0);
    notifyListeners(disposeListeners, undefined);
  }

  readonly #advance: FrameTask = (deltaSeconds) => {
    let isMoving = false;
    try {
      for (const channel of this.#activeChannels) {
        isMoving = channel.step(deltaSeconds) || isMoving;
      }
      this.#write();
      this.#hasWoken = false;
      notifyListeners(this.#updateListeners, deltaSeconds);
    } finally {
      // 通知を受けた側が stop や dispose を呼んだ場合は，後始末まで済んでいるため何もしない．
      if (this.#isMoving) {
        this.#finishFrame(isMoving);
      }
    }
    return this.#isMoving;
  };

  /** 次のフレームも続けるかどうかを決め，静止した場合は待っている側に知らせる． */
  #finishFrame(isChannelMoving: boolean): void {
    // 通知を受けた側が新しい目標を渡した場合は，静止とみなさず次のフレームも続ける．
    this.#isMoving = isChannelMoving || this.#hasWoken;
    if (!this.#isMoving && !this.#isHeld) {
      const hadStarted = this.#hasStarted;
      this.#hasStarted = false;
      this.#clearAbortSignal();
      this.#demote();
      this.#resolveSettled(true);
      if (hadStarted) {
        notifyListeners(this.#completeListeners, undefined);
      }
    }
  }

  #bindAbortSignal(signal: AbortSignal | undefined): void {
    this.#clearAbortSignal();
    if (!signal) {
      return;
    }
    const onAbort = (): void => {
      this.stop();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    this.#abortCleanup = () => {
      signal.removeEventListener("abort", onAbort);
      this.#abortCleanup = undefined;
    };
  }

  #clearAbortSignal(): void {
    this.#abortCleanup?.();
  }

  #wake(): void {
    if (this.#isDisposed) {
      return;
    }
    this.#isMoving = true;
    this.#hasWoken = true;
    startTask(this.#advance);
  }

  #hasMovingChannel(): boolean {
    return this.#activeChannels.some(
      (channel) => channel.current !== channel.target || channel.velocity !== 0,
    );
  }

  /** 動いている間だけ専用の描画レイヤーに載せ，ほかの部分の描き直しを避ける． */
  #promote(): void {
    if (this.#isDisposed) {
      return;
    }
    const channels = this.#channels;
    const isChannelMoving = (channel: SpringValue | undefined): boolean =>
      channel !== undefined && (channel.current !== channel.target || channel.velocity !== 0);
    const hasTransform =
      this.#isHeld ||
      isChannelMoving(channels.x) ||
      isChannelMoving(channels.y) ||
      isChannelMoving(channels.scale) ||
      isChannelMoving(channels.scaleX) ||
      isChannelMoving(channels.scaleY) ||
      isChannelMoving(channels.rotate);
    const hasOpacity = isChannelMoving(channels.opacity);
    let nextWillChange = "";
    if (hasTransform && hasOpacity) {
      nextWillChange = "transform, opacity";
    } else if (hasTransform) {
      nextWillChange = "transform";
    } else if (hasOpacity) {
      nextWillChange = "opacity";
    }
    if (nextWillChange !== "" && nextWillChange !== this.#promotedWillChange) {
      this.#promotedWillChange = nextWillChange;
      this.element.style.willChange = nextWillChange;
    }
  }

  #demote(): void {
    if (this.#promotedWillChange !== "") {
      this.#promotedWillChange = "";
      this.element.style.willChange = this.#originalStyle.willChange;
    }
  }

  /** 変わった値だけを，要素ごとに1回で書き込む． */
  #write(): void {
    const channels = this.#channels;
    const { style } = this.element;
    const x = roundTo(this.get("x"), PIXEL_PRECISION);
    const y = roundTo(this.get("y"), PIXEL_PRECISION);
    let transform = `translate(${x}px, ${y}px)`;
    if (channels.rotate) {
      transform += ` rotate(${roundTo(channels.rotate.current, PIXEL_PRECISION)}deg)`;
    }
    if (channels.scaleX || channels.scaleY) {
      const baseScale = channels.scale?.current ?? 1;
      const sx = roundTo(baseScale * (channels.scaleX?.current ?? 1), RATIO_PRECISION);
      const sy = roundTo(baseScale * (channels.scaleY?.current ?? 1), RATIO_PRECISION);
      transform += ` scale(${sx}, ${sy})`;
    } else if (channels.scale) {
      transform += ` scale(${roundTo(channels.scale.current, RATIO_PRECISION)})`;
    }
    if (transform !== this.#writtenTransform) {
      this.#writtenTransform = transform;
      style.transform = transform;
    }
    if (channels.opacity) {
      const visible = Math.min(Math.max(channels.opacity.current, 0), 1);
      const opacity = String(roundTo(visible, RATIO_PRECISION));
      if (opacity !== this.#writtenOpacity) {
        this.#writtenOpacity = opacity;
        style.opacity = opacity;
      }
    }
  }

  #getChannel(name: MotionChannel): SpringValue {
    const existing = this.#channels[name];
    if (existing) {
      return existing;
    }
    const settings = CHANNEL_SETTINGS[name];
    // 不透明度はスタイルシートの値から始める．読み取りは最初に使うときの1回だけ．
    let initial = settings.initial;
    if (name === "opacity") {
      const parsed = Number.parseFloat(getComputedStyle(this.element).opacity);
      initial = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : settings.initial;
    }
    const channel = new SpringValue(initial, settings);
    this.#channels[name] = channel;
    this.#activeChannels.push(channel);
    return channel;
  }

  #forEachValue(
    values: MotionValues,
    apply: (name: MotionChannel, value: number) => void,
  ): void {
    for (const name of Object.keys(values) as MotionChannel[]) {
      const value = values[name];
      if (value !== undefined) {
        apply(name, value);
      }
    }
  }

  #resolveSettled(isSettled: boolean): void {
    const resolvers = this.#settleResolvers;
    this.#settleResolvers = [];
    for (const resolve of resolvers) {
      resolve(isSettled);
    }
  }
}

// 1つの要素を2つの Motion が取り合わないよう，作ったものを覚えておく．
const motions = new WeakMap<MotionElement, Motion<MotionElement>>();

/**
 * 要素を動かせるようにする．同じ要素に対しては，いつも同じ Motion を返す．
 * @param element 動かす対象の要素（HTMLElement または SVGElement）．
 * @param options ばねや視差効果の設定．
 * @returns 要素にひも付いた Motion インスタンス．
 */
export function animate<E extends MotionElement>(
  element: E,
  options: MotionOptions = {},
): Motion<E> {
  const existing = motions.get(element);
  if (existing) {
    existing.configure(options);
    return existing as Motion<E>;
  }
  const motion = new Motion(element, options);
  motions.set(element, motion);
  return motion;
}
