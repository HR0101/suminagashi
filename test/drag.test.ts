import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { enableDrag, type DragOptions, type DragRelease } from "../src/core/drag.js";
import { applyRubberBand, invertRubberBand, VelocityTracker } from "../src/core/dragMath.js";
import { animate, type Motion } from "../src/core/motion.js";
import {
  advanceFrame,
  countPendingFrames,
  createElement,
  dispatchOnWindow,
  FakeElement,
  getClock,
  reducedMotion,
  runUntilIdle,
  sendPointer,
} from "./fakeBrowser.js";

const START = { x: 50, y: 50 };
const FRAME_MS = 1000 / 60;
const CLICK_GRACE_MS = 50;

afterEach(() => {
  reducedMotion.matches = false;
  runUntilIdle();
});

function setup(options: DragOptions = {}): {
  fake: FakeElement;
  motion: Motion;
  releases: DragRelease[];
} {
  const { fake, element } = createElement();
  const motion = animate(element);
  const releases: DragRelease[] = [];
  enableDrag(motion, { onEnd: (release) => releases.push({ ...release }), ...options });
  return { fake, motion, releases };
}

/** 1フレームごとに一定の量だけ動かす． */
function dragBy(fake: FakeElement, stepX: number, stepY: number, frameCount: number): void {
  sendPointer(fake, "pointerdown", START);
  for (let frame = 1; frame <= frameCount; frame++) {
    advanceFrame();
    sendPointer(fake, "pointermove", {
      x: START.x + stepX * frame,
      y: START.y + stepY * frame,
    });
  }
}

test("指の動きに遅れず1対1で追従し，始まりで位置が飛ばない", () => {
  const { fake, motion } = setup();
  sendPointer(fake, "pointerdown", START);
  sendPointer(fake, "pointermove", { x: START.x + 10, y: START.y });
  assert.equal(motion.get("x"), 0, "ドラッグと判定した地点が基準になる");
  sendPointer(fake, "pointermove", { x: START.x + 45, y: START.y + 20 });
  assert.equal(motion.get("x"), 35);
  assert.equal(motion.get("y"), 20);
});

test("離した瞬間の速度がばねに引き継がれ，滑って止まる", () => {
  const { fake, motion, releases } = setup({ glide: 0.25 });
  const step = 15;
  dragBy(fake, step, 0, 12);
  const position = motion.get("x");
  sendPointer(fake, "pointerup", { x: START.x + step * 12, y: START.y });
  const expectedVelocity = (step / FRAME_MS) * 1000;
  assert.ok(Math.abs(releases[0]!.velocityX - expectedVelocity) < 1, `${releases[0]!.velocityX}`);
  assert.equal(motion.getVelocity("x"), releases[0]!.velocityX);

  advanceFrame(1);
  assert.ok(Math.abs(motion.get("x") - position - expectedVelocity / 1000) < 0.1, "速さが続く");
  runUntilIdle();
  assert.ok(Math.abs(motion.get("x") - (position + expectedVelocity * 0.25)) < 0.5);
});

test("指を止めてから離すと滑らない", () => {
  const { fake, motion, releases } = setup();
  dragBy(fake, 15, 0, 8);
  const position = motion.get("x");
  advanceFrame(200);
  sendPointer(fake, "pointerup", { x: START.x + 120, y: START.y });
  assert.equal(releases[0]!.velocityX, 0);
  runUntilIdle();
  assert.equal(motion.get("x"), position);
});

test("動いている途中で押すとその場で止まり，そのまま離すと元の目標へ戻る", () => {
  const { fake, motion, releases } = setup();
  motion.to({ x: 300 });
  for (let frame = 0; frame < 8; frame++) {
    advanceFrame();
  }
  const caught = motion.get("x");
  sendPointer(fake, "pointerdown", START);
  advanceFrame();
  advanceFrame();
  assert.equal(motion.get("x"), caught);
  sendPointer(fake, "pointerup", START);
  runUntilIdle();
  assert.equal(motion.get("x"), 300);
  assert.equal(releases.length, 0);
});

