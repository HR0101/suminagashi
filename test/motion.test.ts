import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { animate, type Motion } from "../src/core/motion.js";
import { onReducedMotionChange } from "../src/core/motionPreference.js";
import { SpringValue } from "../src/core/springValue.js";
import {
  advanceFrame,
  countPendingFrames,
  createElement,
  reducedMotion,
  reportedErrors,
  runUntilIdle,
} from "./fakeBrowser.js";

afterEach(() => {
  reducedMotion.matches = false;
  runUntilIdle();
});

test("目標に届いたら正確な値を書き込み，ループを止める", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  motion.to({ x: 200, scale: 1.1, rotate: 30 });
  runUntilIdle();
  assert.equal(fake.style["transform"], "translate(200px, 0px) rotate(30deg) scale(1.1)");
  assert.equal(countPendingFrames(), 0);
  assert.equal(fake.style["willChange"], "");
});

test("1フレームに何度指示しても，書き込みは1回だけ", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  for (let index = 1; index <= 20; index++) {
    motion.set({ x: index, y: index * 2 });
  }
  motion.to({ scale: 2 });
  assert.equal(fake.writes["transform"] ?? 0, 0);
  advanceFrame();
  assert.equal(fake.writes["transform"], 1);
});

test("値が変わらない静止中の要素には書き込まない", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  motion.set({ x: 10 });
  runUntilIdle();
  const writeCount = fake.writes["transform"];
  motion.set({ x: 10 });
  runUntilIdle();
  assert.equal(fake.writes["transform"], writeCount);
});

test("動作中に目標を変えても，位置と速度が途切れない", () => {
  const { element } = createElement();
  const motion = animate(element);
  motion.to({ x: 300 });
  for (let frame = 0; frame < 8; frame++) {
    advanceFrame();
  }
  const position = motion.get("x");
  const velocity = motion.getVelocity("x");
  motion.to({ x: -100 });
  assert.equal(motion.get("x"), position);
  assert.equal(motion.getVelocity("x"), velocity);
  advanceFrame(0.01);
  assert.ok(Math.abs(motion.get("x") - position) < 0.1);
});

test("同じ要素には同じ Motion を返す", () => {
  const { element } = createElement();
  assert.equal(animate(element), animate(element, { response: 0.2 }));
  const first = animate(element);
  first.dispose();
  assert.notEqual(animate(element), first);
});

test("不正な値は，ほかの値も含めて一切反映しない", () => {
  const { element } = createElement();
  const motion = animate(element);
  assert.throws(() => motion.to({ x: 50, y: Number.NaN }), RangeError);
  assert.throws(() => motion.set({ x: Infinity }), RangeError);
  assert.throws(() => motion.to({ x: 1 }, { velocity: { x: Number.NaN } }), RangeError);
  assert.throws(() => motion.to({ width: 10 } as never), TypeError);
  assert.equal(motion.getTarget("x"), 0);
  assert.equal(countPendingFrames(), 0);
});

test("更新の通知の中で新しい目標を渡しても，動きが止まらない", () => {
  const { element } = createElement();
  const motion = animate(element);
  let hasReturned = false;
  motion.onUpdate(() => {
    if (!hasReturned && motion.get("x") === 100) {
      hasReturned = true;
      motion.to({ x: 0 });
    }
  });
  motion.to({ x: 100 });
  runUntilIdle();
  assert.equal(hasReturned, true);
  assert.equal(motion.get("x"), 0);
});

test("settled は静止で true，破棄で false になり，途中の目標変更では解決しない", async () => {
  const { element } = createElement();
  const motion = animate(element);
  motion.to({ x: 100 });
  let result: boolean | undefined;
  const waiting = motion.settled().then((isSettled) => {
    result = isSettled;
  });
  advanceFrame();
  motion.to({ x: 50 });
  await Promise.resolve();
  assert.equal(result, undefined);
  runUntilIdle();
  await waiting;
  assert.equal(result, true);

  motion.to({ x: 0 });
  const disposed = motion.settled();
  motion.dispose();
  assert.equal(await disposed, false);
});

