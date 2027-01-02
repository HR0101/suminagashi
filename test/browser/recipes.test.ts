import type { Bead } from "../../src/bead/index.js";
import { isLoopRunning } from "../../src/core/index.js";
import type { Flow } from "../../src/flow/index.js";
import type { Lens } from "../../src/lens/index.js";
import {
  attachLiquid,
  attachLiquidAll,
  listLiquidDesigns,
  type AttachLiquidOptions,
  type LiquidPatternName,
  type LiquidRecipe,
} from "../../src/recipes/index.js";
import type { Ripple } from "../../src/ripple/index.js";
import type { Seam } from "../../src/seam/index.js";
import type { Swell } from "../../src/swell/index.js";
import {
  copyCanvas,
  createBox,
  expect,
  expectClose,
  expectInkMatches,
  getCanvas,
  test,
  waitFrames,
  waitUntilIdle,
} from "./harness.js";

const BOX = "width:360px;height:120px;margin:40px;position:relative;overflow:auto";
const ITEMS = [0, 1, 2, 3]
  .map((index) => `<button style="position:absolute;left:${20 + index * 85}px;top:40px;width:60px;height:40px">${index}</button>`)
  .join("");
const ITEM_PATTERNS: readonly LiquidPatternName[] = ["fluid", "flow", "bridge", "lens"];
const DATA_PATTERNS: readonly LiquidPatternName[] = ["tide", "weir"];
const FILL = "#000000";
const VISIBLE_ALPHA = 8;

/** パターン，スタイル，連動する操作の組み合わせごとに，代表の名前を1つずつ選ぶ． */
function listRepresentatives(): readonly LiquidRecipe[] {
  const found = new Map<string, LiquidRecipe>();
  for (const recipe of listLiquidDesigns()) {
    found.set(`${recipe.pattern}/${recipe.style}/${recipe.interaction}`, recipe);
  }
  return [...found.values()];
}

function createStage(): HTMLElement {
  const stage = createBox(BOX);
  stage.innerHTML = ITEMS;
  return stage;
}

/** 各パターンに必要なデータを添えて付ける． */
function getData(pattern: LiquidPatternName): AttachLiquidOptions {
  return {
    fill: FILL,
    ...(ITEM_PATTERNS.includes(pattern) && { items: "button", value: 1 }),
    ...(pattern === "tide" && { value: 0.3 }),
    ...(pattern === "weir" && { values: [1, 2, 3] }),
  };
}

