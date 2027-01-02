// 指示した動きの終わりを，待っている側に知らせる．すべてのパターンから使う．

import { notifyListeners, startTask, stopTask, type FrameTask } from "./frameLoop.js";

/**
 * 指示を受けてから終わるまでを見張る．
 * 動きの計算とは別に確かめるため，パターンが途中で計算をやめて行き先へ移しても，待ち続けることはない．
 * 待っている側がいなければ，描画フレームを使わない．
 */
export class Completion {
  readonly #hasArrived: () => boolean;
  readonly #isSwaying: () => boolean;
  readonly #listeners = new Set<() => void>();
  #resolvers: ((isSettled: boolean) => void)[] = [];
  #isPending = false;
  #shouldNotify = false;
  #includesSway = false;
  #isHeld = false;
  #isDisposed = false;
  /** 今の処理の中で指示を受けたかどうか．直後に登録された onComplete にも，終わりを知らせるために使う． */
  #isFresh = false;

  /**
   * @param hasArrived 行き先に着いて静止したかどうかを返す．あとに残る揺れは含めない．
   * @param isSwaying 揺れが残っているかどうかを返す．揺らすこと自体が指示のときだけ使う．
   */
  constructor(hasArrived: () => boolean, isSwaying: () => boolean = () => false) {
    this.#hasArrived = hasArrived;
    this.#isSwaying = isSwaying;
  }

  /**
   * 動かす指示を受けたときに呼ぶ．行き先へ動かす指示では，それに伴う揺れを起こす前に呼ぶ．
   * @param isSway 揺らすこと自体が指示のときに true を渡すと，揺れが消えるまで待つ．
   */
  begin(isSway = false): void {
    this.#shouldNotify = true;
    // 前に揺らした分が収まっていれば，新しい動きに伴う揺れまでは待たない．
    this.#includesSway = isSway || (this.#includesSway && this.#isSwaying());
    this.watch();
  }

  /** 行き先を変えたあとに呼ぶ．同じ行き先を渡されただけなら，何も始めない． */
  beginIfMoving(): void {
    if (!this.#hasArrived()) {
      this.begin();
    }
  }

  /** 指示によって動くかどうかがまだわからないときに呼ぶ．動かずに終われば，onComplete は呼ばれない． */
  watch(): void {
    // 描画ループを使えない環境では終わりを確かめられないため，待たせない．
    if (this.#isDisposed || typeof requestAnimationFrame !== "function") {
      return;
    }
    this.#isPending = true;
    if (!this.#isFresh) {
      this.#isFresh = true;
      queueMicrotask(() => {
        this.#isFresh = false;
      });
    }
    this.#startChecking();
  }

  /** 引いている間など，離すまで終わらない操作の始まりに呼ぶ． */
  hold(): void {
    if (!this.#isHeld) {
      this.#isHeld = true;
      stopTask(this.#check);
      this.begin();
    }
  }

  /** hold の終わりに呼ぶ．以後は，動きが収まると終わる． */
  release(): void {
    if (this.#isHeld) {
      this.#isHeld = false;
      this.begin();
    }
  }

  /** 途中の動きが消されたときに呼ぶ．待っている側には isSettled を返し，onComplete は呼ばない． */
  cancel(isSettled = true): void {
    stopTask(this.#check);
    this.#isHeld = false;
    this.#finish(isSettled);
  }

  /** 動きが終わると true，途中で破棄されると false になる．動いていなければ，すぐに true になる． */
  settled(): Promise<boolean> {
    if (this.#isDisposed || !this.#isMoving()) {
      return Promise.resolve(!this.#isDisposed);
    }
    return new Promise((resolve) => {
      this.#resolvers.push(resolve);
      this.#startChecking();
    });
  }

  /** 動きが終わるたびに呼ばれる関数を登録する．戻り値を呼ぶと解除する． */
  onComplete(listener: () => void): () => void {
    if (this.#isDisposed) {
      return () => {};
    }
    if (!this.#isAwaited && !this.#isFresh && !this.#isMoving()) {
      // 誰も待っていない間に終わった動きを，あとから知らせない．
      this.#finish(true);
    }
    this.#listeners.add(listener);
    this.#startChecking();
    return () => {
      this.#listeners.delete(listener);
    };
  }

  dispose(): void {
    this.#isDisposed = true;
    this.#listeners.clear();
    this.cancel(false);
  }

  /** 破棄したあとで，もう一度使えるようにする． */
  revive(): void {
    this.#isDisposed = false;
  }

  get #isAwaited(): boolean {
    return this.#resolvers.length > 0 || this.#listeners.size > 0;
  }

  #isMoving(): boolean {
    return this.#isPending && (this.#isHeld || !this.#isOver());
  }

  #isOver(): boolean {
    return this.#hasArrived() && !(this.#includesSway && this.#isSwaying());
  }

  #startChecking(): void {
    if (this.#isAwaited && this.#isPending && !this.#isHeld) {
      startTask(this.#check, "render");
    }
  }

  readonly #check: FrameTask = () => {
    if (!this.#isOver()) {
      return true;
    }
    const shouldNotify = this.#shouldNotify;
    this.#finish(true);
    if (shouldNotify) {
      // 通知を受けた側が新しい指示を出すと，この処理が登録し直され，次のフレームも続く．
      notifyListeners(this.#listeners, undefined);
    }
    return false;
  };

  #finish(isSettled: boolean): void {
    const resolvers = this.#resolvers;
    this.#resolvers = [];
    this.#isPending = false;
    this.#shouldNotify = false;
    this.#includesSway = false;
    resolvers.forEach((resolve) => resolve(isSettled));
  }
}
