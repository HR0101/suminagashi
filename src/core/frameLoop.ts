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

function runTasks(tasks: Set<FrameTask>, deltaSeconds: number): void {
  for (const task of tasks) {
    let isMoving = false;
    try {
      isMoving = task(deltaSeconds);
    } catch (error) {
      reportError(error);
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

/** 処理をループに加える．既に加わっている場合は何もしない． */
export function startTask(task: FrameTask, phase: FramePhase = "update"): void {
  (phase === "update" ? updateTasks : renderTasks).add(task);
  if (frameId === 0) {
    lastTimestamp = performance.now();
    frameId = requestAnimationFrame(runFrame);
  }
}

/** 処理をループから外す． */
export function stopTask(task: FrameTask): void {
  updateTasks.delete(task);
  renderTasks.delete(task);
  stopLoopIfEmpty();
}

/** ループが動いているかどうか．停止の確認に使う． */
export function isLoopRunning(): boolean {
  return frameId !== 0;
}