function readPicture(): Uint8ClampedArray {
  const canvas = getCanvas();
  return copyCanvas(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
}

function measureInk(): number {
  return readPicture().filter((value, index) => index % 4 === 3 && value > VISIBLE_ALPHA).length;
}

/** 2枚の絵で，色や濃さがはっきり違う画素の数． */
function countDifferences(first: Uint8ClampedArray, second: Uint8ClampedArray): number {
  let count = 0;
  for (let index = 0; index < first.length; index += 4) {
    const isSame = [0, 1, 2, 3].every(
      (channel) => Math.abs(first[index + channel]! - second[index + channel]!) <= VISIBLE_ALPHA,
    );
    count += isSame ? 0 : 1;
  }
  return count;
}

async function collectWarnings(body: () => unknown): Promise<string[]> {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (message: string) => warnings.push(message);
  try {
    await body();
  } finally {
    console.warn = original;
  }
  return warnings;
}

function getCenter(element: Element): { x: number; y: number } {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}

async function click(element: Element): Promise<void> {
  const { x, y } = getCenter(element);
  await window.sendMouse("move", x, y);
  await window.sendMouse("down");
  await window.sendMouse("up");
}

test("割合とグラフの型は，データを渡すまで何も描かず，渡すと描き始める", async () => {
  for (const { design, pattern } of listRepresentatives()) {
    if (!DATA_PATTERNS.includes(pattern)) {
      continue;
    }
    const stage = createStage();
    const liquid = attachLiquid(stage, design, { fill: FILL });
    await waitUntilIdle();
    liquid.trigger();
    await waitFrames(3);
    expect(measureInk() === 0, `${design}: 架空の値が描かれています`);
    liquid.update({ value: 30, max: 100 });
    await waitUntilIdle();
    expect(measureInk() > 0, `${design}: 渡した値が描かれていません`);
    liquid.dispose();
    stage.remove();
  }
});

test("項目を選ぶ型は，項目がないと警告して何も描かず，あとから渡すと描き始める", async () => {
  for (const { design, pattern } of listRepresentatives()) {
    if (!ITEM_PATTERNS.includes(pattern)) {
      continue;
    }
    const stage = createStage();
    const warnings = await collectWarnings(async () => {
      const liquid = attachLiquid(stage, design, { fill: FILL });
      await waitUntilIdle();
      expect(measureInk() === 0, `${design}: 項目がないのに描かれています`);
      liquid.update({ items: stage.querySelectorAll("button"), value: 1 });
      await waitUntilIdle();
      expect(measureInk() > 0, `${design}: 項目を渡しても描かれていません`);
      liquid.dispose();
    });
    expect(warnings.length === 1 && warnings[0]!.includes("items"), `警告: ${warnings.join()}`);
    stage.remove();
  }
});

test("名前だけで動く型は，付けた要素を実際に操作すると絵が変わる", async () => {
  // 項目をクリックして選ぶ flow と lens 以外で，連動する操作を持つ型を調べる．
  for (const { design, pattern, interaction } of listRepresentatives()) {
    if (ITEM_PATTERNS.includes(pattern) || interaction === "manual" || interaction === "ambient") {
      continue;
    }
    const stage = createBox(BOX);
    stage.innerHTML = `<p style="margin:50px 20px;height:400px">文章と<input aria-label="入力欄"></p>`;
    const liquid = attachLiquid(stage, design, { fill: FILL });
    await window.sendMouse("move", 0, 0);
    await waitUntilIdle();
    const before = readPicture();
    const { x, y } = getCenter(stage);
    let difference = 0;
    const watch = async (): Promise<void> => {
      for (let frame = 0; frame < 12; frame++) {
        await waitFrames(1);
        difference = Math.max(difference, countDifferences(before, readPicture()));
      }
    };
    await window.sendMouse("move", x, y);
    await window.sendMouse("down");
    await window.sendMouse("move", x + 20, y);
    await watch();
    await window.sendMouse("up");
    if (interaction === "focus") {
      stage.querySelector("input")!.focus();
    }
    if (interaction === "scroll") {
      stage.scrollTop = 150;
    }
    await watch();
    expect(difference > 20, `${design}（${pattern}）: 変わった画素が${difference}個だけです`);
    liquid.dispose();
    stage.remove();
  }
});

test("trigger で動かしたあと，clear で元の絵に戻る", async () => {
  for (const { design, pattern, interaction } of listRepresentatives()) {
    // 動き続ける型は，同じ絵になる瞬間がない．
    if (interaction === "ambient") {
      continue;
    }
    const stage = createStage();
    const liquid = attachLiquid(stage, design, { ...getData(pattern), autoBind: false });
    await waitUntilIdle();
    const before = readPicture();
    liquid.trigger(ITEM_PATTERNS.includes(pattern) ? 3 : 0.9);
    let moved = 0;
    for (let frame = 0; frame < 20; frame++) {
      await waitFrames(1);
      moved = Math.max(moved, countDifferences(before, readPicture()));
    }
    // 図形を項目に合わせるだけの fluid には，値がない．
    expect(pattern === "fluid" || moved > 20, `${design}: 動いていません`);
    liquid.trigger();
    await waitFrames(4);
    liquid.clear();
    await waitUntilIdle();
    const left = countDifferences(before, readPicture());
    expect(left < 20, `${design}（${pattern}）: clear のあとも${left}画素が違います`);
    liquid.dispose();
    stage.remove();
  }
});

test("動きを減らす設定では，常に動く型も含めて，操作のあとに止まる", async () => {
  await window.setReducedMotion(true);
  try {
    for (const { design, pattern } of listRepresentatives()) {
      const stage = createStage();
      const liquid = attachLiquid(stage, design, getData(pattern));
      liquid.trigger();
      await waitUntilIdle();
      liquid.trigger(0.8);
      await waitUntilIdle();
      liquid.clear();
      await waitUntilIdle();
      liquid.dispose();
      stage.remove();
    }
  } finally {
    await window.setReducedMotion(false);
  }
});

test("autoBind を false にすると，操作しても動かない", async () => {
  for (const { design, pattern, interaction } of listRepresentatives()) {
    if (interaction === "ambient") {
      continue;
    }
    const stage = createStage();
    const liquid = attachLiquid(stage, design, { ...getData(pattern), autoBind: false });
    await window.sendMouse("move", 0, 0);
    await waitUntilIdle();
    await click(stage.querySelectorAll("button")[3]!);
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 240, bubbles: true }));
    await waitFrames(2);
    expect(!isLoopRunning(), `${design}（${pattern}）が操作に反応しています`);
    liquid.dispose();
    stage.remove();
  }
});

