import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Completion } from "../src/core/completion.js";
import { animate, startTask } from "../src/core/index.js";
import { createBead } from "../src/bead/index.js";
import { createBleed } from "../src/bleed/index.js";
import { createBlot, type BlotOptions } from "../src/blot/index.js";
import { createBridge } from "../src/bridge/index.js";
import { createBrim } from "../src/brim/index.js";
import { createCrest } from "../src/crest/index.js";
import { createDrip } from "../src/drip/index.js";
import { createFlow } from "../src/flow/index.js";
import { createFluid } from "../src/fluid/index.js";
import { createLens } from "../src/lens/index.js";
import { createPlume } from "../src/plume/index.js";
import { attachLiquid, listLiquidDesigns, type LiquidPatternName } from "../src/recipes/index.js";
import { createRipple } from "../src/ripple/index.js";
import { createSeam } from "../src/seam/index.js";
import { createSplash } from "../src/splash/index.js";
import { createSwell } from "../src/swell/index.js";
import { createSwirl } from "../src/swirl/index.js";
import { createTide } from "../src/tide/index.js";
import { createVeil } from "../src/veil/index.js";
import { createWake } from "../src/wake/index.js";
import { createWeir } from "../src/weir/index.js";
import { createWell } from "../src/well/index.js";
import {
  advanceFrame,
  changeReducedMotion,
  countPendingFrames,
  reportedErrors,
  runUntilIdle,
} from "./fakeBrowser.js";
import { asElement, createMockElement, createMockRect, installDomMocks } from "./_extendedDomMock.js";

/** 待つための操作．21種すべてと attachLiquid が持つ． */
interface Awaitable {
  settled(): Promise<boolean>;
  onComplete(listener: () => void): () => void;
  dispose(): void;
}

/** 動かす操作を，パターンによらず同じ形で呼ぶためのもの． */
interface Stage {
  readonly liquid: Awaitable;
  /** 行き先のある動きか，1回きりの動きを始める． */
  start(): void;
  /** 別の行き先を指示する．1回きりの動きでは，もう1回始める． */
  turn(): void;
}

const MAX_FRAMES = 1200;
/** 動きの途中とみなすまでのフレーム数． */
const MIDWAY_FRAMES = 3;

/** 位置の決まった項目の要素． */
function createItem(left: number, top = 20, width = 40, height = 40): HTMLElement {
  const item = createMockElement(width, height);
  item.getBoundingClientRect = () => createMockRect(left, top, width, height);
  return asElement(Object.assign(item, { isConnected: true }));
}

function createContainer(width = 400, height = 120): HTMLElement {
  return asElement(Object.assign(createMockElement(width, height), { isConnected: true }));
}

/** 近づけると糸がつながり，離すと切れる2つの要素． */
function createFluidStage(): Stage {
  const positions = [0, 200];
  const elements = positions.map((left) => {
    const mock = createMockElement(40, 40);
    mock.getBoundingClientRect = () => createMockRect(left, 20, 40, 40);
    return asElement(Object.assign(mock, { isConnected: true, offsetWidth: 40, offsetHeight: 40 }));
  });
  const liquid = createFluid(createContainer(), { mergeDistance: 24 });
  elements.forEach((element) => liquid.add(element));
  liquid.refresh();
  advanceFrame();
  const motion = animate(elements[1]!);
  return {
    liquid,
    start: () => motion.set({ x: -150 }),
    turn: () => motion.set({ x: 0 }),
  };
}

