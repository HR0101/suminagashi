// ページ全体で1つだけ共有する描画ループ．
// 動いているものがなくなったら requestAnimationFrame の予約自体をやめる．

/** 1フレーム分の処理．まだ動きが残っている間は true を返す． */
export type FrameTask = (deltaSeconds: number) => boolean;

/**
 * 処理の段階．登録した順番によらず，すべての update のあとに render を行う．
 * 値を進める処理は update，その値を使って描く処理は render に登録する．
 */
export type FramePhase = "update" | "render";

const MILLISECONDS_PER_SECOND = 1000;
// タブの復帰直後などに大きく飛ばないよう，1フレームの経過時間に上限を設ける．
const MAX_DELTA_SECONDS = 0.064;

const updateTasks = new Set<FrameTask>();
const renderTasks = new Set<FrameTask>();
let frameId = 0;
let lastTimestamp = 0;
let isVisibilityListenerBound = false;

function readNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/** 処理中の例外を，reportError がない環境でもループを止めずに報告する． */
export function reportTaskError(error: unknown): void {
  if (typeof reportError === "function") {
    reportError(error);
    return;
  }
  console.error(error);
}

/**
 * 登録された関数を順に呼ぶ．
 * 1つが例外を投げても報告だけにとどめ，残りの関数と，呼び出し元の動きを止めない．
 */
export function notifyListeners<T>(listeners: ReadonlySet<(value: T) => void>, value: T): void {
  // 登録がない場合がほとんどなので，そのときは写しを作らない．
  if (listeners.size === 0) {
    return;
  }
  for (const listener of [...listeners]) {
    try {
      listener(value);
    } catch (error) {
      reportTaskError(error);
    }
  }
}

function handleVisibilityChange(): void {
  if (typeof document !== "undefined" && document.visibilityState === "visible") {
    lastTimestamp = readNow();
  }
}

function bindVisibilityListener(): void {
  if (
    !isVisibilityListenerBound &&
    typeof document !== "undefined" &&
    typeof document.addEventListener === "function"
  ) {
    isVisibilityListenerBound = true;
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
}

function runTasks(tasks: Set<FrameTask>, deltaSeconds: number): void {
  for (const task of tasks) {
    let isMoving = false;
    try {
      isMoving = task(deltaSeconds);
    } catch (error) {
      reportTaskError(error);
    }
    if (!isMoving) {
      tasks.delete(task);
    }
  }
}

function runFrame(timestamp: number): void {
  const elapsedSeconds = (timestamp - lastTimestamp) / MILLISECONDS_PER_SECOND;
  const deltaSeconds = Math.min(Math.max(elapsedSeconds, 0), MAX_DELTA_SECONDS);
  lastTimestamp = timestamp;
  // 処理の途中で例外が出ても，ほかの処理とループを止めないために先に予約する．
  frameId = requestAnimationFrame(runFrame);
  runTasks(updateTasks, deltaSeconds);
  runTasks(renderTasks, deltaSeconds);
  stopLoopIfEmpty();
}

function stopLoopIfEmpty(): void {
  if (updateTasks.size === 0 && renderTasks.size === 0 && frameId !== 0) {
    cancelAnimationFrame(frameId);
    frameId = 0;
  }
}

/**
 * 処理をループに加える．既に加わっている場合や，描画フレームのない環境では何もしない．
 * @param task 毎フレーム実行するコールバック．継続する間は true を返す．
 * @param phase 実行段階．`"update"` のあとに `"render"` が実行される．
 */
export function startTask(task: FrameTask, phase: FramePhase = "update"): void {
  if (typeof requestAnimationFrame !== "function") {
    return;
  }
  bindVisibilityListener();
  (phase === "update" ? updateTasks : renderTasks).add(task);
  if (frameId === 0) {
    lastTimestamp = readNow();
    frameId = requestAnimationFrame(runFrame);
  }
}

/**
 * 処理をループから外す．
 * @param task 解除するコールバック．
 */
export function stopTask(task: FrameTask): void {
  updateTasks.delete(task);
  renderTasks.delete(task);
  stopLoopIfEmpty();
}

/** ループが動いているかどうか．停止の確認に使う． */
export function isLoopRunning(): boolean {
  return frameId !== 0;
}