test("ボタンの波紋は，クリックでもキーボードでも，1回の操作で1つだけ広がる", async () => {
  const button = Object.assign(document.createElement("button"), { textContent: "送信" });
  const label = Object.assign(document.createElement("label"), {
    innerHTML: '<input type="checkbox"> 同意する',
  });
  const box = createBox(BOX);
  box.append(button, label);
  const countDrops = async (
    element: HTMLElement,
    options: AttachLiquidOptions,
    operate: () => Promise<void>,
  ): Promise<number> => {
    const liquid = attachLiquid(element, "button", { fill: FILL, ...options });
    await operate();
    const count = (liquid.instance as Ripple).activeCount;
    liquid.dispose();
    await operate();
    expect((liquid.instance as Ripple).activeCount === 0, "破棄したあとも反応しています");
    return count;
  };
  const press = (key: string) => async (): Promise<void> => {
    button.focus();
    await window.sendKey(key);
  };
  const expectCount = async (expected: number, options: AttachLiquidOptions): Promise<void> => {
    const counts = [
      await countDrops(button, options, () => click(button)),
      await countDrops(button, options, press("Enter")),
      await countDrops(button, options, press("Space")),
      await countDrops(label, options, () => click(label)),
    ];
    expect(counts.every((count) => count === expected), `${JSON.stringify(options)}: ${counts}`);
  };
  await expectCount(1, {});
  await expectCount(1, { style: "fill" });
  await expectCount(0, { autoBind: false });

  // 塗りの型も，キーボードで押したあとに塗られたままにならない．
  const filled = attachLiquid(button, "button", { fill: FILL, style: "fill" });
  await press("Enter")();
  await waitUntilIdle();
  expect((filled.instance as Ripple).activeCount === 0, "塗りが残っています");
  filled.dispose();
});

test("タブは，選ばれている項目から始まり，クリックした項目へ移る", async () => {
  const stage = createStage();
  const buttons = [...stage.querySelectorAll("button")];
  buttons[1]!.setAttribute("aria-selected", "true");
  const liquid = attachLiquid(stage, "tabs", { items: "button", fill: FILL });
  const flow = liquid.instance as Flow;
  await waitUntilIdle();
  expect(flow.activeElement === buttons[1], "選ばれている項目から始まっていません");
  expectInkMatches(buttons[1]!, 6);
  await click(buttons[3]!);
  await waitUntilIdle();
  expect(flow.activeElement === buttons[3], "クリックした項目へ移っていません");
  // 項目を作り直しても，残っている項目の選択は保つ．
  liquid.update({ items: buttons.slice(2) });
  buttons[1]!.removeAttribute("aria-selected");
  expect(flow.activeElement === buttons[3], "選択が変わっています");
  liquid.update({ value: 0 });
  await waitUntilIdle();
  expect(flow.activeElement === buttons[2], "番号で選べていません");
  liquid.dispose();
});