const STAGES: Readonly<Record<LiquidPatternName, () => Stage>> = {
  fluid: createFluidStage,
  flow() {
    const liquid = createFlow(createContainer());
    const items = [createItem(0), createItem(100), createItem(300)];
    liquid.select(items[0]!, { immediate: true });
    return {
      liquid,
      start: () => liquid.select(items[1]!),
      turn: () => liquid.select(items[2]!),
    };
  },
  ripple() {
    const liquid = createRipple(createContainer(), { trigger: "manual" });
    return { liquid, start: () => liquid.drop(40, 30), turn: () => liquid.drop(200, 60) };
  },
  veil() {
    const liquid = createVeil(createContainer());
    return { liquid, start: () => liquid.open(), turn: () => liquid.close() };
  },
  tide() {
    const liquid = createTide(createContainer(), { colors: ["red", "blue"], values: [1, 1] });
    return { liquid, start: () => liquid.to([3, 1]), turn: () => liquid.to([1, 3]) };
  },
  bead() {
    const liquid = createBead(createContainer(60, 30));
    return { liquid, start: () => liquid.to(1), turn: () => liquid.to(0) };
  },
  wake() {
    const liquid = createWake(createContainer(), { trigger: "manual" });
    const sweep = (x: number): void => {
      liquid.move(x, 30);
      // 現れる前に離すと，何も見せずに終わるため，1フレーム動かしてから離す．
      startTask(() => {
        liquid.leave();
        return false;
      });
    };
    return { liquid, start: () => sweep(40), turn: () => sweep(300) };
  },
  swirl() {
    const liquid = createSwirl(createContainer(60, 60), { progress: 0 });
    return { liquid, start: () => liquid.setProgress(0.8), turn: () => liquid.setProgress(0.2) };
  },
  brim() {
    const liquid = createBrim(createContainer(), { trigger: "manual" });
    return { liquid, start: () => liquid.focus(), turn: () => liquid.blur() };
  },
  plume() {
    const liquid = createPlume(createContainer(), {
      panel: { x: 80, y: 20, width: 200, height: 60, radius: 12 },
      anchor: { x: 180, y: 110 },
    });
    return { liquid, start: () => liquid.open(), turn: () => liquid.close() };
  },
  bridge() {
    const steps = [createItem(20), createItem(160), createItem(300)];
    const liquid = createBridge(createContainer(), { steps, step: 0 });
    return { liquid, start: () => liquid.toStep(2), turn: () => liquid.toStep(1) };
  },
  swell() {
    const liquid = createSwell(createContainer(), { progress: 0.2, source: null });
    return { liquid, start: () => liquid.to(0.9), turn: () => liquid.to(0.4) };
  },
  splash() {
    const liquid = createSplash(createContainer(), { trigger: "manual" });
    return { liquid, start: () => liquid.burst(40, 30), turn: () => liquid.burst(200, 60) };
  },
  bleed() {
    const liquid = createBleed(createContainer());
    return { liquid, start: () => liquid.setProgress(1), turn: () => liquid.setProgress(0.3) };
  },
  blot() {
    const liquid = createBlot(createContainer());
    return { liquid, start: () => liquid.spread(), turn: () => liquid.retract() };
  },
  crest() {
    const liquid = createCrest(createContainer());
    return { liquid, start: () => liquid.setLevel(0.9), turn: () => liquid.setLevel(0.3) };
  },
  seam() {
    const liquid = createSeam(createContainer(), { ratio: 0.5 });
    return { liquid, start: () => liquid.setRatio(0.9), turn: () => liquid.setRatio(0.2) };
  },
  well() {
    const liquid = createWell(createContainer());
    const open = (x: number): void => liquid.focusRect({ x, y: 20, width: 60, height: 40 });
    return { liquid, start: () => open(20), turn: () => open(200) };
  },
  lens() {
    const liquid = createLens(createContainer(), { count: 5, style: "pips", activeIndex: 0 });
    return { liquid, start: () => liquid.setActive(4), turn: () => liquid.setActive(1) };
  },
  weir() {
    const liquid = createWeir(createContainer(), { values: [1, 1], maxValue: 10 });
    return { liquid, start: () => liquid.setValues([9, 5]), turn: () => liquid.setValues([2, 8]) };
  },
  drip() {
    const liquid = createDrip(createContainer());
    return { liquid, start: () => liquid.drop(0.3), turn: () => liquid.drop(0.7) };
  },
};
const PATTERNS = Object.keys(STAGES) as LiquidPatternName[];
// 同じ指示をくり返すたびに，新しい動きが生まれるもの．
const ONE_SHOT: readonly LiquidPatternName[] = ["ripple", "wake", "splash", "drip"];
// 見えない間は計算をやめるもの．
const PAUSED_OFFSCREEN: readonly LiquidPatternName[] = [
  "swirl", "bleed", "blot", "crest", "seam", "well", "lens", "weir", "drip",
];

/** 待った結果と通知の回数を数える． */
function track(liquid: Awaitable): { results: boolean[]; completions: number; wait(): void } {
  const record = {
    results: [] as boolean[],
    completions: 0,
    wait: () => void liquid.settled().then((isSettled) => record.results.push(isSettled)),
  };
  liquid.onComplete(() => record.completions++);
  return record;
}

/** 待機の結果が届くまで，ほかの処理に順番を譲る． */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** 予約がなくなるか，上限に達するまで進める．進めたフレーム数を返す． */
function runFrames(maxFrames = MAX_FRAMES): number {
  let count = 0;
  while (countPendingFrames() > 0 && count < maxFrames) {
    advanceFrame();
    count++;
  }
  return count;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  changeReducedMotion(false);
  assert.deepEqual(reportedErrors.splice(0), []);
});