test("端を越えると重くなり，離すと端に戻る", () => {
  const { fake, motion } = setup({ bounds: { left: -100, right: 100 }, overdrag: 60 });
  dragBy(fake, 50, 0, 10);
  const stretched = motion.get("x");
  assert.ok(stretched > 100 && stretched < 160, `${stretched}`);
  advanceFrame(200);
  sendPointer(fake, "pointerup", { x: START.x + 500, y: START.y });
  runUntilIdle();
  assert.equal(motion.get("x"), 100);
});

test("端を越えた位置でつかみ直しても，位置が飛ばない", () => {
  const { fake, motion } = setup({ bounds: { left: -100, right: 100 }, overdrag: 60 });
  motion.set({ x: 130 });
  advanceFrame();
  sendPointer(fake, "pointerdown", START);
  sendPointer(fake, "pointermove", { x: START.x + 5, y: START.y });
  sendPointer(fake, "pointermove", { x: START.x + 5.01, y: START.y });
  assert.ok(Math.abs(motion.get("x") - 130) < 0.05, `${motion.get("x")}`);
});

test("要素を範囲に渡すと，その内側に収まる", () => {
  const { fake: container, element: containerElement } = createElement();
  container.rect = { left: 0, top: 0, right: 500, bottom: 400 };
  const { fake, motion } = setup({ bounds: containerElement });
  fake.rect = { left: 40, top: 30, right: 140, bottom: 130 };
  dragBy(fake, 90, 90, 12);
  sendPointer(fake, "pointerup", { x: START.x + 1080, y: START.y + 1080 });
  runUntilIdle();
  assert.equal(motion.get("x"), 360);
  assert.equal(motion.get("y"), 270);
});

test("滑った先に最も近い候補へ収まる", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 400, y: 0 },
  ];
  const { fake, motion } = setup({ snapTo: points });
  // 離した位置は左の候補に近いが，勢いがあるので右の候補を選ぶ．
  dragBy(fake, 15, 0, 9);
  assert.ok(motion.get("x") < 200);
  sendPointer(fake, "pointerup", { x: START.x + 135, y: START.y });
  runUntilIdle();
  assert.equal(motion.get("x"), 400);
});

test("収まる位置を関数で決められる", () => {
  const { fake, motion } = setup({ snapTo: () => ({ x: 12, y: 34 }) });
  dragBy(fake, 10, 10, 5);
  sendPointer(fake, "pointerup", { x: START.x + 50, y: START.y + 50 });
  runUntilIdle();
  assert.deepEqual([motion.get("x"), motion.get("y")], [12, 34]);
});

test("横だけのドラッグは，縦に続いている動きを止めない", () => {
  const { fake, motion } = setup({ axis: "x" });
  motion.to({ y: 200 });
  for (let frame = 0; frame < 4; frame++) {
    advanceFrame();
  }
  const before = motion.get("y");
  dragBy(fake, 10, 30, 5);
  assert.ok(motion.get("y") > before);
  assert.equal(motion.get("x"), 40);
  sendPointer(fake, "pointerup", { x: START.x + 50, y: START.y });
  runUntilIdle();
  assert.equal(motion.get("y"), 200);
  assert.equal(fake.style["touchAction"], "pan-y");
});

test("操作が打ち切られたら滑らせずに終える", () => {
  const { fake, motion, releases } = setup();
  dragBy(fake, 20, 0, 6);
  const position = motion.get("x");
  sendPointer(fake, "pointercancel", { x: 0, y: 0 });
  assert.equal(releases[0]!.velocityX, 0);
  runUntilIdle();
  assert.equal(motion.get("x"), position);
  sendPointer(fake, "pointermove", { x: 900, y: 900 });
  assert.equal(motion.get("x"), position, "終わったあとの入力は無視する");
});