test("スイッチは，中のチェックボックスの状態から始まり，ラベルを押しても1回だけ切り替わる", async () => {
  const stage = createBox(BOX);
  stage.innerHTML = '<label style="display:block;padding:20px"><input type="checkbox" checked>通知</label>';
  const input = stage.querySelector("input")!;
  const bead = attachLiquid(stage, "toggle", { fill: FILL }).instance as Bead;
  expect(bead.value === 1, `最初の値: ${bead.value}`);
  for (const expected of [false, true]) {
    await click(stage.querySelector("label")!);
    await waitUntilIdle();
    expect(input.checked === expected, "チェックボックスが切り替わっていません");
    expectClose(bead.value, expected ? 1 : 0, 0.01, "液体の値");
  }
  bead.dispose();
});

test("つまみは，中の入力欄の値を，最小値と最大値に対する割合で表す", async () => {
  const stage = createBox(BOX);
  stage.innerHTML = '<input type="range" min="20" max="60" value="30">';
  const input = stage.querySelector("input")!;
  const bead = attachLiquid(stage, "range-slider", { fill: FILL }).instance as Bead;
  expectClose(bead.value, 0.25, 0.001, "最初の値");
  input.value = "50";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await waitUntilIdle();
  expectClose(bead.value, 0.75, 0.01, "動かしたあと");
  bead.dispose();
});

test("スクロールの型は，要素自身・囲む要素・ページのうち，実際にスクロールするものに付いていく", async () => {
  const readProgress = async (host: HTMLElement, scroll: () => void): Promise<number> => {
    const liquid = attachLiquid(host, "scroll-area", { fill: FILL });
    scroll();
    await waitFrames(2);
    await waitUntilIdle();
    const { progress } = liquid.instance as Swell;
    // 液面は，中身と一緒に流れず，見えている範囲に残る．
    const canvas = getCanvas().getBoundingClientRect();
    const box = host.getBoundingClientRect();
    expectClose(canvas.top, box.top + host.clientTop, 0.6, "Canvasの上端");
    expect(measureInk() > 0, "液面が描かれていません");
    liquid.dispose();
    return progress;
  };
  const scroller = createBox(`${BOX};border:5px solid`);
  scroller.innerHTML = '<div style="height:480px"><div style="position:sticky;top:0;height:40px">見出し</div></div>';
  const half = (scroller.scrollHeight - scroller.clientHeight) / 2;
  expectClose(await readProgress(scroller, () => (scroller.scrollTop = half)), 0.5, 0.01, "自身");

  scroller.scrollTop = 0;
  const header = scroller.querySelector<HTMLElement>(":scope > div > div")!;
  expectClose(await readProgress(header, () => (scroller.scrollTop = half)), 0.5, 0.01, "囲む要素");
  scroller.remove();

  // 横にだけスクロールする要素は，縦の進み具合を表せないため，ページに合わせる．
  const wide = createBox("width:360px;height:120px;overflow-x:auto;position:sticky;top:0");
  wide.innerHTML = '<div style="width:900px;height:20px"></div>';
  document.body.style.height = "3000px";
  try {
    const { scrollHeight, clientHeight } = document.documentElement;
    const middle = (scrollHeight - clientHeight) / 2;
    expectClose(await readProgress(wide, () => window.scrollTo(0, middle)), 0.5, 0.01, "ページ");
  } finally {
    window.scrollTo(0, 0);
    document.body.style.height = "";
  }
});

