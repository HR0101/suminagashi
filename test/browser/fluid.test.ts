import { animate, isLoopRunning } from "../../src/core/index.js";
import { createFluid, Fluid } from "../../src/fluid/index.js";
import {
  copyCanvas,
  createBox,
  expect,
  expectClose,
  expectInkMatches,
  findInk,
  getCanvas,
  test,
  waitFrames,
  waitUntilIdle,
} from "./harness.js";

const STAGE = "width:800px;height:500px";
const CIRCLE = "position:absolute;width:60px;height:60px;border-radius:50%";

function getCenter(element: HTMLElement): { x: number; y: number } {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}

test("余白・枠線・入れ子・小数の位置があっても，要素と液体の位置が一致する", async () => {
  const stage = createBox(`${STAGE};margin:13.5px 21px;padding:17px;border:9px solid #ccc`);
  const nested = createBox("position:relative;margin:31.3px 0 0 47.7px;padding:6px", stage);
  const element = createBox("width:180px;height:90px;border-radius:24px", nested);
  const fluid = createFluid(stage);
  fluid.add(element);
  await waitUntilIdle();
  expectInkMatches(element);
  animate(element).to({ x: 210, y: 130, scale: 1.3 });
  await waitUntilIdle();
  expectInkMatches(element);
  fluid.dispose();
});