function setUp(): ReturnType<typeof installDomMocks> {
  const dom = installDomMocks();
  const scope = globalThis as Record<string, unknown>;
  const { random } = Math;
  // 波の立つ場所などで，かかるフレーム数が変わらないようにする．
  Math.random = () => 0.3;
  scope["DOMMatrix"] = class {
    e = 0;
    f = 0;
  };
  scope["getComputedStyle"] = () => ({
    position: "static",
    transform: "none",
    borderTopLeftRadius: "8px",
  });
  cleanups.push(() => {
    Math.random = random;
    delete scope["DOMMatrix"];
    dom.restore();
  });
  return dom;
}

function own<T extends Awaitable>(liquid: T): T {
  cleanups.push(() => liquid.dispose());
  return liquid;
}

function createStage(name: LiquidPatternName): Stage {
  const stage = STAGES[name]();
  own(stage.liquid);
  runFrames(MIDWAY_FRAMES);
  return stage;
}

for (const name of PATTERNS) {
  test(`${name}: 動いていなければすぐに終わり，動かすと静止したときに1回だけ知らせる`, async () => {
    setUp();
    const { liquid, start } = createStage(name);
    const record = track(liquid);
    record.wait();
    await flush();
    assert.deepEqual(record.results, [true], "動いていないのに待たされました");
    runFrames(MIDWAY_FRAMES);
    assert.equal(record.completions, 0, "動いていないのに知らされました");

    start();
    if (name === "fluid") {
      // 糸が伸び縮みするかどうかは，要素の移動を受け取って描くまでわからない．
      advanceFrame();
    }
    record.wait();
    await flush();
    assert.equal(record.results.length, 1, "動き終わる前に終わりました");
    runFrames();
    await flush();
    assert.deepEqual(record.results, [true, true]);
    assert.equal(record.completions, 1);
    assert.equal(countPendingFrames(), 0, "静止後もループが残っています");
  });

  test(`${name}: 途中で行き先を変えると，最後の動きが終わったときに1回だけ知らせる`, async () => {
    setUp();
    const { liquid, start, turn } = createStage(name);
    const record = track(liquid);
    start();
    runFrames(MIDWAY_FRAMES);
    record.wait();
    turn();
    record.wait();
    await flush();
    assert.deepEqual(record.results, []);
    runFrames();
    await flush();
    assert.deepEqual(record.results, [true, true]);
    assert.equal(record.completions, 1);
  });

  test(`${name}: 途中で破棄すると false になり，知らせない`, async () => {
    setUp();
    const { liquid, start } = createStage(name);
    const record = track(liquid);
    start();
    runFrames(MIDWAY_FRAMES);
    record.wait();
    liquid.dispose();
    record.wait();
    runFrames();
    await flush();
    assert.deepEqual(record.results, [false, false]);
    assert.equal(record.completions, 0);
    assert.equal(countPendingFrames(), 0);
  });

  test(`${name}: 動きを減らす設定でも，1回だけ知らせる`, async () => {
    setUp();
    changeReducedMotion(true);
    const { liquid, start, turn } = createStage(name);
    const record = track(liquid);
    start();
    assert.equal(record.completions, 0, "指示の中で知らせると，すぐ後の登録に間に合いません");
    record.wait();
    runFrames();
    record.wait();
    await flush();
    assert.deepEqual(record.results, [true, true]);
    assert.equal(record.completions, 1);
    if (!ONE_SHOT.includes(name)) {
      start();
      runFrames();
      assert.equal(record.completions, 1, "同じ行き先の指示で知らされました");
    }
    turn();
    runFrames();
    assert.equal(record.completions, 2, "別の行き先の指示で知らされません");
    assert.equal(countPendingFrames(), 0);
  });

  test(`${name}: 途中で動きを減らす設定に切り替えても，待ち続けない`, async () => {
    setUp();
    const { liquid, start } = createStage(name);
    const record = track(liquid);
    start();
    runFrames(MIDWAY_FRAMES);
    record.wait();
    changeReducedMotion(true);
    runFrames();
    await flush();
    assert.deepEqual(record.results, [true]);
    assert.equal(record.completions, 1);
    assert.equal(countPendingFrames(), 0);
  });

  test(`${name}: 途中で画面外に出ても，画面外で指示しても，待ち続けない`, async () => {
    const dom = setUp();
    const { liquid, start, turn } = createStage(name);
    const record = track(liquid);
    start();
    runFrames(MIDWAY_FRAMES);
    record.wait();
    dom.triggerIntersect(false);
    const frames = runFrames();
    await flush();
    assert.deepEqual(record.results, [true]);
    assert.equal(record.completions, 1);
    turn();
    record.wait();
    const framesAfterTurn = runFrames();
    await flush();
    assert.deepEqual(record.results, [true, true]);
    assert.equal(record.completions, 2);
    assert.equal(countPendingFrames(), 0);
    if (PAUSED_OFFSCREEN.includes(name)) {
      assert.ok(frames <= 3 && framesAfterTurn <= 3, `${frames}・${framesAfterTurn}フレーム動きました`);
    }
    dom.triggerIntersect(true);
    runFrames();
    assert.equal(record.completions, 2, "画面に戻っただけで知らされました");
  });

  test(`${name}: 知らせの中で指示や破棄をしても壊れない`, async () => {
    setUp();
    const { liquid, start, turn } = createStage(name);
    let count = 0;
    const stop = liquid.onComplete(() => {
      count++;
      // 同じ行き先の指示は，何度出しても新しい動きにならない．
      if (!ONE_SHOT.includes(name) || count === 1) {
        start();
      }
    });
    start();
    runFrames();
    assert.equal(count, ONE_SHOT.includes(name) ? 2 : 1);
    assert.equal(countPendingFrames(), 0);
    stop();
    liquid.onComplete(() => liquid.dispose());
    turn();
    runFrames();
    assert.equal(count, ONE_SHOT.includes(name) ? 2 : 1, "解除したあとも知らされました");
    assert.equal(await liquid.settled(), false);
    assert.equal(countPendingFrames(), 0);
  });

  test(`${name}: 誰も待っていなければ，見張るためのフレームを使わない`, () => {
    setUp();
    const measure = (isAwaited: boolean): number => {
      const { liquid, start } = createStage(name);
      if (isAwaited) {
        liquid.onComplete(() => {});
      }
      start();
      const frames = runFrames();
      liquid.dispose();
      return frames;
    };
    const frames = measure(false);
    const awaitedFrames = measure(true);
    assert.ok(
      frames <= awaitedFrames && awaitedFrames <= frames + 1,
      `待たないとき ${frames}，待つとき ${awaitedFrames} フレーム`,
    );
  });
}