test("主ボタン以外，2本目の指，入力欄の上では始まらない", () => {
  const { fake, motion } = setup();
  const attempts = [{ button: 2 }, { isPrimary: false }];
  for (const attempt of attempts) {
    sendPointer(fake, "pointerdown", { ...START, ...attempt });
    sendPointer(fake, "pointermove", { x: 200, y: 200 });
    sendPointer(fake, "pointermove", { x: 300, y: 300 });
  }
  fake.isEditable = true;
  sendPointer(fake, "pointerdown", START);
  sendPointer(fake, "pointermove", { x: 200, y: 200 });
  sendPointer(fake, "pointermove", { x: 300, y: 300 });
  assert.equal(motion.get("x"), 0);
});

test("ドラッグ直後のクリックだけを無視し，押しただけのクリックは通す", async () => {
  // ほかのテストのドラッグが残した「直後のクリックを無視する時間」が過ぎるのを待つ．
  await new Promise((resolve) => setTimeout(resolve, CLICK_GRACE_MS * 2));
  const { fake } = setup();
  const isBlocked = (): boolean => {
    const click = new Event("click", { cancelable: true });
    dispatchOnWindow(click);
    return click.defaultPrevented;
  };
  sendPointer(fake, "pointerdown", START);
  sendPointer(fake, "pointerup", START);
  assert.equal(isBlocked(), false);
  dragBy(fake, 20, 0, 4);
  sendPointer(fake, "pointerup", { x: START.x + 80, y: START.y });
  assert.equal(isBlocked(), true);
  assert.equal(isBlocked(), false);
});

test("動きを減らす設定では，離した場所にとどまる", () => {
  const { fake, motion } = setup();
  dragBy(fake, 30, 0, 8);
  const position = motion.get("x");
  reducedMotion.matches = true;
  sendPointer(fake, "pointerup", { x: START.x + 240, y: START.y });
  runUntilIdle();
  assert.equal(motion.get("x"), position);
});

test("破棄するとスタイルが戻り，操作を受け付けない", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  const drag = enableDrag(motion);
  assert.equal(fake.style["userSelect"], "none");
  drag.dispose();
  assert.equal(fake.style["touchAction"], "");
  assert.equal(fake.style["userSelect"], "");
  dragBy(fake, 20, 0, 4);
  assert.equal(motion.get("x"), 0);
  assert.equal(countPendingFrames(), 0);
});

test("端の重さの計算と逆算が一致する", () => {
  for (const value of [-900, -130, -100, 0, 60, 100, 140, 700]) {
    const displayed = applyRubberBand(value, -100, 100, 90);
    assert.ok(Math.abs(displayed) < 190);
    assert.ok(Math.abs(invertRubberBand(displayed, -100, 100, 90) - value) < 1e-6, `${value}`);
  }
  assert.equal(applyRubberBand(500, -100, 100, 0), 100);
});

test("速度は直近の動きだけから求める", () => {
  const tracker = new VelocityTracker();
  const startedAt = getClock();
  // 前半は速く，後半は遅く動かす．
  let x = 0;
  for (let index = 0; index < 40; index++) {
    x += index < 25 ? 40 : 2;
    tracker.add(startedAt + index * 10, x, 0);
  }
  const velocity = tracker.estimate(startedAt + 39 * 10);
  assert.ok(Math.abs(velocity.x - 200) < 1e-6, `${velocity.x}`);
  assert.deepEqual(new VelocityTracker().estimate(0), { x: 0, y: 0 });
});

test("滑らない設定では，勢いよく離しても行き過ぎない", () => {
  const { fake, motion } = setup({ glide: 0 });
  dragBy(fake, 30, 0, 8);
  const position = motion.get("x");
  sendPointer(fake, "pointerup", { x: START.x + 240, y: START.y });
  while (countPendingFrames() > 0) {
    advanceFrame();
    assert.equal(motion.get("x"), position);
  }
});

test("画面の外でボタンが離されていたら，次の動きで操作を終える", () => {
  const { fake, motion, releases } = setup();
  sendPointer(fake, "pointerdown", START);
  sendPointer(fake, "pointermove", { x: 300, y: 300, buttons: 0 });
  sendPointer(fake, "pointermove", { x: 400, y: 400 });
  assert.equal(motion.get("x"), 0);
  assert.equal(releases.length, 0);
});

