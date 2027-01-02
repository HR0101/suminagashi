import { createFlow } from "../../src/flow/index.js";
import { createRipple } from "../../src/ripple/index.js";
import { createVeil } from "../../src/veil/index.js";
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

function countOpaquePixels(minAlpha = 20): number {
  const canvas = getCanvas();
  const { data } = copyCanvas(canvas).getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let index = 3; index < data.length; index += 4) {
    if (data[index]! >= minAlpha) {
      count++;
    }
  }
  return count;
}

test("Flow: タブ切り替えで液体が追従し，select(null) で消えて破棄できる", async () => {
  const bar = createBox(
    "position:relative;display:flex;gap:12px;padding:8px;width:360px;height:60px;margin:20px",
  );
  const tabA = createBox("width:90px;height:44px;border-radius:16px", bar);
  const tabB = createBox("width:110px;height:44px;border-radius:16px", bar);
  const flow = createFlow(bar, { fill: "#14181c", viscosity: 0.65 });

  flow.select(tabA);
  await waitUntilIdle();
  expectInkMatches(tabA, 1.5);

  flow.select(tabB);
  await waitUntilIdle();
  expectInkMatches(tabB, 1.5);

  flow.select(null);
  await waitUntilIdle();
  expect(countOpaquePixels(128) === 0, "select(null) 後に液体が残っています");

  flow.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Ripple: クリック・drop・fill/drain が実ブラウザで描画され，静止後に消える", async () => {
  const button = createBox(
    "position:relative;width:220px;height:72px;margin:20px;border-radius:16px",
  );
  const ripple = createRipple(button, {
    fill: "rgba(20, 24, 28, 0.8)",
    trigger: "pointerdown",
    style: "ink",
  });
  await waitFrames(3);
  const rect = button.getBoundingClientRect();
  await window.sendMouse("move", rect.left + rect.width / 2, rect.top + rect.height / 2);
  await window.sendMouse("down");
  await window.sendMouse("up");
  await waitFrames(4);
  expect(countOpaquePixels(20) > 0, "波紋の描画が確認できません");
  await waitUntilIdle();
  expect(countOpaquePixels(20) === 0, "波紋が消えずに残っています");

  ripple.configure({ style: "fill" });
  ripple.fill(110, 36);
  await waitUntilIdle();
  expect(countOpaquePixels(128) > button.clientWidth * button.clientHeight, "fill が満ちていません");
  ripple.drain();
  await waitUntilIdle();
  expect(countOpaquePixels(20) === 0, "drain 後に液体が残っています");
  ripple.dispose();
});