// 途中の動きを消す操作．待っている側には終わったことだけを返し，動き終えたとは知らせない．
const CLEARABLE: readonly LiquidPatternName[] = ["ripple", "wake", "splash", "drip", "bridge", "fluid"];
for (const name of CLEARABLE) {
  test(`${name}: clear で消すと true になり，知らせない`, async () => {
    setUp();
    const { liquid, start } = createStage(name);
    const record = track(liquid);
    start();
    runFrames(MIDWAY_FRAMES);
    record.wait();
    (liquid as Awaitable & { clear(): void }).clear();
    await flush();
    assert.deepEqual(record.results, [true]);
    runFrames();
    assert.equal(record.completions, 0);
    assert.equal(countPendingFrames(), 0);
  });
}

/** 手で保持する操作．release は，離す操作のほかに，保持をやめさせる操作も並べる． */
interface HoldCase {
  create(): { liquid: Awaitable; hold(): void; releases: readonly (() => void)[] };
}

const HOLD_CASES: Readonly<Record<string, HoldCase["create"]>> = {
  seam() {
    const liquid = createSeam(createContainer());
    return { liquid, hold: () => liquid.pull(40, 0.5), releases: [() => liquid.release()] };
  },
  veil() {
    const liquid = createVeil(createContainer(), { progress: 0.5 });
    return {
      liquid,
      hold: () => liquid.pull(30, 0.5),
      releases: [() => liquid.release(), () => liquid.set(1)],
    };
  },
  swell() {
    const liquid = createSwell(createContainer(), { progress: 0.5, source: null });
    return {
      liquid,
      hold: () => liquid.pull(30, 0.5),
      releases: [() => liquid.release(), () => liquid.set(1)],
    };
  },
  wake() {
    const liquid = createWake(createContainer(), { trigger: "manual" });
    return { liquid, hold: () => liquid.move(80, 40), releases: [() => liquid.leave()] };
  },
  splash() {
    const liquid = createSplash(createContainer(), { trigger: "manual" });
    return {
      liquid,
      hold: () => liquid.attract(80, 40),
      releases: [() => liquid.release(), () => liquid.absorb()],
    };
  },
  bridge() {
    const steps = [createItem(20), createItem(160)];
    const liquid = createBridge(createContainer(), { steps, step: 0 });
    return {
      liquid,
      hold: () => liquid.preview(steps[0]!, 120, 80),
      releases: [() => liquid.clearPreview(), () => liquid.clearPreview({ immediate: true })],
    };
  },
};
for (const [name, create] of Object.entries(HOLD_CASES)) {
  test(`${name}: 保持している間は終わらず，離したあとに終わる`, async () => {
    setUp();
    const { releases } = create();
    for (const isReduced of [false, true]) {
      changeReducedMotion(isReduced);
      for (let index = 0; index < releases.length; index++) {
        const label = `動きを減らす設定 ${isReduced}，離し方 ${index}`;
        const stage = create();
        const record = track(own(stage.liquid));
        stage.hold();
        record.wait();
        assert.ok(runFrames() < MAX_FRAMES, `${label}：保持している間，ループが回り続けます`);
        await flush();
        assert.deepEqual(record.results, [], `${label}：離す前に終わりました`);
        stage.hold();
        runFrames();
        assert.equal(record.completions, 0, label);
        stage.releases[index]!();
        runFrames();
        await flush();
        assert.deepEqual(record.results, [true], label);
        assert.equal(record.completions, 1, label);
      }
    }
  });
}

