// テスト用の最小限のブラウザ環境．時間の進み方と入力をテスト側から完全に決められる．

type Listener = (event: Event) => void;

const pendingFrames = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
let clock = 0;

/** requestAnimationFrame で予約されているフレームの数． */
export function countPendingFrames(): number {
  return pendingFrames.size;
}

/** 時計を進め，予約済みのフレームを1回だけ実行する． */
export function advanceFrame(milliseconds = 1000 / 60): void {
  clock += milliseconds;
  const callbacks = [...pendingFrames.values()];
  pendingFrames.clear();
  for (const callback of callbacks) {
    callback(clock);
  }
}

/** 予約がなくなるまで進め，かかったフレーム数を返す． */
export function runUntilIdle(maxFrames = 1200): number {
  let frameCount = 0;
  while (pendingFrames.size > 0) {
    if (++frameCount > maxFrames) {
      throw new Error(`${maxFrames}フレームたっても静止しません`);
    }
    advanceFrame();
  }
  return frameCount;
}

/**
 * 同じ動きを2回再現し，2回目だけ，静止する最後の通知の中で interrupt を呼ぶ．
 * @param start 動きを始め，渡された関数を通知の登録先にする関数．2回呼ばれる．
 */
export function interruptLastUpdate(
  start: (onUpdate: () => void) => void,
  interrupt: () => void,
): void {
  let updateCount = 0;
  start(() => {
    updateCount++;
  });
  runUntilIdle();
  let current = 0;
  start(() => {
    if (++current === updateCount) {
      interrupt();
    }
  });
  runUntilIdle();
  if (current <= updateCount) {
    throw new Error("最後の通知のあとに，次の動きが始まっていません");
  }
}

export function getClock(): number {
  return clock;
}

export const reportedErrors: unknown[] = [];
const reducedMotionListeners = new Set<() => void>();
export const reducedMotion = {
  matches: false,
  addEventListener: (_type: string, listener: () => void): void => {
    reducedMotionListeners.add(listener);
  },
  removeEventListener: (_type: string, listener: () => void): void => {
    reducedMotionListeners.delete(listener);
  },
};

/** 動きを減らす設定を切り替え，監視している処理に知らせる． */
export function changeReducedMotion(isReduced: boolean): void {
  reducedMotion.matches = isReduced;
  for (const listener of [...reducedMotionListeners]) {
    listener();
  }
}

/** スタイルの書き込み回数を数えられる要素． */
export class FakeElement extends EventTarget {
  readonly writes: Record<string, number> = {};
  rect = { left: 0, top: 0, right: 100, bottom: 100 };
  isEditable = false;
  readonly style: Record<string, string>;
  private capturedPointer: number | undefined;

  constructor() {
    super();
    const values: Record<string, string> = {
      transform: "",
      opacity: "",
      willChange: "",
      touchAction: "",
      userSelect: "",
      webkitUserSelect: "",
    };
    this.style = new Proxy(values, {
      set: (target, name, value) => {
        const key = String(name);
        this.writes[key] = (this.writes[key] ?? 0) + 1;
        target[key] = String(value);
        return true;
      },
    });
  }

  /** 取っ手などの指定に一致する要素かどうか．テストごとに差し替えて使う． */
  matches(selector: string): boolean {
    return this.isEditable && selector.includes("input");
  }

  closest(): FakeElement | null {
    return this.isEditable ? this : null;
  }

  getBoundingClientRect(): typeof this.rect {
    return this.rect;
  }

  setPointerCapture(pointerId: number): void {
    this.capturedPointer = pointerId;
  }

  releasePointerCapture(): void {
    this.capturedPointer = undefined;
  }

  hasPointerCapture(pointerId: number): boolean {
    return this.capturedPointer === pointerId;
  }
}

export function createElement(): { fake: FakeElement; element: HTMLElement } {
  const fake = new FakeElement();
  return { fake, element: fake as unknown as HTMLElement };
}

interface PointerInput {
  x: number;
  y: number;
  timeStamp?: number;
  pointerId?: number;
  button?: number;
  isPrimary?: boolean;
  buttons?: number;
}

/** ポインターの操作を送る．pointerdown だけは要素に，ほかは window に届く． */
export function sendPointer(fake: FakeElement, type: string, input: PointerInput): void {
  const event = new Event(type, { cancelable: true });
  const properties = {
    clientX: input.x,
    clientY: input.y,
    pointerId: input.pointerId ?? 1,
    button: input.button ?? 0,
    isPrimary: input.isPrimary ?? true,
    buttons: input.buttons ?? 1,
    timeStamp: input.timeStamp ?? clock,
  };
  for (const [name, value] of Object.entries(properties)) {
    Object.defineProperty(event, name, { value });
  }
  (type === "pointerdown" ? fake : fakeWindow).dispatchEvent(event);
}

const fakeWindow = new EventTarget();

Object.assign(globalThis, {
  window: fakeWindow,
  Element: FakeElement,
  requestAnimationFrame: (callback: FrameRequestCallback): number => {
    const id = nextFrameId++;
    pendingFrames.set(id, callback);
    return id;
  },
  cancelAnimationFrame: (id: number): void => {
    pendingFrames.delete(id);
  },
  reportError: (error: unknown): void => {
    reportedErrors.push(error);
  },
  matchMedia: () => reducedMotion,
  getComputedStyle: () => ({ opacity: "1" }),
});
Object.defineProperty(performance, "now", { value: () => clock });

export function listenOnWindow(type: string, listener: Listener): void {
  fakeWindow.addEventListener(type, listener);
}

export function dispatchOnWindow(event: Event): void {
  fakeWindow.dispatchEvent(event);
}
