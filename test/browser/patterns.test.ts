import { createFlow } from "../../src/flow/index.js";
import { createRipple } from "../../src/ripple/index.js";
import { createVeil } from "../../src/veil/index.js";
import {
  copyCanvas,
  createBox,
  expect,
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