test("保持している途中で clear すると終わり，次の動きはまた待てる", async () => {
  setUp();
  const wake = own(createWake(createContainer(), { trigger: "manual" }));
  const splash = own(createSplash(createContainer(), { trigger: "manual" }));
  const record = track(wake);
  const splashRecord = track(splash);
  wake.move(40, 40);
  splash.attract(40, 40);
  runFrames(MIDWAY_FRAMES);
  record.wait();
  splashRecord.wait();
  wake.clear();
  splash.clear();
  await flush();
  assert.deepEqual([record.results, splashRecord.results], [[true], [true]]);
  wake.move(40, 40);
  splash.burst(40, 40);
  record.wait();
  splashRecord.wait();
  runFrames();
  await flush();
  assert.deepEqual([record.results, splashRecord.results], [[true], [true, true]]);
  wake.leave();
  runFrames();
  await flush();
  assert.deepEqual(record.results, [true, true]);
});

/** 揺らすこと自体が指示の操作． */
const SWAY_CASES: Readonly<
  Record<string, () => { liquid: Awaitable; move(): void; sway(): void }>
> = {
  tide() {
    const liquid = createTide(createContainer(), { colors: ["red", "blue"], values: [1, 1] });
    return { liquid, move: () => liquid.to([3, 1]), sway: () => liquid.push(0) };
  },
  veil() {
    const liquid = createVeil(createContainer(), { progress: 0.5 });
    return { liquid, move: () => liquid.to(0.8), sway: () => liquid.push() };
  },
  swell() {
    const liquid = createSwell(createContainer(), { progress: 0.5, source: null });
    return { liquid, move: () => liquid.to(0.8), sway: () => liquid.push() };
  },
  bead() {
    const liquid = createBead(createContainer(60, 30));
    return { liquid, move: () => liquid.to(1), sway: () => liquid.nudge(1) };
  },
  seam() {
    const liquid = createSeam(createContainer());
    return { liquid, move: () => liquid.setRatio(0.8), sway: () => liquid.push() };
  },
  brim() {
    const liquid = createBrim(createContainer(), { trigger: "manual" });
    liquid.focus();
    return { liquid, move: () => liquid.blur(), sway: () => liquid.pulse() };
  },
  plume() {
    const liquid = createPlume(createContainer(), {
      panel: { x: 80, y: 20, width: 200, height: 60, radius: 12 },
      anchor: { x: 180, y: 110 },
      open: true,
    });
    return {
      liquid,
      move: () => liquid.setAnchor({ x: 120, y: 110 }),
      sway: () => liquid.pulse(),
    };
  },
  bridge() {
    const steps = [createItem(20), createItem(160), createItem(300)];
    const liquid = createBridge(createContainer(), { steps, step: 1 });
    return { liquid, move: () => liquid.toStep(2), sway: () => liquid.pulse() };
  },
  swirl() {
    const liquid = createSwirl(createContainer(60, 60), { progress: 0.5 });
    return { liquid, move: () => liquid.setProgress(0.9), sway: () => liquid.pulse() };
  },
  weir() {
    const liquid = createWeir(createContainer(), { values: [1, 1], maxValue: 10 });
    return { liquid, move: () => liquid.setValues([9, 5]), sway: () => liquid.push() };
  },
};
for (const [name, create] of Object.entries(SWAY_CASES)) {
  test(`${name}: 揺らす指示では，揺れが消えるまで待つ`, async () => {
    setUp();
    const { liquid, sway, move } = create();
    const record = track(own(liquid));
    runFrames();
    await flush();
    const before = record.completions;
    sway();
    record.wait();
    await flush();
    assert.deepEqual(record.results, [], "揺れている間に終わりました");
    let completedAt = -1;
    let frames = 0;
    for (; countPendingFrames() > 0 && frames < MAX_FRAMES; frames++) {
      advanceFrame();
      if (completedAt < 0 && record.completions > before) {
        completedAt = frames;
      }
    }
    await flush();
    assert.deepEqual(record.results, [true]);
    assert.equal(record.completions, before + 1);
    assert.ok(completedAt >= frames - 2, `${frames}フレーム中の${completedAt}で終わりました`);
    // 揺らしたあとの普通の移動は，あとに残る揺れを待たない．
    move();
    record.wait();
    runFrames();
    await flush();
    assert.equal(record.completions, before + 2);
  });
}