test("離した直後に経過時間が0のフレームが来ても，位置と速度を保つ", () => {
  const { fake, motion } = setup();
  dragBy(fake, 15, 0, 10);
  const position = motion.get("x");
  sendPointer(fake, "pointerup", { x: START.x + 150, y: START.y });
  const velocity = motion.getVelocity("x");
  assert.ok(velocity > 0);
  advanceFrame(0);
  assert.equal(motion.get("x"), position);
  assert.equal(motion.getVelocity("x"), velocity);
});

test("ドラッグ中に dispose しても onEnd を発火させず rAF を再予約しない", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  let ended = 0;
  const drag = enableDrag(motion, { onEnd: () => ended++ });
  dragBy(fake, 15, 0, 5);
  advanceFrame();
  drag.dispose();
  assert.equal(ended, 0);
  assert.equal(countPendingFrames(), 0);
  assert.equal(fake.style["touchAction"], "");
});

test("pointercancel では canceled: true となり，onCancel 指定時はそちらを呼んで snapTo へ飛ばない", () => {
  const canceledReleases: DragRelease[] = [];
  const endedReleases: DragRelease[] = [];
  const { fake, element } = createElement();
  const motion = animate(element);
  enableDrag(motion, {
    snapTo: [{ x: 0, y: 0 }, { x: 400, y: 0 }],
    onCancel: (release) => canceledReleases.push({ ...release }),
    onEnd: (release) => endedReleases.push({ ...release }),
  });
  dragBy(fake, 20, 0, 4);
  const position = motion.get("x");
  sendPointer(fake, "pointercancel", { x: 0, y: 0 });
  runUntilIdle();
  assert.equal(canceledReleases.length, 1);
  assert.equal(canceledReleases[0]!.canceled, true);
  assert.equal(endedReleases.length, 0);
  assert.equal(motion.get("x"), position);
});

test("setPointerCapture が例外を投げてもリスナーや状態がリークしない", () => {
  const { fake, element } = createElement();
  fake.setPointerCapture = () => {
    throw new Error("capture failed");
  };
  const motion = animate(element);
  const drag = enableDrag(motion);
  dragBy(fake, 10, 0, 4);
  assert.equal(drag.isDragging, true);
  sendPointer(fake, "pointerup", { x: START.x + 40, y: START.y });
  assert.equal(drag.isDragging, false);
  runUntilIdle();
});

test("overdrag と glide の NaN を安全にフォールバックする", () => {
  const { fake, motion } = setup({
    bounds: { left: 0, right: 50 },
    overdrag: Number.NaN,
    glide: Number.NaN,
  });
  dragBy(fake, 30, 0, 5);
  assert.ok(Number.isFinite(motion.get("x")));
  sendPointer(fake, "pointerup", { x: START.x + 150, y: START.y });
  runUntilIdle();
  assert.ok(Number.isFinite(motion.get("x")));
});

test("240Hz の入力でも 80ms 窓で速度を正しく算出できる", () => {
  const tracker = new VelocityTracker();
  const startedAt = getClock();
  const stepMs = 1000 / 240;
  for (let index = 0; index <= 24; index++) {
    tracker.add(startedAt + index * stepMs, index * 2, 0);
  }
  const velocity = tracker.estimate(startedAt + 24 * stepMs);
  assert.ok(Math.abs(velocity.x - 480) < 1, `${velocity.x}`);
});