test("スクロールの型は，あとから値を渡すとスクロールから離れ，値をなくすと付いていく", async () => {
  document.body.style.height = "3000px";
  const host = createBox(`${BOX};overflow:visible;position:sticky;top:0`);
  const scroller = createBox(BOX);
  scroller.innerHTML = '<div style="height:600px"></div>';
  const scrollTo = async (target: HTMLElement | Window, ratio: number): Promise<void> => {
    const page = document.documentElement;
    const { scrollHeight, clientHeight } = target instanceof Window ? page : target;
    target.scrollTo(0, (scrollHeight - clientHeight) * ratio);
    await waitFrames(2);
    await waitUntilIdle();
  };
  try {
    for (const [element, target] of [[host, window], [scroller, scroller]] as const) {
      const liquid = attachLiquid(element, "scroll-area", { fill: FILL });
      const swell = liquid.instance as Swell;
      await scrollTo(target, 0.5);
      expectClose(swell.progress, 0.5, 0.01, "スクロールした位置");
      liquid.update({ value: 0.6 });
      await scrollTo(target, 0.2);
      expectClose(swell.progress, 0.6, 0.001, "値を渡したあと");
      const canvas = getCanvas().getBoundingClientRect();
      expectClose(canvas.top, element.getBoundingClientRect().top, 0.6, "Canvasの上端");
      // 1回だけ動かす操作は，最後に渡した値に戻せる．
      liquid.trigger(0.9);
      await waitUntilIdle();
      liquid.clear();
      await waitUntilIdle();
      expectClose(swell.progress, 0.6, 0.001, "元に戻したあと");
      liquid.update({ value: undefined });
      await waitUntilIdle();
      expectClose(swell.progress, 0.2, 0.01, "値をなくしたあと");
      await scrollTo(target, 0.8);
      expectClose(swell.progress, 0.8, 0.01, "再びスクロールした位置");
      liquid.trigger(0.1);
      await waitUntilIdle();
      liquid.clear();
      await waitUntilIdle();
      expectClose(swell.progress, 0.8, 0.01, "今のスクロール位置へ戻したあと");
      liquid.dispose();
    }
  } finally {
    window.scrollTo(0, 0);
    document.body.style.height = "";
  }
});

test("スクロールする要素に最初から値を渡しても，液面が見えている範囲に残る", async () => {
  const scroller = createBox(BOX);
  scroller.innerHTML = '<div style="height:600px"></div>';
  const liquid = attachLiquid(scroller, "scroll-area", { fill: FILL, value: 0.4 });
  scroller.scrollTop = 200;
  await waitFrames(3);
  const canvas = getCanvas().getBoundingClientRect();
  expectClose(canvas.top, scroller.getBoundingClientRect().top, 0.6, "Canvasの上端");
  expectClose((liquid.instance as Swell).progress, 0.4, 0.001, "割合");
  liquid.dispose();
});

test("境目は，近くをつかんだときだけ引くとたわみ，要素の外で離しても戻る", async () => {
  const stage = createBox(BOX);
  const seam = attachLiquid(stage, "split-pane", { value: 0.5, fill: FILL }).instance as Seam;
  const { left, top } = stage.getBoundingClientRect();
  const drag = async (from: number, to: number): Promise<number> => {
    await window.sendMouse("move", left + from, top + 60);
    await window.sendMouse("down");
    await window.sendMouse("move", left + to, top + 60);
    await waitUntilIdle();
    return seam.getSnapshot().deflection;
  };
  expectClose(await drag(60, 90), 0, 0.01, "離れた場所をつかんだとき");
  await window.sendMouse("up");
  expectClose(await drag(182, 200), 20, 0.2, "境目を引いたとき");
  await window.sendMouse("move", left + 200, top - 30);
  await window.sendMouse("up");
  await waitUntilIdle();
  expectClose(seam.getSnapshot().deflection, 0, 0.01, "離したあと");
  expectClose(seam.getSnapshot().ratio, 0.5, 0.001, "位置は変わらない");
  seam.dispose();
});

