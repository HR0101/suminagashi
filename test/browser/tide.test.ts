import { isLoopRunning } from "../../src/core/index.js";
import { createFluid } from "../../src/fluid/index.js";
import { createTide } from "../../src/tide/index.js";
import {
  copyCanvas,
  createBox,
  expect,
  expectClose,
  test,
  waitFrames,
  waitUntilIdle,
} from "./harness.js";

const RED = "#ff0000";
const GREEN = "#00ff00";
const BLUE = "#0000ff";
const CHANNELS = 4;

function getCanvas(container: HTMLElement): HTMLCanvasElement {
  const canvas = container.querySelector("canvas");
  if (!canvas) {
    throw new Error("Canvasが見つかりません");
  }
  return canvas;
}

/** 赤，緑，青，不透明度のそれぞれについて，全体に占める割合（%）を画素から求める． */
function measureColors(container: HTMLElement): [number, number, number, number] {
  const canvas = getCanvas(container);
  const { data } = copyCanvas(canvas).getImageData(0, 0, canvas.width, canvas.height);
  const sums: [number, number, number, number] = [0, 0, 0, 0];
  for (let index = 0; index < data.length; index++) {
    sums[index % CHANNELS]! += data[index]!;
  }
  const full = (data.length / CHANNELS) * 255;
  return sums.map((sum) => (sum / full) * 100) as typeof sums;
}

/** 画面に描き終わった直後まで待つ． */
async function waitPainted(): Promise<void> {
  await waitFrames(1);
  await new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve();
    port2.postMessage(null);
  });
}

test("左右にも上下にも，波打ちながら割合どおりの面積で塗る", async () => {
  for (const axis of ["x", "y"] as const) {
    const container = createBox("width:600px;height:260px");
    const colors = [RED, GREEN, BLUE];
    const tide = createTide(container, { colors, values: [45, 10, 45], axis, sway: 1 });
    for (const values of [[60, 10, 30], [20, 10, 70], [50, 4, 46]]) {
      tide.to(values);
      tide.push(0);
      for (let sample = 0; sample < 3; sample++) {
        await waitFrames(5);
        const measured = measureColors(container);
        tide.shares.forEach((share, index) => {
          expectClose(measured[index]!, share * 100, 0.1, `${axis} ${index + 1}番目の勢力`);
        });
        expectClose(measured[3], 100, 0.05, "境目の継ぎ目が透けない");
      }
    }
    tide.dispose();
  }
});

test("透明な色を指定した側は，後ろの要素が見える", async () => {
  const container = createBox("width:200px;height:200px");
  const tide = createTide(container, { colors: ["transparent", BLUE], values: [1, 3], axis: "y" });
  await waitUntilIdle();
  expectClose(measureColors(container)[3], 75, 0.3, "塗られている割合");
  const { data } = copyCanvas(getCanvas(container)).getImageData(10, 10, 1, 1);
  expect(data[3] === 0, `上側の不透明度: ${data[3]}`);
  tide.dispose();
});

test("大きさが変わっている間も，空白のまま表示されない", async () => {
  const container = createBox("width:300px;height:160px");
  const tide = createTide(container, { colors: [RED, BLUE], values: [1, 1], sway: 1 });
  for (let step = 0; step < 30; step++) {
    container.style.width = `${300 + step * 6}px`;
    await waitPainted();
    expectClose(measureColors(container)[3], 100, 0.05, `${step}回目の塗られた割合`);
    expectClose(getCanvas(container).clientWidth, container.clientWidth, 0, "Canvasの幅");
  }
  tide.dispose();
});

test("画面の外では揺れを止め，戻ると再び揺れる", async () => {
  const container = createBox("width:300px;height:160px");
  const tide = createTide(container, { colors: [RED, BLUE], values: [1, 1], sway: 1 });
  await waitFrames(20);
  expect(isLoopRunning(), "見えている間は揺れ続ける");
  container.style.marginTop = "5000px";
  await waitFrames(5);
  await waitUntilIdle();
  container.style.marginTop = "0";
  await waitFrames(20);
  expect(isLoopRunning(), "戻ると揺れる");
  container.style.display = "none";
  await waitFrames(5);
  await waitUntilIdle();
  tide.dispose();
});

test("操作は要素に届き，融合と重ねて使っても片方の破棄でもう片方が崩れない", async () => {
  const container = createBox("width:400px;height:200px;border-radius:16px");
  const button = createBox("width:60px;height:60px;border-radius:50%", container);
  const originalStyle = container.style.cssText;
  const tide = createTide(container, { colors: [RED, BLUE], values: [1, 1] });
  const fluid = createFluid(container);
  fluid.add(button);
  await waitUntilIdle();
  expect(container.querySelectorAll("canvas").length === 2, "Canvasは2枚");
  expect(document.elementFromPoint(30, 30) === button, "操作は要素に届く");
  tide.dispose();
  expect(container.style.isolation === "isolate", "融合が残っている間はスタイルを保つ");
  expect(getComputedStyle(container).position === "relative", "位置の基準も保つ");
  fluid.dispose();
  expect(container.style.cssText === originalStyle, `スタイル: ${container.style.cssText}`);
  expect(container.querySelector("canvas") === null, "Canvasが残っている");
});