test("enableDrag の二重登録置換・motion.dispose 連動解除・onMove・cancel・setEnabled が動作する", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  const moved: number[] = [];
  const canceled: number[] = [];
  const first = enableDrag(motion, { onMove: () => moved.push(-1) });
  const second = enableDrag(motion, {
    onMove: (point) => moved.push(point.x),
    onCancel: () => canceled.push(1),
  });
  dragBy(fake, 10, 0, 4);
  assert.ok(moved.every((x) => x >= 0));
  assert.equal(first.isDragging, false);
  assert.equal(second.isDragging, true);

  second.cancel();
  assert.equal(canceled.length, 1);
  assert.equal(second.isDragging, false);

  second.setEnabled(false);
  dragBy(fake, 10, 0, 4);
  assert.equal(second.isDragging, false);

  second.setEnabled(true);
  motion.dispose();
  assert.equal(fake.style["touchAction"], "");
});

test("handle・ignore・composedPath による開始制御が動作する", () => {
  const { fake, element } = createElement();
  let matchHandle = false;
  let matchIgnore = false;
  fake.matches = (selector) =>
    (selector === ".handle" && matchHandle) || (selector === ".ignore" && matchIgnore);
  const motion = animate(element);
  enableDrag(motion, { handle: ".handle", ignore: ".ignore" });

  dragBy(fake, 20, 0, 3);
  assert.equal(motion.get("x"), 0);
  sendPointer(fake, "pointerup", { x: START.x + 60, y: START.y });

  matchHandle = true;
  matchIgnore = true;
  dragBy(fake, 20, 0, 3);
  assert.equal(motion.get("x"), 0);
  sendPointer(fake, "pointerup", { x: START.x + 60, y: START.y });

  matchIgnore = false;
  dragBy(fake, 20, 0, 3);
  assert.ok(motion.get("x") > 0);
  sendPointer(fake, "pointerup", { x: START.x + 60, y: START.y });
  runUntilIdle();
});

test("要素の外側にある祖先が取っ手の指定に一致しても，ドラッグは始まらない", () => {
  const { fake, motion } = setup({ handle: ".handle" });
  // 押した要素そのものは一致せず，closest で要素の外まで探すと祖先に一致する状態にする．
  const outer = new FakeElement();
  fake.closest = ((selector?: string) =>
    selector === ".handle" ? outer : null) as FakeElement["closest"];
  dragBy(fake, 20, 0, 3);
  assert.equal(motion.get("x"), 0);
});

test("離したことが後から分かった場合も，操作の終わりとして扱い，吸着先に収まる", () => {
  const snapTo = [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
  ];
  const { fake, motion, releases } = setup({ snapTo });
  dragBy(fake, 30, 0, 5);
  sendPointer(fake, "pointermove", { x: START.x + 150, y: START.y, buttons: 0 });
  assert.equal(releases.length, 1);
  assert.equal(releases[0]!.canceled, false);
  runUntilIdle();
  assert.equal(motion.get("x"), 200);
});

test("要素の外側にある祖先が編集できても，ドラッグは始まる", () => {
  const { fake, motion } = setup();
  const outer = new FakeElement();
  fake.closest = () => outer;
  dragBy(fake, 20, 0, 3);
  assert.ok(motion.get("x") > 0);
  sendPointer(fake, "pointerup", { x: START.x + 60, y: START.y });
  runUntilIdle();
});

test("破棄したあとに設定を変えても，要素のスタイルを変えない", () => {
  const { fake, element } = createElement();
  const drag = enableDrag(animate(element));
  drag.dispose();
  drag.configure({ axis: "x" });
  assert.equal(fake.style["touchAction"], "");
});

test("範囲の NaN は制限なしとして扱い，逆転した範囲は入れ替える", () => {
  const loose = setup({ bounds: { left: Number.NaN, right: 40 } });
  dragBy(loose.fake, -30, 0, 6);
  sendPointer(loose.fake, "pointerup", { x: START.x - 180, y: START.y });
  runUntilIdle();
  assert.ok(loose.motion.get("x") < -100, `${loose.motion.get("x")}`);

  const swapped = setup({ bounds: { left: 80, right: -20 } });
  dragBy(swapped.fake, 60, 0, 8);
  sendPointer(swapped.fake, "pointerup", { x: START.x + 480, y: START.y });
  runUntilIdle();
  assert.equal(swapped.motion.get("x"), 80);
});