test("破棄するとスタイルが元に戻り，あとから呼んでも動かない", () => {
  const { fake, element } = createElement();
  fake.style["transform"] = "skewX(4deg)";
  const motion = animate(element);
  motion.to({ x: 100, opacity: 0.5 });
  advanceFrame();
  motion.dispose();
  assert.equal(fake.style["transform"], "skewX(4deg)");
  assert.equal(fake.style["opacity"], "");
  assert.equal(fake.style["willChange"], "");
  motion.to({ x: 500 });
  assert.equal(countPendingFrames(), 0);
});

test("動きを減らす設定では，移動は即座に終わり，不透明度だけが変化する", () => {
  reducedMotion.matches = true;
  const { element } = createElement();
  const motion = animate(element);
  motion.to({ x: 300, opacity: 0 });
  advanceFrame();
  assert.equal(motion.get("x"), 300);
  assert.ok(motion.get("opacity") > 0 && motion.get("opacity") < 1);
  motion.configure({ respectReducedMotion: false });
  motion.to({ x: 0 });
  advanceFrame();
  assert.ok(motion.get("x") > 0);
});

test("弾んで行き過ぎても，不透明度は0から1の範囲で書き込む", () => {
  const { fake, element } = createElement();
  const motion = animate(element, { response: 0.3, dampingRatio: 0.3 });
  motion.to({ opacity: 0 });
  while (countPendingFrames() > 0) {
    advanceFrame();
    const written = Number(fake.style["opacity"]);
    assert.ok(written >= 0 && written <= 1, `${written}`);
  }
});

test("経過時間が0のフレームでは，位置も速度も変わらない", () => {
  const { element } = createElement();
  const motion = animate(element);
  motion.to({ x: 200 }, { velocity: { x: 300 }, spring: { response: 0.7, dampingRatio: 1 } });
  advanceFrame(0);
  assert.equal(motion.get("x"), 0);
  assert.equal(motion.getVelocity("x"), 300);
});

test("ばねの一部だけを指定すると，残りは要素の設定を引き継ぐ", () => {
  const { element: first } = createElement();
  const { element: second } = createElement();
  const partial = animate(first, { response: 0.4, dampingRatio: 0.3 });
  const full = animate(second, { response: 0.2, dampingRatio: 0.3 });
  partial.to({ x: 100 }, { spring: { response: 0.2 } });
  full.to({ x: 100 });
  for (let frame = 0; frame < 6; frame++) {
    advanceFrame();
    assert.equal(partial.get("x"), full.get("x"));
  }
  partial.configure({ response: 0.2 });
  partial.to({ x: 0 });
  full.to({ x: 0 });
  advanceFrame();
  assert.equal(partial.get("x"), full.get("x"));
});

test("onUpdate が例外を投げても Motion は固着せず settled() が解決する", async () => {
  reportedErrors.length = 0;
  const { fake, element } = createElement();
  const motion = animate(element);
  let settledValue: boolean | undefined;
  motion.onUpdate(() => {
    throw new Error("listener failure");
  });
  motion.to({ x: 50 });
  const waiting = motion.settled().then((value) => {
    settledValue = value;
  });
  runUntilIdle();
  await waiting;
  assert.equal(settledValue, true);
  assert.equal(fake.style["willChange"], "");
  assert.ok(reportedErrors.length > 0);
});

test("set で値が変わらない静止中は onUpdate を不要に呼ばない", () => {
  const { element } = createElement();
  const motion = animate(element);
  let calls = 0;
  motion.onUpdate(() => {
    calls++;
  });
  motion.set({ x: 10 });
  runUntilIdle();
  assert.equal(calls, 1);
  motion.set({ x: 10 });
  assert.equal(countPendingFrames(), 0);
  runUntilIdle();
  assert.equal(calls, 1);
});

test("stop() で即座に静止し settled() が解決する", async () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  motion.to({ x: 200 });
  const waiting = motion.settled();
  advanceFrame();
  motion.stop();
  assert.equal(countPendingFrames(), 0);
  assert.equal(fake.style["willChange"], "");
  assert.equal(await waiting, true);
});