test("Veil: open/close と pull/release が実ブラウザで動作し，静止後にループが止まる", async () => {
  const box = createBox(
    "position:relative;width:300px;height:180px;margin:20px;overflow:hidden;border-radius:16px",
  );
  const veil = createVeil(box, { edge: "top", fill: "#14181c" });
  await waitFrames(3);

  veil.pull(72, 0.5);
  await waitFrames(2);
  const pulled = findInk("column", box.getBoundingClientRect().left + 150);
  expect(pulled.length === 1 && pulled[0]!.end - pulled[0]!.start > 40, "pull のたわみが描かれていません");

  veil.release();
  await waitUntilIdle();
  expect(countOpaquePixels(128) === 0, "release 後に膜が残っています");

  veil.open();
  await waitUntilIdle();
  const opened = findInk("column", box.getBoundingClientRect().left + 150);
  expect(opened.length === 1 && opened[0]!.end - opened[0]!.start >= 178, "open で全面が覆われていません");

  veil.close();
  await waitUntilIdle();
  expect(countOpaquePixels(128) === 0, "close 後に膜が残っています");

  veil.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

/** 液体の左端を，止まるまで1フレームごとに記録する． */
async function recordLeftEdges(rowY: number): Promise<number[]> {
  const edges: number[] = [];
  for (let frame = 0; frame < 60; frame++) {
    await waitFrames(1);
    edges.push(findInk("row", rowY)[0]?.start ?? Number.NaN);
  }
  return edges;
}

function countBetween(edges: readonly number[], start: number, end: number): number {
  return edges.filter((edge) => edge > start + 20 && edge < end - 20).length;
}

test("Flow: 選択を変えると途中の位置を通って流れ，途中で大きさが変わっても飛ばない", async () => {
  const bar = createBox("position:relative;width:800px;height:60px");
  const first = createBox("position:absolute;left:0;top:10px;width:100px;height:40px", bar);
  const second = createBox("position:absolute;left:600px;top:10px;width:100px;height:40px", bar);
  const flow = createFlow(bar, { fill: "#14181c", response: 0.5 });
  flow.select(first);
  await waitUntilIdle();

  flow.select(second);
  const edges = await recordLeftEdges(30);
  expect(countBetween(edges, 0, 600) >= 8, `流れずに飛んでいます: ${edges.slice(0, 10).join()}`);
  await waitUntilIdle();
  expectInkMatches(second, 1.5);

  flow.select(first);
  await waitFrames(4);
  first.style.width = "160px";
  const resized = await recordLeftEdges(30);
  expect(countBetween(resized, 0, 600) >= 5, `大きさの変更で飛んでいます: ${resized.slice(0, 10).join()}`);
  await waitUntilIdle();
  expectInkMatches(first, 1.5);

  // 止まっているときに変えた余白も，すぐに液体へ反映する．
  flow.configure({ padding: 6 });
  await waitUntilIdle();
  const [padded] = findInk("row", 30);
  expect(Math.abs(padded!.end - 166) <= 1.5, `余白が反映されていません: ${padded!.end}`);

  first.remove();
  await waitUntilIdle();
  const [left] = findInk("row", 30);
  expect(Math.abs(left!.end - 166) <= 1.5, "外した要素の液体が，別の場所へ飛んでいます");
  flow.dispose();
});

test("Ripple: 満ちたあとの大きさや色の変更が反映され，枠線の内側の位置から広がる", async () => {
  const box = createBox("position:relative;width:300px;height:100px;border:20px solid #ccc");
  const ripple = createRipple(box, { style: "fill", fill: "#000", trigger: "manual" });
  await waitFrames(3);
  ripple.fill(20, 20);
  await waitUntilIdle();
  box.style.width = "600px";
  await waitUntilIdle();
  const [filled] = findInk("row", 118);
  expect(filled!.end >= 619, `広がった分が満ちていません: ${filled!.end}`);

  ripple.configure({ fill: "#f00" });
  const canvas = getCanvas();
  const [red] = copyCanvas(canvas).getImageData(100, 100, 1, 1).data;
  expect(red === 255, `変えた色が反映されていません: ${red}`);
  ripple.dispose();

  const ink = createRipple(box, {
    style: "ink",
    fill: "#000",
    maxRadius: 10,
    wobble: 0,
    response: 0.05,
    fadeResponse: 5,
  });
  await waitFrames(3);
  const { left, top } = box.getBoundingClientRect();
  box.dispatchEvent(new PointerEvent("pointerdown", { clientX: left + 70, clientY: top + 70 }));
  await waitFrames(20);
  const [drop] = findInk("row", top + 70);
  const center = (drop!.start + drop!.end) / 2;
  expect(Math.abs(center - (left + 70)) <= 1, `波紋の中心がずれています: ${center - left}`);
  ink.dispose();
});

test("Ripple: 要素自身や祖先を拡大・縮小しても，押した場所から波紋が広がる", async () => {
  const scales = [
    { own: "transform:scale(2);transform-origin:0 0", outer: "" },
    { own: "", outer: "transform:scale(0.5);transform-origin:0 0" },
    { own: "transform:scale(1.5, 0.8);transform-origin:0 0", outer: "" },
  ];
  for (const { own, outer } of scales) {
    const wrapper = createBox(outer);
    const box = createBox(
      `width:200px;height:100px;border:10px solid #ccc;overflow:auto;${own}`,
      wrapper,
    );
    createBox("height:100px", box);
    const ripple = createRipple(box, {
      style: "ink",
      fill: "#000",
      maxRadius: 10,
      wobble: 0,
      response: 0.05,
      fadeResponse: 5,
    });
    await waitFrames(3);
    const { left, top, width, height } = box.getBoundingClientRect();
    const press = { clientX: left + width * 0.3, clientY: top + height / 2 };
    box.dispatchEvent(new PointerEvent("pointerdown", press));
    await waitFrames(20);
    const [row] = findInk("row", press.clientY);
    const [column] = findInk("column", press.clientX);
    expect(row !== undefined && column !== undefined, `${own}${outer}: 押した場所に波紋がありません`);
    expectClose((row!.start + row!.end) / 2, press.clientX, 1, `${own}${outer} 横`);
    expectClose((column!.start + column!.end) / 2, press.clientY, 1, `${own}${outer} 縦`);
    ripple.dispose();
    wrapper.remove();
  }
});

test("Flow: 拡大した要素の中でも，選択した項目と同じ位置と大きさになる", async () => {
  const bar = createBox(
    "display:flex;gap:12px;padding:8px;width:360px;height:60px;margin:20px;border:6px solid #ccc;transform:scale(1.5);transform-origin:0 0",
  );
  createBox("width:90px;height:44px", bar);
  const tab = createBox("width:110px;height:44px;border-radius:16px", bar);
  const flow = createFlow(bar, { fill: "#14181c" });
  flow.select(tab);
  await waitUntilIdle();
  expectInkMatches(tab, 1.5);
  flow.dispose();
});