test("ドックは，ポインタの下にある点を拡大し，外れると戻る", async () => {
  const stage = createStage();
  const lens = attachLiquid(stage, "dock-magnifier", { items: "button", fill: FILL }).instance as Lens;
  const { left, top } = stage.getBoundingClientRect();
  expect(lens.getSnapshot().count === 4, `点の数: ${lens.getSnapshot().count}`);
  // 点は，幅360pxを5等分した位置に並ぶ．
  await window.sendMouse("move", left + 72 * 3, top + 20);
  await waitUntilIdle();
  expectClose(lens.getSnapshot().focus ?? -1, 2, 0.05, "注目している点");
  await window.sendMouse("move", 0, 0);
  await waitUntilIdle();
  expect(lens.getSnapshot().focus === null, "外れても拡大したままです");
  lens.dispose();
});

test("attachLiquidAll：属性だけで，項目や値が必要な型も描ける", async () => {
  const root = createBox("");
  root.innerHTML = `
    <div style="${BOX}" data-suminagashi="tabs" data-suminagashi-items="button" data-suminagashi-value="2">${ITEMS}</div>
    <div style="${BOX}" data-suminagashi="progress" data-suminagashi-value="25" data-suminagashi-max="100"></div>
    <div style="${BOX}" data-suminagashi="sparkline-chart" data-suminagashi-values="3, 5, 4"></div>`;
  const { attachments, dispose } = attachLiquidAll(root);
  await waitUntilIdle();
  expect(attachments.length === 3, `付いた数: ${attachments.length}`);
  for (const canvas of root.querySelectorAll("canvas")) {
    const { data } = copyCanvas(canvas).getImageData(0, 0, canvas.width, canvas.height);
    expect(data.some((value) => value > 0), `${canvas.parentElement!.dataset["suminagashi"]} が空です`);
  }
  dispose();
  expect(root.querySelectorAll("canvas").length === 0, "Canvasが残っています");
});

test("21種を同時に動かしても，それぞれの終わりを待て，表示を消しても待ち続けない", async () => {
  const found = new Map(listLiquidDesigns().map((recipe) => [recipe.pattern, recipe.design]));
  expect(found.size === 21, `パターンの数: ${found.size}`);
  const stages = [...found].map(([pattern, design]) => {
    const stage = createStage();
    // 値が0の波形は，揺らしても動かない．
    const data = { value: pattern === "crest" ? 0.5 : undefined, ...getData(pattern) };
    const attachment = attachLiquid(stage, design, { ...data, autoBind: false });
    const state = { pattern, stage, attachment, completions: 0 };
    attachment.onComplete(() => state.completions++);
    return state;
  });
  /** 終わらないものの名前を集める． */
  const findStuck = async (): Promise<string[]> => {
    const waiting = new Set(stages.map(({ pattern }) => pattern));
    const settled = stages.map(async ({ pattern, attachment }) => {
      if (await attachment.settled()) {
        waiting.delete(pattern);
      }
    });
    await Promise.race([Promise.all(settled), new Promise((resolve) => setTimeout(resolve, 6000))]);
    return [...waiting];
  };
  await waitFrames(30);
  stages.forEach((state) => {
    state.completions = 0;
    state.attachment.trigger();
  });
  const stuck = await findStuck();
  expect(stuck.length === 0, `終わりません: ${stuck}`);
  await waitFrames(2);
  // この2つの trigger は，位置を測り直すだけで何も動かさない．
  const wrong = stages.filter(
    ({ pattern, completions }) => completions !== (["fluid", "flow"].includes(pattern) ? 0 : 1),
  );
  expect(
    wrong.length === 0,
    `知らせた回数: ${wrong.map(({ pattern, completions }) => `${pattern} ${completions}`)}`,
  );

  stages.forEach(({ attachment }) => attachment.trigger());
  await waitFrames(3);
  stages.forEach(({ stage }) => (stage.style.display = "none"));
  const hidden = await findStuck();
  expect(hidden.length === 0, `表示を消すと終わりません: ${hidden}`);
  const results = stages.map(({ attachment }) => {
    attachment.dispose();
    return attachment.settled();
  });
  expect((await Promise.all(results)).every((isSettled) => !isSettled), "破棄しても true です");
});