test("行き先のある動きでは，あとに残る揺れを待たない", async () => {
  setUp();
  const tide = own(createTide(createContainer(), { colors: ["red", "blue"], values: [1, 1] }));
  // 誰も待たずに揺らした分が，次の動きの待ち方に残らないことも合わせて確かめる．
  tide.push(0);
  runFrames();
  let completedAt = 0;
  let frames = 0;
  tide.onComplete(() => (completedAt = frames));
  tide.to([3, 1]);
  for (; countPendingFrames() > 0 && frames < MAX_FRAMES; frames++) {
    advanceFrame();
  }
  assert.ok(completedAt > 0 && completedAt < frames * 0.7, `${frames}フレーム中の${completedAt}`);
});

test("誰も待たずに揺らしたあとでも，次の動きでは，あとに残る揺れを待たない", async () => {
  setUp();
  const plume = own(
    createPlume(createContainer(), {
      panel: { x: 80, y: 20, width: 200, height: 60, radius: 12 },
      anchor: { x: 180, y: 110 },
    }),
  );
  const brim = own(createBrim(createContainer(), { trigger: "manual" }));
  for (const [name, liquid, prepare, move] of [
    ["plume", plume, () => plume.close(), () => plume.open()],
    ["brim", brim, () => brim.blur(), () => brim.focus()],
  ] as const) {
    /** 動き始めてから，settled が終わるまでのフレーム数． */
    const measure = async (isSwayed: boolean): Promise<number> => {
      move();
      runFrames();
      prepare();
      runFrames(MIDWAY_FRAMES);
      if (isSwayed) {
        // 閉じる指示のあとに揺らし，揺らした指示が最後になるようにする．
        liquid.pulse();
      }
      runFrames();
      await flush();
      let isDone = false;
      let frames = 0;
      move();
      void liquid.settled().then(() => (isDone = true));
      for (; !isDone && frames < MAX_FRAMES; frames++) {
        advanceFrame();
        await flush();
      }
      runFrames();
      return frames;
    };
    const plain = await measure(false);
    const swayed = await measure(true);
    assert.ok(Math.abs(swayed - plain) <= 1, `${name}：揺らす前 ${plain}，あと ${swayed} フレーム`);
  }
});

test("引いている間に to で行き先を変えても，離すまで終わらない", async () => {
  setUp();
  const veil = own(createVeil(createContainer(), { progress: 0.5 }));
  const swell = own(createSwell(createContainer(), { progress: 0.5, source: null }));
  for (const liquid of [veil, swell]) {
    const record = track(liquid);
    liquid.pull(30, 0.5);
    liquid.to(0.8);
    record.wait();
    runFrames();
    await flush();
    assert.deepEqual(record.results, [], "引いているのに終わりました");
    liquid.release();
    runFrames();
    await flush();
    assert.deepEqual(record.results, [true]);
    assert.equal(record.completions, 1);
    assert.equal(liquid.progress, 0.8);
  }
});

test("Plume は，動きを減らす設定で開いたまま指す位置を変えても，新しい位置に描き直す", () => {
  setUp();
  changeReducedMotion(true);
  const container = createContainer();
  const plume = own(
    createPlume(container, {
      panel: { x: 80, y: 20, width: 200, height: 60, radius: 12 },
      anchor: { x: 180, y: 110 },
      open: true,
    }),
  );
  let completions = 0;
  plume.onComplete(() => completions++);
  const canvas = (container as unknown as ReturnType<typeof createMockElement>).children[0]!;
  const context = canvas.getContext("2d")!;
  const points: number[] = [];
  for (const name of ["moveTo", "lineTo", "quadraticCurveTo", "bezierCurveTo"] as const) {
    context[name] = (...args: number[]) => void points.push(...args);
  }
  plume.setAnchor({ x: 100, y: 118 });
  assert.ok(points.some((value) => Math.abs(value - 118) < 1), `指す先まで描いていません: ${points}`);
  runFrames();
  assert.equal(completions, 1);
});

