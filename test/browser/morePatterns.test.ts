import { createBead } from "../../src/bead/index.js";
import { createBridge } from "../../src/bridge/index.js";
import { createBrim } from "../../src/brim/index.js";
import { isLoopRunning } from "../../src/core/index.js";
import { createPlume } from "../../src/plume/index.js";
import { createSplash } from "../../src/splash/index.js";
import { createSwell } from "../../src/swell/index.js";
import { createSwirl } from "../../src/swirl/index.js";
import { createWake } from "../../src/wake/index.js";
import {
  copyCanvas,
  createBox,
  expect,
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

test("Swirl: 不確定回転・確定進捗・pulse・stop が動作し，静止・破棄後にループが残らない", async () => {
  const box = createBox(
    "position:relative;width:140px;height:140px;margin:20px;border-radius:16px",
  );
  const swirl = createSwirl(box, { style: "ring", fill: "#14181c", active: true, progress: null });
  await waitFrames(4);
  expect(isLoopRunning(), "不確定回転中に描画ループが動いていません");
  expect(countOpaquePixels(40) > 0, "Swirl ring が描かれていません");

  swirl.setProgress(0.75);
  await waitUntilIdle();
  expect(countOpaquePixels(40) > 0, "確定進捗リングが描かれていません");

  swirl.pulse(1.2);
  await waitFrames(3);
  await waitUntilIdle();

  swirl.stop();
  await waitUntilIdle();
  expect(countOpaquePixels(20) === 0, "stop() 後に描画が残っています");

  swirl.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Bead: toggle の 0↔1 遷移と nudge が動作し，静止後にループが停止する", async () => {
  const track = createBox(
    "position:relative;width:200px;height:44px;margin:20px;border-radius:999px",
  );
  const bead = createBead(track, {
    style: "toggle",
    fill: "#14181c",
    trackFill: "rgba(20, 24, 28, 0.12)",
    value: 0,
  });
  await waitFrames(3);
  expect(!isLoopRunning(), "初期静止状態でループが動いています");
  const rect = track.getBoundingClientRect();
  const initial = findInk("row", rect.top + rect.height / 2);
  expect(
    initial.length === 1 && initial[0]!.end < rect.left + rect.width * 0.5,
    "初期位置の左側に水玉が描かれていません",
  );

  bead.to(1);
  await waitFrames(3);
  expect(isLoopRunning(), "移動中にループが動いていません");
  await waitUntilIdle();
  const moved = findInk("row", rect.top + rect.height / 2);
  expect(
    moved.length === 1 && moved[0]!.start > rect.left + rect.width * 0.5,
    "to(1) 後に右端へ移動していません",
  );

  bead.nudge(1);
  await waitFrames(3);
  await waitUntilIdle();

  bead.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Wake: 実ポインタ追従で航跡を描き，静止と離脱後に消滅してループが止まる", async () => {
  const box = createBox(
    "position:relative;width:300px;height:160px;margin:20px;border-radius:16px",
  );
  const wake = createWake(box, {
    style: "trail",
    trigger: "pointer",
    fill: "rgba(20, 24, 28, 0.85)",
    radius: 18,
  });
  await waitFrames(3);
  expect(countOpaquePixels(20) === 0, "初期状態で航跡が描かれています");

  const rect = box.getBoundingClientRect();
  await window.sendMouse("move", rect.left + 60, rect.top + 80);
  await window.sendMouse("move", rect.left + 220, rect.top + 80);
  await waitFrames(4);
  expect(wake.isActive, "ポインタ移動後に isActive が true になりません");
  expect(countOpaquePixels(20) > 0, "Wake の航跡が描かれていません");

  await waitUntilIdle();
  expect(countOpaquePixels(40) > 0, "静止時の墨溜まりが残っていません");

  // ボックス外（margin 領域）へ動かして pointerleave を発火させる．
  await window.sendMouse("move", 2, 2);
  await waitUntilIdle();
  expect(!wake.isActive, "離脱後に isActive が false になりません");
  expect(countOpaquePixels(20) === 0, "離脱後に航跡が残っています");

  wake.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Brim: focus/hover/pulse/blur が実ブラウザで動作し，静止後にループが止まる", async () => {
  const button = document.createElement("button");
  button.type = "button";
  button.style.cssText =
    "position:relative;width:220px;height:64px;margin:20px;border-radius:16px;border:0;background:transparent";
  document.body.append(button);

  const brim = createBrim(button, {
    fill: "#14181c",
    lineWidth: 4,
    trigger: "both",
    swell: 5,
  });
  await waitFrames(3);

  button.focus();
  await waitFrames(3);
  expect(brim.isFocused, "focusin で isFocused が true になりません");
  await waitUntilIdle();
  expect(countOpaquePixels(80) > 0, "フォーカスボーダーが描かれていません");

  brim.pulse(1.2);
  await waitFrames(3);
  await waitUntilIdle();

  const rect = button.getBoundingClientRect();
  await window.sendMouse("move", rect.left + rect.width / 2, rect.top + 4);
  await waitUntilIdle();

  button.blur();
  await window.sendMouse("move", 2, 2);
  await waitUntilIdle();
  expect(!brim.isFocused, "blur 後に isFocused が false になりません");
  expect(countOpaquePixels(20) === 0, "blur/leave 後にボーダーが残っています");

  brim.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Plume: callout と bud の展開・pulse・close が動作し，静止後にループが止まる", async () => {
  const stage = createBox(
    "position:relative;width:340px;height:220px;margin:20px;border-radius:16px",
  );
  const panel = createBox(
    "position:absolute;left:60px;top:24px;width:220px;height:108px;border-radius:18px",
    stage,
  );
  const anchor = createBox(
    "position:absolute;left:150px;top:170px;width:40px;height:36px",
    stage,
  );
  const plume = createPlume(stage, {
    panel,
    anchor,
    style: "callout",
    fill: "#14181c",
  });
  await waitFrames(3);
  expect(countOpaquePixels(20) === 0, "初期閉状態で液体が描かれています");

  plume.open();
  await waitUntilIdle();
  expect(plume.isOpen && plume.progress > 0.99, "open 後に展開が完了していません");

  const panelRect = panel.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const bodyInk = findInk("row", panelRect.top + panelRect.height / 2);
  expect(bodyInk.length === 1, `パネル内部の液体数が不正です: ${bodyInk.length}`);
  const neckInk = findInk("row", (panelRect.bottom + anchorRect.top) / 2);
  expect(neckInk.length === 1, "callout の吹き出し首が描かれていません");

  plume.configure({ style: "bud" });
  plume.pulse(1);
  await waitFrames(3);
  await waitUntilIdle();

  plume.close();
  await waitUntilIdle();
  expect(!plume.isOpen && plume.progress < 0.01, "close 後に閉じていません");
  expect(countOpaquePixels(20) === 0, "close 後に液体が残っています");

  plume.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Bridge: ステッパーカスケード・connect/disconnect・pulse が動作し，静止後に停止する", async () => {
  const stage = createBox(
    "position:relative;display:flex;align-items:center;justify-content:space-between;padding:24px;width:360px;height:120px;margin:20px",
  );
  const step1 = createBox("width:36px;height:36px;border-radius:50%", stage);
  const step2 = createBox("width:36px;height:36px;border-radius:50%", stage);
  const step3 = createBox("width:36px;height:36px;border-radius:50%", stage);

  const bridge = createBridge(stage, {
    steps: [step1, step2, step3],
    step: 0,
    fill: "#14181c",
    trackFill: "rgba(20, 24, 28, 0.14)",
    lineWidth: 6,
  });
  await waitUntilIdle();
  expect(countOpaquePixels(15) > 0, "trackFill の軌道が描かれていません");

  bridge.toStep(2);
  await waitFrames(3);
  expect(isLoopRunning(), "ステップ遷移中にループが動いていません");
  await waitUntilIdle();

  const rect1 = step1.getBoundingClientRect();
  const rect2 = step2.getBoundingClientRect();
  const rect3 = step3.getBoundingClientRect();
  const span1 = findInk("column", (rect1.right + rect2.left) / 2);
  const span2 = findInk("column", (rect2.right + rect3.left) / 2);
  expect(span1.length === 1 && span2.length === 1, "ステップ間の液橋が描かれていません");

  bridge.pulse();
  await waitFrames(3);
  await waitUntilIdle();

  const edgeId = bridge.connect(step1, step3, { curvature: 0.6, sag: 0.4 });
  await waitUntilIdle();
  expect(bridge.edgeCount === 3, `connect 後の edgeCount が不正です: ${bridge.edgeCount}`);

  bridge.disconnect(edgeId);
  await waitUntilIdle();
  expect(bridge.edgeCount === 2, `disconnect 後の edgeCount が不正です: ${bridge.edgeCount}`);

  bridge.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Swell: meniscus 進捗と overscroll pull/release が動作し，静止後にループが止まる", async () => {
  const box = createBox(
    "position:relative;width:300px;height:160px;margin:20px;overflow:hidden;border-radius:16px",
  );
  const swell = createSwell(box, {
    style: "meniscus",
    edge: "bottom",
    fill: "#14181c",
    source: null,
    progress: 0,
  });
  await waitFrames(3);
  expect(countOpaquePixels(128) === 0, "progress: 0 で液体が描かれています");

  swell.to(0.5);
  await waitFrames(3);
  await waitUntilIdle();
  expect(Math.abs(swell.progress - 0.5) < 0.01, "to(0.5) に到達していません");

  const rect = box.getBoundingClientRect();
  const midColumn = findInk("column", rect.left + rect.width / 2);
  expect(
    midColumn.length === 1 && midColumn[0]!.end - midColumn[0]!.start > 60,
    "meniscus 液面が描かれていません",
  );

  swell.scroll(120, 0.8);
  await waitFrames(3);
  await waitUntilIdle();
  expect(Math.abs(swell.progress - 0.8) < 0.01, "scroll(120, 0.8) に到達していません");

  swell.push(1, 0.5);
  await waitFrames(3);
  await waitUntilIdle();
  swell.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");

  const overBox = createBox(
    "position:relative;width:280px;height:140px;margin:20px;overflow:hidden;border-radius:16px",
  );
  const overscroll = createSwell(overBox, {
    style: "overscroll",
    edge: "both",
    fill: "#14181c",
    source: null,
  });
  overscroll.pull(56, 0.5);
  await waitFrames(2);
  expect(countOpaquePixels(128) > 0, "overscroll pull が描かれていません");

  overscroll.release();
  await waitUntilIdle();
  expect(countOpaquePixels(128) === 0, "overscroll release 後に液体が残っています");
  overscroll.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Splash: クリック飛沫と attract/absorb が実ブラウザで動作し，静止後にループが止まる", async () => {
  const box = createBox(
    "position:relative;width:240px;height:120px;margin:20px;border-radius:16px",
  );
  const splash = createSplash(box, {
    style: "burst",
    trigger: "click",
    fill: "rgba(20, 24, 28, 0.9)",
    bleed: 20,
  });
  await waitFrames(3);

  const rect = box.getBoundingClientRect();
  await window.sendMouse("move", rect.left + rect.width / 2, rect.top + rect.height / 2);
  await window.sendMouse("down");
  await window.sendMouse("up");
  await waitFrames(3);
  expect(splash.activeCount > 0 || countOpaquePixels(20) > 0, "クリックで飛沫が描かれていません");
  await waitUntilIdle();
  expect(
    splash.activeCount === 0 && countOpaquePixels(20) === 0,
    "飛沫の消滅後に描画が残っています",
  );

  splash.configure({ style: "bloom" });
  splash.attract(180, 70);
  await waitFrames(4);
  expect(splash.isAttracting && countOpaquePixels(20) > 0, "attract が描画されていません");

  splash.absorb(180, 70);
  await waitFrames(3);
  expect(!splash.isAttracting, "absorb 後に吸引状態が解除されていません");
  await waitUntilIdle();
  expect(countOpaquePixels(20) === 0, "absorb 完了後に描画が残っています");

  splash.dispose();
  expect(document.querySelectorAll("canvas").length === 0, "dispose 後に Canvas が残っています");
});

test("Plume: 別のパネルへ移ると途中の位置を通り，閉じると同時に外しても元の場所で縮む", async () => {
  const host = createBox("position:relative;width:800px;height:200px");
  const first = createBox("position:absolute;left:20px;top:40px;width:100px;height:60px", host);
  const second = createBox("position:absolute;left:600px;top:40px;width:100px;height:60px", host);
  const plume = createPlume(host, { panel: first, anchor: "bottom", fill: "#14181c" });
  await waitFrames(3);
  plume.open();
  await waitUntilIdle();

  plume.setPanel(second);
  const edges: number[] = [];
  for (let frame = 0; frame < 40; frame++) {
    await waitFrames(1);
    edges.push(findInk("row", 70)[0]?.start ?? Number.NaN);
  }
  const passing = edges.filter((edge) => edge > 60 && edge < 560).length;
  expect(passing >= 5, `途中を通らずに飛んでいます: ${edges.slice(0, 8).join()}`);
  await waitUntilIdle();

  plume.close();
  second.remove();
  for (let frame = 0; frame < 12; frame++) {
    await waitFrames(1);
    const [ink] = findInk("row", 70);
    expect(!ink || ink.start > 560, `外したパネルの液体が飛んでいます: ${ink?.start}`);
  }
  plume.dispose();
});

test("Bridge: 外した要素への液橋はその場で縮み，immediate の液橋はすぐに描き終わる", async () => {
  const host = createBox("position:relative;width:800px;height:300px");
  const makeBox = (left: number): HTMLElement =>
    createBox(`position:absolute;left:${left}px;top:200px;width:50px;height:50px`, host);
  const from = makeBox(400);
  const removed = makeBox(700);
  const bridge = createBridge(host, {
    fill: "#14181c",
    edges: [{ id: "first", from, to: removed }],
  });
  await waitUntilIdle();
  removed.remove();
  bridge.setEdges([]);
  for (let frame = 0; frame < 10; frame++) {
    await waitFrames(1);
    const ranges = findInk("row", 225);
    expect(ranges.every(({ start }) => start >= 440), `液橋が飛んでいます: ${ranges[0]?.start}`);
    expect(findInk("column", 200).length === 0, "要素のない場所に液橋が描かれています");
  }
  await waitUntilIdle();

  bridge.setEdges([{ id: "second", from, to: makeBox(700), immediate: true }]);
  await waitFrames(2);
  const ranges = findInk("row", 225);
  expect((ranges.at(-1)?.end ?? 0) >= 695, `すぐに描き終わっていません: ${ranges.at(-1)?.end}`);
  bridge.dispose();
});

test("Swell: 自分自身がスクロールする要素の下端でも，膨らみが見える位置に描かれる", async () => {
  const host = createBox("width:300px;height:200px;overflow:auto");
  createBox("height:900px", host);
  const swell = createSwell(host, { style: "overscroll", fill: "#14181c" });
  await waitFrames(3);
  const contentHeight = host.scrollHeight;
  host.scrollTop = contentHeight;
  await waitUntilIdle();
  swell.pull(-60);
  await waitFrames(2);
  const canvasTop = getCanvas().getBoundingClientRect().top;
  const hostTop = host.getBoundingClientRect().top;
  expect(Math.abs(canvasTop - hostTop) <= 1, `Canvasが枠の外にあります: ${canvasTop - hostTop}`);
  expect(findInk("column", 150).length > 0, "下端に膨らみが描かれていません");
  expect(host.scrollHeight === contentHeight, "スクロールできる長さが変わっています");
  swell.release();
  await waitUntilIdle();
  swell.dispose();
});

test("Bridge: 拡大した要素の中でも，2つの要素の間をつなぐ", async () => {
  const box = createBox(
    "position:relative;width:300px;height:120px;margin:20px;border:8px solid #ccc;transform:scale(1.6);transform-origin:0 0",
  );
  const from = createBox("position:absolute;left:30px;top:40px;width:40px;height:40px", box);
  const to = createBox("position:absolute;left:220px;top:40px;width:40px;height:40px", box);
  const bridge = createBridge(box, { fill: "#000", sag: 0, curvature: 0 });
  bridge.connect(from, to, { immediate: true });
  await waitUntilIdle();
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  const ink = findInk("row", (start.top + start.bottom) / 2);
  expect(ink.length === 1, `液橋の数: ${ink.length}`);
  expect(Math.abs(ink[0]!.start - start.right) <= 8, `始点のずれ: ${ink[0]!.start - start.right}`);
  expect(Math.abs(ink[0]!.end - end.left) <= 8, `終点のずれ: ${ink[0]!.end - end.left}`);
  bridge.dispose();
});

test("Plume: 拡大した要素の中でも，パネルと同じ位置に広がる", async () => {
  const box = createBox(
    "position:relative;width:300px;height:200px;margin:20px;border:8px solid #ccc;transform:scale(1.6);transform-origin:0 0",
  );
  const panel = createBox("position:absolute;left:80px;top:70px;width:120px;height:60px", box);
  const plume = createPlume(box, { fill: "#000", padding: 0, wobble: 0, anchor: "top" });
  plume.open({ panel });
  await waitUntilIdle();
  const { left, right, top, bottom } = panel.getBoundingClientRect();
  const [ink] = findInk("row", (top + bottom) / 2);
  expect(ink !== undefined, "パネルの位置に描かれていません");
  expect(Math.abs(ink!.start - left) <= 2, `左端のずれ: ${ink!.start - left}`);
  expect(Math.abs(ink!.end - right) <= 2, `右端のずれ: ${ink!.end - right}`);
  plume.dispose();
});