test("opacity の空文字や非数値でも NaN にならず，reduced-motion の動的変更に反応する", () => {
  const originalGetComputedStyle = globalThis.getComputedStyle;
  let styleReads = 0;
  try {
    globalThis.getComputedStyle = (() => {
      styleReads++;
      return { opacity: "" };
    }) as unknown as typeof getComputedStyle;
    const { element } = createElement();
    const motion = animate(element);
    motion.to({ opacity: 0.2 });
    assert.equal(motion.get("opacity"), 1);
    motion.dispose();
    const readsAtDispose = styleReads;
    motion.to({ opacity: 0.5 });
    motion.set({ opacity: 0.1 });
    assert.equal(styleReads, readsAtDispose);

    globalThis.getComputedStyle = (() => ({ opacity: "invalid" })) as unknown as typeof getComputedStyle;
    const second = animate(createElement().element);
    second.to({ opacity: 0.3 });
    assert.equal(second.get("opacity"), 1);
    second.dispose();
  } finally {
    globalThis.getComputedStyle = originalGetComputedStyle;
  }

  let notified: boolean | undefined;
  const unsubscribe = onReducedMotionChange((value) => {
    notified = value;
  });
  unsubscribe();
  assert.equal(notified, undefined);
});

test("transform のみ・opacity のみで willChange を最適化する", () => {
  const { fake: transformFake, element: transformEl } = createElement();
  const m1 = animate(transformEl);
  m1.to({ x: 100 });
  assert.equal(transformFake.style["willChange"], "transform");
  m1.dispose();

  const { fake: opacityFake, element: opacityEl } = createElement();
  const m2 = animate(opacityEl);
  m2.to({ opacity: 0 });
  assert.equal(opacityFake.style["willChange"], "opacity");
  m2.dispose();
});

test("scaleX / scaleY・ライフサイクルフック・AbortSignal・SpringValue.drive が動作する", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  const events: string[] = [];
  const deltas: number[] = [];
  motion.onStart(() => events.push("start"));
  motion.onUpdate((delta) => deltas.push(delta));
  motion.onComplete(() => events.push("complete"));
  motion.onDispose(() => events.push("dispose"));
  motion.to({ scaleX: 1.5, scaleY: 0.5 });
  runUntilIdle();
  assert.equal(fake.style["transform"], "translate(0px, 0px) scale(1.5, 0.5)");
  assert.deepEqual(events, ["start", "complete"]);
  assert.ok(deltas.length > 0 && deltas.every((d) => Number.isFinite(d)));

  const controller = new AbortController();
  motion.to({ x: 300 }, { signal: controller.signal });
  advanceFrame();
  controller.abort();
  assert.equal(countPendingFrames(), 0);
  const stoppedX = motion.get("x");
  assert.ok(stoppedX > 0 && stoppedX < 300);

  motion.dispose();
  assert.equal(events.at(-1), "dispose");

  const values: number[] = [];
  const spring = new SpringValue(0);
  spring.target = 100;
  const stopDrive = spring.drive((value) => values.push(value));
  runUntilIdle();
  assert.ok(values.length > 1);
  assert.equal(values.at(-1), 100);
  stopDrive();
});

test("onUpdate の中で stop() を呼んでも settled() が解決し，次の動きの始まりも知らせる", async () => {
  const { element } = createElement();
  const motion = animate(element);
  let startCount = 0;
  motion.onStart(() => startCount++);
  const unsubscribe = motion.onUpdate(() => motion.stop());
  motion.to({ x: 100 });
  const settled = motion.settled();
  advanceFrame();
  advanceFrame();
  assert.equal(await settled, true);
  assert.equal(countPendingFrames(), 0);

  unsubscribe();
  motion.to({ x: 200 });
  assert.equal(startCount, 2);
  runUntilIdle();
});

test("set の直後に stop() を呼んでも，新しい位置を登録先に知らせる", () => {
  const { element } = createElement();
  const motion = animate(element);
  const positions: number[] = [];
  motion.onUpdate(() => positions.push(motion.get("x")));
  motion.set({ x: 300 });
  motion.stop();
  assert.deepEqual(positions, [300]);
  // すでに知らせた位置で止め直しても，重ねては知らせない．
  motion.stop();
  assert.deepEqual(positions, [300]);
});