test("動き続ける液体でも，指示した動きの終わりを待てる", async () => {
  setUp();
  const tide = own(
    createTide(createContainer(), { colors: ["red", "blue"], values: [1, 1], sway: 1 }),
  );
  const swell = own(createSwell(createContainer(), { progress: 0.2, source: null, sway: 1 }));
  const swirl = own(createSwirl(createContainer(60, 60)));
  const drip = own(createDrip(createContainer(), { style: "typing" }));
  drip.setTyping(true);
  runFrames(60);
  for (const liquid of [tide, swell, swirl, drip]) {
    assert.equal(await liquid.settled(), true, "動き続ける分を待っています");
  }
  const records = [tide, swell, swirl, drip].map(track);
  tide.to([3, 1]);
  swell.to(0.9);
  swirl.stop();
  swirl.start();
  drip.drop(0.5);
  records.forEach((record) => record.wait());
  await flush();
  runFrames(400);
  await flush();
  assert.deepEqual(records.map(({ completions }) => completions), [1, 1, 1, 1]);
  tide.push(0);
  assert.ok(runFrames(3) === 3);
  assert.equal(records[0]!.completions, 2, "揺らし続ける Tide の push は，すぐに終わる");
});

test("set で途中から値を置くと，その値に着いたものとして1回だけ知らせる", async () => {
  setUp();
  const bead = own(createBead(createContainer(60, 30)));
  const tide = own(createTide(createContainer(), { colors: ["red", "blue"], values: [1, 1] }));
  const swell = own(createSwell(createContainer(), { progress: 0.2, source: null }));
  const veil = own(createVeil(createContainer()));
  const cases = [
    { liquid: bead, move: () => bead.to(1), set: () => bead.set(0.5) },
    { liquid: tide, move: () => tide.to([3, 1]), set: () => tide.set([1, 2]) },
    { liquid: swell, move: () => swell.to(0.9), set: () => swell.set(0.5) },
    { liquid: veil, move: () => veil.open(), set: () => veil.set(0.5) },
  ];
  for (const { liquid, move, set } of cases) {
    const record = track(liquid);
    set();
    runFrames();
    assert.equal(record.completions, 0, "動いていないときの set で知らされました");
    move();
    runFrames(MIDWAY_FRAMES);
    record.wait();
    set();
    runFrames();
    await flush();
    assert.deepEqual(record.results, [true]);
    assert.equal(record.completions, 1);
  }
});

/** covered の結果と，かかったフレーム数を調べる． */
async function measureCover(
  options: BlotOptions,
  interrupt?: (blot: ReturnType<typeof createBlot>) => void,
): Promise<{ isCovered: boolean | undefined; frames: number; progress: number }> {
  const blot = createBlot(createContainer(), options);
  let isCovered: boolean | undefined;
  blot.spread();
  void blot.covered().then((result) => (isCovered = result));
  let frames = 0;
  for (; isCovered === undefined && frames < 300; frames++) {
    advanceFrame();
    if (frames === MIDWAY_FRAMES) {
      interrupt?.(blot);
    }
    await flush();
  }
  const { progress } = blot.getSnapshot();
  blot.dispose();
  return { isCovered, frames, progress };
}

test("Blot の covered は，静止する前の，全体を覆った時点で終わる", async () => {
  setUp();
  const blot = own(createBlot(createContainer()));
  assert.equal(await blot.covered(), false, "広げていないのに覆ったと答えました");
  const { isCovered, frames, progress } = await measureCover({});
  assert.equal(isCovered, true);
  // 輪郭を線分で描くため，円の内側を通る分だけ，広がりきる直前まで待つ必要がある．
  assert.ok(progress >= 0.982, `${progress} で覆ったと答えました`);
  blot.spread();
  const settledFrames = runUntilIdle();
  assert.ok(frames < settledFrames * 0.7, `覆い終わり ${frames}，静止 ${settledFrames}`);
  assert.equal(await blot.covered(), true, "すでに覆っているのに待たされました");
  assert.equal(countPendingFrames(), 0);
});

test("Blot の covered は，濃さも変わる wash では濃くなりきるまで，弾むばねでは静止するまで待つ", async () => {
  setUp();
  const wash = await measureCover({ style: "wash" });
  assert.equal(wash.isCovered, true);
  assert.ok(wash.progress >= 0.999, `${wash.progress} で覆ったと答えました`);
  const bouncy = await measureCover({ spring: { response: 0.4, dampingRatio: 0.3 } });
  assert.equal(bouncy.isCovered, true);
  assert.ok(Math.abs(bouncy.progress - 1) < 0.002, `${bouncy.progress} で覆ったと答えました`);
});