test("動いている途中も，同じフレームの要素の位置に描く", async () => {
  const stage = createBox(STAGE);
  const element = createBox(`${CIRCLE};left:40px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(element);
  await waitUntilIdle();
  animate(element).to({ x: 600 });
  for (let sample = 0; sample < 12; sample++) {
    await waitFrames(2);
    expectInkMatches(element);
  }
  await waitUntilIdle();
  fluid.dispose();
});

test("移動済みの要素を加えても，要素の大きさが変わっても，位置が合う", async () => {
  const stage = createBox(STAGE);
  const element = createBox(`${CIRCLE};left:40px;top:60px`, stage);
  const motion = animate(element);
  motion.set({ x: 150, y: 90, scale: 0.8 });
  await waitUntilIdle();
  const fluid = createFluid(stage);
  fluid.add(element);
  await waitUntilIdle();
  expectInkMatches(element);
  element.style.width = "160px";
  element.style.height = "110px";
  await waitUntilIdle();
  expectInkMatches(element);
  // 大きさを変えずに配置だけを変えた場合は，refresh で追いつく．
  element.style.left = "300px";
  fluid.refresh();
  expectInkMatches(element);
  fluid.dispose();
});

test("近い要素はつながり，bondTo で外した相手とは糸で結ばれない", async () => {
  const stage = createBox(STAGE);
  // 輪郭の間隔は，面で混ざる距離より遠く，糸でつながる距離より近い20px．
  const [first, second, third] = [100, 180, 260].map((left) =>
    createBox(`${CIRCLE};left:${left}px;top:200px`, stage),
  ) as [HTMLElement, HTMLElement, HTMLElement];
  // 相手を限る要素を，ほかの要素より先に登録しても後に登録しても，指定が守られる．
  for (const order of [[third, first, second], [first, second, third]]) {
    const fluid = new Fluid({ mergeDistance: 26 });
    for (const element of order) {
      fluid.add(element, element === third ? { bondTo: () => [first] } : {});
    }
    fluid.attach(stage);
    await waitUntilIdle();
    const ranges = findInk("row", getCenter(first).y);
    expect(ranges.length === 2, `液体の数: ${ranges.length}`);
    expectClose(ranges[0]!.end, second.getBoundingClientRect().right, 3, "1つ目と2つ目がつながる");
    fluid.dispose();
  }
});

test("引き離すと伸びてからちぎれ，ループが止まる", async () => {
  const stage = createBox(STAGE);
  const left = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const right = createBox(`${CIRCLE};left:170px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(left);
  fluid.add(right);
  await waitUntilIdle();
  const { y } = getCenter(left);
  expect(findInk("row", y).length === 1, "最初はつながっている");
  const motion = animate(right);
  motion.to({ x: 30 });
  await waitFrames(20);
  expect(findInk("row", y).length === 1, "つながる距離を超えても，しばらくは糸が残る");
  await waitUntilIdle();
  expect(findInk("row", y).length === 2, "止まっていれば，やがて切れる");
  fluid.dispose();
});

test("動きを使わずに配置だけを変えても，糸がつながる・切れるところまで進む", async () => {
  const stage = createBox(STAGE);
  const fixed = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const moved = createBox(`${CIRCLE};left:170px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(fixed);
  fluid.add(moved);
  await waitUntilIdle();
  // 輪郭の間隔は，順に40px（つながる距離と切れる距離の間），200px，10px．
  for (const [left, expected] of [[200, 2], [360, 2], [170, 1]] as const) {
    moved.style.left = `${left}px`;
    fluid.refresh();
    await waitUntilIdle();
    const count = findInk("row", getCenter(fixed).y).length;
    expect(count === expected, `left ${left}px: 液体の数 ${count}（期待した値 ${expected}）`);
  }
  fluid.dispose();
});

test("要素が1つもない間は何も描かず，あとから加えると描き始める", async () => {
  const stage = createBox(STAGE);
  const fluid = createFluid(stage);
  await waitUntilIdle();
  expect(findInk("row", 230).length === 0, "何も描かれない");
  const element = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  fluid.add(element);
  await waitUntilIdle();
  expectInkMatches(element);
  fluid.remove(element);
  await waitUntilIdle();
  expect(findInk("row", 230).length === 0, "最後の要素を外すと消える");
  fluid.dispose();
});

test("動きを減らす設定では，糸の伸び縮みを省く", async () => {
  await window.setReducedMotion(true);
  const stage = createBox(STAGE);
  const left = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const right = createBox(`${CIRCLE};left:170px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(left);
  fluid.add(right);
  await waitUntilIdle();
  animate(right).to({ x: 30 });
  await waitFrames(3);
  const count = findInk("row", getCenter(left).y).length;
  await window.setReducedMotion(false);
  expect(count === 2, `液体の数: ${count}`);
  fluid.dispose();
});

test("外した要素と透明な要素の液体は消える", async () => {
  const stage = createBox(STAGE);
  const kept = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const removed = createBox(`${CIRCLE};left:300px;top:200px`, stage);
  const hidden = createBox(`${CIRCLE};left:500px;top:200px`, stage);
  const fluid = createFluid(stage);
  for (const element of [kept, removed, hidden]) {
    fluid.add(element);
  }
  await waitUntilIdle();
  expect(findInk("row", getCenter(kept).y).length === 3, "最初は3つ");
  fluid.remove(removed);
  animate(hidden).to({ opacity: 0 });
  await waitUntilIdle();
  expectInkMatches(kept);
  fluid.dispose();
});

test("動きが先に破棄されても，液体は元の位置に戻り，次の動きにも付いていく", async () => {
  const stage = createBox(STAGE);
  const element = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(element);
  const motion = animate(element);
  motion.to({ x: 200 });
  await waitUntilIdle();
  motion.dispose();
  await waitUntilIdle();
  expectInkMatches(element);
  animate(element).to({ x: 90, y: 40 });
  await waitUntilIdle();
  expectInkMatches(element);
  fluid.dispose();
});

test("背景より手前，文字より奥に描き，破棄すると元に戻る", async () => {
  const stage = createBox(`${STAGE};background:#fff`);
  const element = createBox("width:120px;height:80px", stage);
  const originalStyle = stage.style.cssText;
  const fluid = createFluid(stage);
  fluid.add(element);
  await waitUntilIdle();
  const { x, y } = getCenter(element);
  expect(document.elementFromPoint(x, y) === element, "操作は要素に届く");
  expect(getComputedStyle(getCanvas()).zIndex === "-1", "Canvasは奥にある");
  expect(getComputedStyle(stage).isolation === "isolate", "重なりは中で完結する");
  fluid.dispose();
  expect(document.querySelector("canvas") === null, "Canvasが残っている");
  expect(stage.style.cssText === originalStyle, `スタイル: ${stage.style.cssText}`);
  fluid.attach(stage);
  fluid.add(element);
  await waitUntilIdle();
  expectInkMatches(element);
  fluid.dispose();
});

test("色とつながる距離をあとから変えられる", async () => {
  const stage = createBox(STAGE);
  const left = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const right = createBox(`${CIRCLE};left:190px;top:200px`, stage);
  const fluid = createFluid(stage, { fill: "#000000" });
  fluid.add(left);
  fluid.add(right);
  await waitUntilIdle();
  const { y } = getCenter(left);
  expect(findInk("row", y).length === 2, "最初は離れている");
  fluid.configure({ mergeDistance: 40, fill: "#ff0000" });
  await waitUntilIdle();
  expect(findInk("row", y).length === 1, "距離を広げるとつながる");
  const canvas = getCanvas();
  const ratio = canvas.width / canvas.clientWidth;
  const [red] = copyCanvas(canvas).getImageData(130 * ratio, 230 * ratio, 1, 1).data;
  expect(red === 255, `赤の値: ${red}`);
  fluid.dispose();
});

test("縦横で違う倍率にも，液体の大きさが合う", async () => {
  const stage = createBox(STAGE);
  const element = createBox("position:absolute;left:200px;top:200px;width:80px;height:80px", stage);
  const fluid = createFluid(stage);
  fluid.add(element);
  await waitUntilIdle();
  animate(element).to({ scaleX: 2, scaleY: 0.5 });
  await waitUntilIdle();
  expectInkMatches(element);
  fluid.dispose();
});

test("描き始める前の bond も効き，付け直しても残り，unbond で外れる", async () => {
  const stage = createBox(STAGE);
  const left = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const right = createBox(`${CIRCLE};left:170px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(left, { bondTo: [] });
  fluid.add(right, { bondTo: [] });
  fluid.bond(left, right);
  await waitUntilIdle();
  expect(fluid.isBonded(left, right), "add の直後に呼んだ bond が効いていません");
  fluid.detach();
  fluid.attach(stage);
  await waitUntilIdle();
  expect(fluid.isBonded(left, right), "付け直すと bond が失われます");
  fluid.unbond(left, right);
  fluid.detach();
  fluid.attach(stage);
  await waitUntilIdle();
  expect(!fluid.isBonded(left, right), "付け直すと unbond が失われます");
  fluid.dispose();
});

test("respectReducedMotion が false なら，動きを減らす設定でも糸が伸びる", async () => {
  await window.setReducedMotion(true);
  const stage = createBox(STAGE);
  const left = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const right = createBox(`${CIRCLE};left:170px;top:200px`, stage);
  const fluid = createFluid(stage, { respectReducedMotion: false });
  fluid.add(left);
  fluid.add(right);
  await waitUntilIdle();
  // つながる距離（24px）は超えるが，ちぎれる距離には届かない位置まで引き離す．
  const motion = animate(right, { respectReducedMotion: false });
  motion.to({ x: 30 });
  let isStretched = false;
  for (let frame = 0; frame < 30; frame++) {
    await waitFrames(1);
    isStretched ||= motion.get("x") > 20 && fluid.isBonded(left, right);
  }
  fluid.dispose();
  await window.setReducedMotion(false);
  expect(isStretched, "伸びる前に糸が切れています");
});

test("拡大した要素の中でも，要素と液体の位置が一致する", async () => {
  const stage = createBox(
    `${STAGE};width:400px;height:250px;border:9px solid #ccc;transform:scale(1.5);transform-origin:0 0`,
  );
  const element = createBox(`${CIRCLE};left:60px;top:80px`, stage);
  const fluid = createFluid(stage);
  fluid.add(element);
  await waitUntilIdle();
  expectInkMatches(element, 1.2);
  animate(element).to({ x: 120, y: 30 });
  await waitUntilIdle();
  fluid.refresh();
  await waitUntilIdle();
  expectInkMatches(element, 1.2);
  fluid.dispose();
});

test("大きさを0まで縮めた要素は，隣の液体の形に影響しない", async () => {
  const stage = createBox(STAGE);
  const kept = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const shrunk = createBox(`${CIRCLE};left:138px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(kept, { bondTo: [] });
  fluid.add(shrunk, { bondTo: [] });
  for (const values of [{ scale: 0 }, { scale: 1, scaleX: 0 }, { scaleX: 1, scaleY: 0 }]) {
    animate(shrunk).set(values);
    await waitUntilIdle();
    expectInkMatches(kept);
  }
  // 表示していない要素は大きさが0になり，位置も測れない．
  animate(shrunk).set({ scaleY: 1 });
  shrunk.style.display = "none";
  await waitUntilIdle();
  expectInkMatches(kept);
  fluid.dispose();
});

test("縮んで消えるまで，隣の液体の形が1フレームで飛ばない", async () => {
  const stage = createBox(STAGE);
  const kept = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const shrunk = createBox(`${CIRCLE};left:138px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(kept, { bondTo: [] });
  fluid.add(shrunk, { bondTo: [] });
  const ends: number[] = [];
  for (const scale of [0.02, 0.01, 0.005, 0]) {
    animate(shrunk).set({ scale });
    await waitUntilIdle();
    ends.push(findInk("row", getCenter(kept).y)[0]!.end);
  }
  ends.slice(1).forEach((end, index) => {
    expectClose(end, ends[index]!, 0.75, `${index + 2}番目の大きさでの右端`);
  });
  fluid.dispose();
});

test("文書から外した要素の液体は消え，ほかの液体の形も位置も変えない", async () => {
  // 測れない要素の位置を画面の左上とみなすと，kept のすぐ右に来る配置にする．
  const stage = createBox(`${STAGE};position:absolute;left:-170px;top:-30px`);
  const kept = createBox(`${CIRCLE};left:100px;top:0`, stage);
  const removed = createBox(`${CIRCLE};left:300px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(kept);
  fluid.add(removed);
  await waitUntilIdle();
  removed.remove();
  fluid.refresh();
  await waitUntilIdle();
  expectInkMatches(kept);
  const row = removed.offsetTop + stage.getBoundingClientRect().top + 230;
  expect(findInk("row", row).length === 0, "外した要素の液体が残っています");
  stage.append(removed);
  await waitUntilIdle();
  expectInkMatches(removed);
  fluid.dispose();
});

test("破棄や detach をすると，予約していた描画もすぐに止まる", async () => {
  const stage = createBox(STAGE);
  const left = createBox(`${CIRCLE};left:100px;top:200px`, stage);
  const right = createBox(`${CIRCLE};left:170px;top:200px`, stage);
  const fluid = createFluid(stage);
  fluid.add(left);
  fluid.add(right);
  await waitUntilIdle();
  for (const method of ["detach", "dispose"] as const) {
    fluid.bond(left, right);
    expect(isLoopRunning(), "描画が予約されていません");
    fluid[method]();
    expect(!isLoopRunning(), `${method} のあとも，描画の予約が残っています`);
    fluid.attach(stage);
    fluid.add(left);
    fluid.add(right);
    await waitUntilIdle();
  }
  fluid.dispose();
});

test("静止する最後の通知の中で結んだ糸も描く", async () => {
  await window.setReducedMotion(true);
  const stage = createBox(STAGE);
  const [first, second, third] = [100, 400, 250].map((left) =>
    createBox(`${CIRCLE};left:${left}px;top:200px`, stage),
  ) as [HTMLElement, HTMLElement, HTMLElement];
  const fluid = createFluid(stage, { onMerge: () => fluid.bond(second, third) });
  fluid.add(first, { bondTo: [second] });
  fluid.add(second, { bondTo: [first] });
  fluid.add(third, { bondTo: [] });
  await waitUntilIdle();
  animate(second).set({ x: -222 });
  await waitUntilIdle();
  const count = findInk("row", getCenter(first).y).length;
  await window.setReducedMotion(false);
  fluid.dispose();
  expect(count === 1, `液体の数: ${count}`);
});

test("糸の伸び縮みの終わりを待て，動きを減らす設定でも1回だけ知らせる", async () => {
  for (const isReduced of [false, true]) {
    await window.setReducedMotion(isReduced);
    try {
      const stage = createBox(`${STAGE};position:relative`);
      const first = createBox(`${CIRCLE};left:40px;top:40px`, stage);
      const second = createBox(`${CIRCLE};left:110px;top:40px`, stage);
      const fluid = createFluid(stage);
      fluid.add(first);
      fluid.add(second);
      await waitUntilIdle();
      let completions = 0;
      fluid.onComplete(() => completions++);
      expect(await fluid.settled(), "動いていないのに false です");
      const motion = animate(second);
      motion.to({ x: 300 });
      await motion.settled();
      expect(await fluid.settled(), "糸の終わりを待てません");
      await waitUntilIdle();
      expect(completions === 1, `動きを減らす設定 ${isReduced}: 知らせた回数 ${completions}`);
      fluid.dispose();
      motion.dispose();
      stage.remove();
    } finally {
      await window.setReducedMotion(false);
    }
  }
});