test("onUpdate の中で止めて動かし直しても，1フレームに1回だけ進む", () => {
  const { element } = createElement();
  const motion = animate(element);
  motion.to({ x: 100 });
  advanceFrame();
  let updateCount = 0;
  const unsubscribe = motion.onUpdate(() => {
    // 同じフレームで繰り返してしまう場合も，テストが終わるように上限を設ける．
    if (++updateCount < 10) {
      motion.stop();
      motion.to({ x: 200 });
    }
  });
  advanceFrame();
  assert.equal(updateCount, 1);
  unsubscribe();
  runUntilIdle();
  assert.equal(motion.get("x"), 200);
});

test("drive の最後の通知で目標を変えても，新しい目標まで動く", () => {
  const spring = new SpringValue(0);
  spring.target = 10;
  const stopDrive = spring.drive((value) => {
    if (value === 10) {
      spring.target = 0;
    }
  });
  runUntilIdle();
  assert.equal(spring.current, 0);
  stopDrive();
});

/** 始まりと終わりの通知を，届いた順に記録する． */
function recordLifecycle(motion: Motion): string[] {
  const events: string[] = [];
  motion.onStart(() => events.push("start"));
  motion.onComplete(() => events.push("complete"));
  return events;
}

test("set だけでは始まりも終わりも知らせず，直後の to では始まりを知らせる", () => {
  const motion = animate(createElement().element);
  const events = recordLifecycle(motion);
  motion.set({ x: 50 });
  runUntilIdle();
  assert.deepEqual(events, []);

  motion.set({ x: 0 });
  motion.to({ x: 100 });
  motion.to({ x: 120 });
  assert.deepEqual(events, ["start"]);
  runUntilIdle();
  assert.deepEqual(events, ["start", "complete"]);
});

test("動きを減らす設定の to も，始まりと終わりを1回ずつ知らせる", () => {
  reducedMotion.matches = true;
  const motion = animate(createElement().element);
  const events = recordLifecycle(motion);
  motion.to({ x: 100 });
  runUntilIdle();
  assert.equal(motion.get("x"), 100);
  assert.deepEqual(events, ["start", "complete"]);
});

test("途中で保持して静止したまま放しても，次の動きの始まりを知らせる", () => {
  const motion = animate(createElement().element);
  const events = recordLifecycle(motion);
  motion.to({ x: 100 });
  advanceFrame();
  motion.setHeld(true);
  motion.set({ x: motion.get("x") });
  runUntilIdle();
  motion.setHeld(false);
  assert.deepEqual(events, ["start"]);
  motion.to({ x: 200 });
  runUntilIdle();
  assert.deepEqual(events, ["start", "start", "complete"]);
});

test("破棄したあとに保持をやめても，ほかの処理が付けたスタイルを上書きしない", () => {
  const { fake, element } = createElement();
  const motion = animate(element);
  motion.setHeld(true);
  assert.equal(fake.style["willChange"], "transform");
  motion.onDispose(() => {
    element.style.willChange = "opacity";
    motion.setHeld(false);
  });
  motion.dispose();
  assert.equal(fake.style["willChange"], "opacity");
  motion.setHeld(true);
  motion.setHeld(false);
  assert.equal(fake.style["willChange"], "opacity");
});

test("動きを減らす設定の通知先が1つ失敗しても，残りの通知先に届く", () => {
  const savedMatchMedia = globalThis.matchMedia;
  const query = Object.assign(new EventTarget(), { matches: true });
  const received: boolean[] = [];
  const errorCount = reportedErrors.length;
  const unsubscribes: (() => void)[] = [];
  try {
    globalThis.matchMedia = (() => query) as unknown as typeof matchMedia;
    unsubscribes.push(
      onReducedMotionChange(() => {
        throw new Error("通知先の例外");
      }),
      onReducedMotionChange((reduced) => received.push(reduced)),
    );
    query.dispatchEvent(new Event("change"));
  } finally {
    for (const unsubscribe of unsubscribes) {
      unsubscribe();
    }
    globalThis.matchMedia = savedMatchMedia;
  }
  assert.deepEqual(received, [true]);
  assert.equal(reportedErrors.length, errorCount + 1);
});