test("Blot の covered は，途中で縮めた・破棄した・全体を覆わない使い方では false になる", async () => {
  setUp();
  const retracted = await measureCover({}, (blot) => blot.retract());
  const disposed = await measureCover({}, (blot) => blot.dispose());
  const restyled = await measureCover({}, (blot) => blot.configure({ style: "stamp" }));
  const stamp = await measureCover({ style: "stamp" });
  const reveal = await measureCover({ reveal: true });
  for (const { isCovered, frames } of [retracted, disposed, restyled, stamp, reveal]) {
    assert.equal(isCovered, false);
    assert.ok(frames <= MIDWAY_FRAMES + 3, `${frames}フレーム待たされました`);
  }
  changeReducedMotion(true);
  assert.deepEqual(await measureCover({}).then(({ isCovered }) => isCovered), true);
});

test("attachLiquid の戻り値からも待てる", async () => {
  setUp();
  const design = listLiquidDesigns()[0]!.design;
  for (const name of PATTERNS) {
    const attachment = attachLiquid(createContainer(), design, {
      pattern: name,
      autoBind: false,
      items: [createItem(20), createItem(160), createItem(300)],
      value: 0.2,
    });
    runFrames(400);
    const record = track(attachment);
    attachment.trigger();
    if (name !== "fluid" && name !== "flow") {
      record.wait();
      await flush();
      assert.deepEqual(record.results, [], `${name}：trigger の直後に終わりました`);
      runFrames(600);
      await flush();
      assert.deepEqual(record.results, [true], name);
      assert.equal(record.completions, 1, name);
    }
    attachment.dispose();
    assert.equal(await attachment.settled(), false, name);
  }
});

test("Completion: 終わりを先に待つ側がいれば，あとから登録しても両方に1回ずつ届く", async () => {
  let hasArrived = true;
  const completion = new Completion(() => hasArrived);
  const calls: string[] = [];
  completion.onComplete(() => calls.push("先"));
  completion.begin();
  await flush();
  completion.onComplete(() => calls.push("後"));
  runUntilIdle();
  assert.deepEqual(calls, ["先", "後"]);

  // 誰も待っていない間に終わった動きは，あとから登録しても知らせない．
  const lonely = new Completion(() => hasArrived);
  hasArrived = false;
  lonely.begin();
  hasArrived = true;
  await flush();
  lonely.onComplete(() => calls.push("古い"));
  lonely.watch();
  runUntilIdle();
  assert.deepEqual(calls, ["先", "後"]);
});

test("Completion: 直後に登録した側には知らせ，描画ループがない環境では待たせない", async () => {
  const completion = new Completion(() => true);
  let count = 0;
  completion.begin();
  const stop = completion.onComplete(() => count++);
  runUntilIdle();
  assert.equal(count, 1);
  stop();

  const { requestAnimationFrame } = globalThis;
  const server = new Completion(() => false);
  try {
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    server.begin();
    assert.equal(await server.settled(), true);
  } finally {
    globalThis.requestAnimationFrame = requestAnimationFrame;
  }
});

test("Fluid は，外すと false になり，付け直すとまた待てる", async () => {
  setUp();
  const { liquid, start, turn } = createStage("fluid");
  const fluid = liquid as ReturnType<typeof createFluid>;
  const record = track(fluid);
  start();
  runFrames(MIDWAY_FRAMES);
  record.wait();
  fluid.detach();
  await flush();
  assert.deepEqual(record.results, [false]);
  fluid.attach(createContainer());
  fluid.refresh();
  runFrames();
  assert.equal(record.completions, 0);
  turn();
  runFrames();
  assert.equal(record.completions, 1, "付け直したあとの動きが知らされません");

  fluid.dispose();
  assert.equal(await fluid.settled(), false);
  fluid.attach(createContainer());
  assert.equal(await fluid.settled(), true, "破棄したあとで付け直すと，また待てる");
});

test("Ripple の fill は満ちたときに終わり，drain は消えたときに終わる", async () => {
  setUp();
  const ripple = own(createRipple(createContainer(), { trigger: "manual" }));
  const record = track(ripple);
  ripple.fill(40, 30);
  record.wait();
  await flush();
  assert.deepEqual(record.results, []);
  runFrames();
  await flush();
  assert.deepEqual(record.results, [true]);
  assert.equal(ripple.activeCount, 1, "満ちたまま残る");
  ripple.drain();
  record.wait();
  runFrames();
  await flush();
  assert.deepEqual(record.results, [true, true]);
  assert.equal(record.completions, 2);
  assert.equal(ripple.activeCount, 0);
});
