import { createBleed } from "../../src/bleed/index.js";
import { createBlot } from "../../src/blot/index.js";
import { isLoopRunning } from "../../src/core/index.js";
import { createCrest } from "../../src/crest/index.js";
import { createDrip, type DripStyle } from "../../src/drip/index.js";
import { createLens } from "../../src/lens/index.js";
import { createSeam } from "../../src/seam/index.js";
import { createSwirl } from "../../src/swirl/index.js";
import { createWeir } from "../../src/weir/index.js";
import { createWell } from "../../src/well/index.js";
import {
  copyCanvas,
  createBox,
  expect,
  expectClose,
  findInk,
  getCanvas,
  test,
  waitFrames,
  waitUntilIdle,
} from "./harness.js";

const BOX = "width:280px;height:120px;margin:20px";
const OPAQUE = 128;

/** 画面上の位置に描かれている墨の濃さ（0〜255）．Canvasの外では0を返す． */
function readAlpha(clientX: number, clientY: number): number {
  const canvas = getCanvas();
  const { left, top, width, height } = canvas.getBoundingClientRect();
  const x = Math.floor(((clientX - left) * canvas.width) / width);
  const y = Math.floor(((clientY - top) * canvas.height) / height);
  return copyCanvas(canvas).getImageData(x, y, 1, 1).data[3]!;
}

/** 濃さが条件に合う画素が，Canvas全体に占める割合． */
function measureShare(matches: (alpha: number) => boolean): number {
  const canvas = getCanvas();
  const { data } = copyCanvas(canvas).getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let index = 3; index < data.length; index += 4) {
    if (matches(data[index]!)) {
      count++;
    }
  }
  return count / (data.length / 4);
}

/** 重なりの順番で，Canvasが要素より手前にあるかどうか． */
function isCanvasAbove(element: Element): boolean {
  const canvas = getCanvas();
  const { left, top, width, height } = element.getBoundingClientRect();
  canvas.style.pointerEvents = "auto";
  const hit = document.elementFromPoint(left + width / 2, top + height / 2);
  canvas.style.pointerEvents = "none";
  return hit === canvas;
}

/** 照明の穴が，要素の上下左右とちょうど重なっていることを確かめる． */
function expectHoleMatches(element: Element): void {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  const inside = [readAlpha(left + 2, y), readAlpha(right - 2, y), readAlpha(x, top + 2), readAlpha(x, bottom - 2)];
  const outside = [readAlpha(left - 2, y), readAlpha(right + 2, y), readAlpha(x, top - 2), readAlpha(x, bottom + 2)];
  expect(inside.every((alpha) => alpha < OPAQUE), `対象が覆われています: ${inside}`);
  expect(outside.every((alpha) => alpha > OPAQUE), `対象の外が覆われていません: ${outside}`);
}

test("Bleed: 段落に付けると行ごとに分かれ，太字などの入れ子があっても重ね塗りしない", async () => {
  const text = createBox("width:160px;margin:20px;font:16px/24px sans-serif");
  text.innerHTML = "和紙に墨が滲むように，<b>複数行の<i>文章</i></b>を強調します．これは四行ほどになります．";
  const lineCount = Math.round(text.clientHeight / 24);
  const bleed = createBleed(text, { fill: "rgba(0, 0, 0, 0.5)", roughness: 0, progress: 1 });
  await waitUntilIdle();
  expect(lineCount >= 3, `行数: ${lineCount}`);
  expect(bleed.getSnapshot().rectCount === lineCount, `検出: ${bleed.getSnapshot().rectCount}`);
  // 同じ場所を2回塗ると，0.5 より濃くなる．
  expect(measureShare((alpha) => alpha > 140) === 0, "重ねて塗られています");
  bleed.dispose();
});

test("Bleed: 黒塗りは文字の手前に隙間なく描き，ほかのスタイルは文字の奥に描く", async () => {
  const text = createBox("width:260px;margin:20px;font:20px/32px sans-serif");
  text.innerHTML = "<span>見せない文字 1234</span>";
  const span = text.querySelector("span")!;
  const bleed = createBleed(text, { style: "marker", progress: 1 });
  await waitUntilIdle();
  expect(!isCanvasAbove(span), "マーカーが文字を隠しています");
  bleed.configure({ style: "redact" });
  expect(isCanvasAbove(span), "黒塗りが文字の奥にあります");
  const { left, right, top, bottom } = span.getBoundingClientRect();
  for (let x = left + 1; x < right; x += 4) {
    for (const y of [top + 1, (top + bottom) / 2, bottom - 1]) {
      expect(readAlpha(x, y) > 250, `黒塗りが透けています: ${x},${y}`);
    }
  }
  bleed.configure({ style: "strike" });
  expect(!isCanvasAbove(span), "打ち消し線が文字を隠しています");
  bleed.dispose();
});

test("Bleed: 枠線があってもスクロールしても，文字と同じ位置に描く", async () => {
  const box = createBox(`${BOX};box-sizing:border-box;border:20px solid #ccc;overflow:auto`);
  box.innerHTML =
    '<div style="height:300px;font:20px/20px sans-serif;padding-top:120px"><span>位置</span></div>';
  const span = box.querySelector("span")!;
  const bleed = createBleed(box, { fill: "#000", roughness: 0, progress: 1 });
  box.scrollTop = 100;
  await waitFrames(3);
  const { left, right, top, bottom } = span.getBoundingClientRect();
  const y = (top + bottom) / 2;
  expect(readAlpha(left + 1, y) > OPAQUE && readAlpha(right - 1, y) > OPAQUE, "文字の上にない");
  expect(readAlpha(left - 6, y) < OPAQUE && readAlpha(right + 6, y) < OPAQUE, "左右にはみ出す");
  expect(readAlpha(left + 5, top - 4) < OPAQUE, "上にはみ出す");
  expect(readAlpha(left + 5, bottom + 4) < OPAQUE, "下にはみ出す");
  bleed.dispose();
});

test("Blot: 中身の手前を隅まで覆い，reveal では隅まで取り除く", async () => {
  for (const reveal of [false, true]) {
    const box = createBox(BOX);
    box.innerHTML = "<button>中身</button>";
    const blot = createBlot(box, { reveal, irregularity: 0.25, fill: "#000" });
    await waitUntilIdle();
    expect(isCanvasAbove(box.querySelector("button")!), "中身の手前に描かれていません");
    for (const origin of [{ x: 0.5, y: 0.5 }, { x: 0, y: 0 }, { x: 0.9, y: 0.1 }]) {
      blot.spread(origin);
      await waitUntilIdle();
      const covered = measureShare((alpha) => alpha > 250);
      const cleared = measureShare((alpha) => alpha === 0);
      expect((reveal ? cleared : covered) === 1, `reveal ${reveal}: 覆い${covered} 透明${cleared}`);
      blot.retract();
      await waitUntilIdle();
    }
    blot.dispose();
    box.remove();
  }
});

test("Blot: stamp と layer の指定では背景になり，角丸の外へはみ出さない", async () => {
  const box = createBox(`${BOX};border-radius:30px`);
  box.innerHTML = "<button>中身</button>";
  const button = box.querySelector("button")!;
  const blot = createBlot(box, { style: "stamp" });
  expect(!isCanvasAbove(button), "stamp が中身を隠しています");
  blot.configure({ style: "bleed" });
  expect(isCanvasAbove(button), "bleed が中身の奥にあります");
  blot.configure({ layer: "back" });
  expect(!isCanvasAbove(button), "layer の指定が効いていません");
  expect(getComputedStyle(getCanvas()).borderRadius === "30px", "角丸に沿っていません");
  blot.dispose();
});

test("Well: 照明は中身の手前，窪みは奥に描き，角丸の外へはみ出さない", async () => {
  const box = createBox(`${BOX};border-radius:30px`);
  box.innerHTML = "<button>対象</button>";
  const button = box.querySelector("button")!;
  const well = createWell(box);
  expect(isCanvasAbove(button), "照明が中身の奥にあります");
  well.configure({ style: "sink" });
  expect(!isCanvasAbove(button), "窪みが対象を隠しています");
  expect(getComputedStyle(getCanvas()).borderRadius === "30px", "角丸に沿っていません");
  well.dispose();
});

test("Well: 枠線とスクロールがあっても穴が対象と重なり，スクロール中も付いていく", async () => {
  const box = createBox(`${BOX};box-sizing:border-box;border:20px solid #ccc;overflow:auto`);
  box.innerHTML =
    '<div style="height:400px"></div><b style="position:absolute;left:100px;top:130px;width:60px;height:24px"></b>';
  const target = box.querySelector("b")!;
  box.scrollTop = 100;
  const well = createWell(box, { fill: "#000", padding: 0, radius: 0 });
  well.focusElement(target);
  await waitUntilIdle();
  expectHoleMatches(target);
  const scrollHeight = box.scrollHeight;
  box.scrollTop = 110;
  await waitFrames(3);
  expectHoleMatches(target);
  box.scrollTop = box.scrollHeight;
  await waitFrames(3);
  expect(measureShare((alpha) => alpha > 250) === 1, "見えている範囲が覆われていません");
  expect(box.scrollHeight === scrollHeight, "スクロールできる範囲が広がっています");
  well.dispose();
});

test("Well: 閉じた状態から開くと，最初から対象の位置に現れる", async () => {
  const box = createBox(BOX);
  const well = createWell(box);
  const seen: string[] = [];
  const watch = async (x: number): Promise<void> => {
    for (let frame = 0; frame < 6; frame++) {
      await waitFrames(1);
      const { rect } = well.getSnapshot();
      if (rect.x !== x || rect.width !== 60) {
        seen.push(`${rect.x},${rect.width}`);
      }
    }
  };
  well.focusRect({ x: 180, y: 60, width: 60, height: 40 });
  await watch(180);
  well.clear();
  await waitUntilIdle();
  well.focusRect({ x: 20, y: 10, width: 60, height: 40 });
  await watch(20);
  expect(seen.length === 0, `別の位置から動いています: ${seen.join(" ")}`);
  well.dispose();
});

test("Well: 開いたまま対象を変えると滑り，大きさが変わると対象に付いていく", async () => {
  const box = createBox(`${BOX};padding:0 20px;display:flex;justify-content:space-between;align-items:center`);
  box.innerHTML = '<i style="width:40px;height:30px"></i><b style="width:40px;height:30px"></b>';
  const [first, second] = [box.querySelector("i")!, box.querySelector("b")!];
  const well = createWell(box, { fill: "#000", padding: 0, radius: 0 });
  well.focusElement(first);
  await waitUntilIdle();
  well.focusElement(second);
  await waitFrames(4);
  const { x } = well.getSnapshot().rect;
  expect(x > 20 && x < 260, `途中の位置を通っていません: ${x}`);
  await waitUntilIdle();
  expectHoleMatches(second);
  box.style.width = "400px";
  await waitFrames(3);
  expectHoleMatches(second);
  well.clear();
  await waitUntilIdle();
  expect(measureShare((alpha) => alpha > 0) === 0, "閉じたあとに残っています");
  box.style.width = "300px";
  await waitFrames(3);
  well.open();
  await waitUntilIdle();
  expectHoleMatches(second);
  expectClose(well.getSnapshot().depth, 1, 0.01, "開き具合");
  well.dispose();
});

/** 点が見えている位置と大きさを，横方向の範囲で調べる． */
function readDots(box: Element): { center: number; size: number }[] {
  const { left, top, height } = box.getBoundingClientRect();
  return findInk("row", top + height / 2).map(({ start, end }) => ({
    center: (start + end) / 2 - left,
    size: end - start,
  }));
}

test("Seam: 引いた量だけ線がたわんだまま保たれ，離すと真っすぐに戻る", async () => {
  const box = createBox(BOX);
  const { left, top } = box.getBoundingClientRect();
  const seam = createSeam(box, { ratio: 0.5, thickness: 4, maxDeflection: 30 });
  const readLine = (y: number): number => {
    const ranges = findInk("row", top + y);
    expect(ranges.length === 1, `線の数: ${ranges.length}`);
    return (ranges[0]!.start + ranges[0]!.end) / 2 - left;
  };
  await waitUntilIdle();
  expectClose(readLine(60), 140, 0.6, "引く前");
  seam.pull(24, 0.5);
  await waitUntilIdle();
  expectClose(readLine(60), 164, 0.6, "引いた位置");
  // つまんだ位置から離れるほど，たわみは小さくなる．
  expectClose(readLine(4), 142.5, 0.6, "端の位置");
  seam.release();
  await waitUntilIdle();
  expectClose(readLine(60), 140, 0.6, "離したあと");
  seam.dispose();
});

test("Lens: 点の数を減らすと，選択の印も残った点の上に収まる", async () => {
  const box = createBox(BOX);
  const lens = createLens(box, { style: "worm", count: 5, activeIndex: 4, magnification: 1 });
  await waitUntilIdle();
  lens.configure({ count: 3 });
  await waitUntilIdle();
  const dots = readDots(box);
  // 選ばれていない点は薄いため，濃さの基準を超えるのは選択の印だけになる．
  expect(dots.length === 1, `印の数: ${dots.length}`);
  expectClose(dots[0]!.center, 210, 0.6, "3つ目の点の位置");
  lens.dispose();
});

test("Lens: どのスタイルでも，注目した点が大きくなる", async () => {
  for (const style of ["dock", "pips", "worm"] as const) {
    const box = createBox(BOX);
    const lens = createLens(box, { style, count: 5, activeIndex: 0, sigma: 0.3 });
    await waitUntilIdle();
    const before = measureShare((alpha) => alpha > 0);
    lens.setFocus(3);
    await waitUntilIdle();
    const after = measureShare((alpha) => alpha > 0);
    expect(after > before * 1.15, `${style}: 塗られた割合が ${before} から ${after}`);
    lens.setFocus(null);
    await waitUntilIdle();
    expectClose(measureShare((alpha) => alpha > 0), before, 0.0005, `${style} を戻したあと`);
    lens.dispose();
    box.remove();
  }
});

test("Weir: 最大値に対する高さで描き，空の配列で消える", async () => {
  const box = createBox(BOX);
  const { left, top } = box.getBoundingClientRect();
  const weir = createWeir(box, { values: [50, 100], maxValue: 100 });
  // 上下の余白8pxを除いた104pxが，満杯の高さになる．
  const readHeight = (index: number): number => {
    const ranges = findInk("column", left + 8 + 132 * (index + 0.5));
    return ranges.length === 0 ? 0 : ranges[0]!.end - Math.max(ranges[0]!.start, top);
  };
  await waitUntilIdle();
  expectClose(readHeight(0), 52, 0.6, "50の高さ");
  expectClose(readHeight(1), 104, 0.6, "100の高さ");
  weir.configure({ maxValue: 200 });
  await waitUntilIdle();
  expectClose(readHeight(1), 52, 0.6, "最大値を200にしたとき");
  weir.setValues([]);
  await waitUntilIdle();
  expect(measureShare((alpha) => alpha > 0) === 0, "前の絵が残っています");
  weir.dispose();
});

test("Drip: badge は上端の水滴とつながり，伸びるとちぎれて，hang と違う絵になる", async () => {
  /** 雫の中心を通る縦線で，つながりの数を時間の順に調べる． */
  const watch = async (style: DripStyle): Promise<number[]> => {
    const box = createBox(BOX);
    const { left } = box.getBoundingClientRect();
    const drip = createDrip(box, { style, gravity: 80 });
    const counts: number[] = [];
    drip.drop(0.5);
    for (let frame = 0; frame < 80; frame++) {
      await waitFrames(1);
      counts.push(findInk("column", left + 140).length);
    }
    drip.dispose();
    box.remove();
    return counts;
  };
  const badge = await watch("badge");
  const hang = await watch("hang");
  const torn = badge.indexOf(2);
  expect(torn > 10, `ちぎれたフレーム: ${torn}`);
  expect(badge.slice(0, torn).every((count) => count === 1), "ちぎれる前に離れています");
  expect(hang.every((count) => count <= 1), "hang に，上端の水滴が描かれています");
});

test("Drip: 動きを減らす設定でも，落ちた跡は時間がたつと消える", async () => {
  const box = createBox(BOX);
  const drip = createDrip(box, { style: "trace", traceDuration: 0.3 });
  await window.setReducedMotion(true);
  try {
    drip.drop();
    await waitFrames(2);
    expect(measureShare((alpha) => alpha > 0) > 0, "跡が描かれていません");
    await waitUntilIdle();
    expect(measureShare((alpha) => alpha > 0) === 0, "跡が残っています");
    expect(drip.getSnapshot().activeDrops === 0, "雫が残っています");
  } finally {
    await window.setReducedMotion(false);
  }
  drip.dispose();
});

/** 要素自身と，その祖先のそれぞれに付ける，表示の拡大と縮小． */
const SCALES = [
  { own: "transform:scale(1.5);transform-origin:0 0", outer: "" },
  { own: "", outer: "transform:scale(0.5);transform-origin:0 0" },
  { own: "transform:scale(0.8, 1.4);transform-origin:0 0", outer: "zoom:1" },
];

test("Well: 拡大や縮小をした要素の中でも，枠線とスクロールがあっても穴が対象と重なる", async () => {
  for (const { own, outer } of SCALES) {
    const wrapper = createBox(outer);
    const box = createBox(`${BOX};border:14px solid #ccc;overflow:auto;${own}`, wrapper);
    createBox("height:90px", box);
    const target = createBox("width:120px;height:50px;margin-left:60px", box);
    createBox("height:200px", box);
    const well = createWell(box, { padding: 0, radius: 0, fill: "#000" });
    box.scrollTop = 60;
    await waitFrames(2);
    well.focusElement(target);
    await waitUntilIdle();
    expectHoleMatches(target);
    well.dispose();
    wrapper.remove();
  }
});

test("Bleed: 拡大や縮小をした要素の中でも，文字と同じ位置と大きさで描く", async () => {
  for (const { own, outer } of SCALES) {
    const wrapper = createBox(outer);
    const box = createBox(`${BOX};border:20px solid #ccc;${own}`, wrapper);
    box.innerHTML = '<div style="font:20px/20px sans-serif;padding:40px 0 0 70px"><span>位置</span></div>';
    const bleed = createBleed(box, { fill: "#000", roughness: 0, progress: 1 });
    await waitFrames(3);
    expectInkAround(box.querySelector("span")!);
    bleed.dispose();
    wrapper.remove();
  }
});

/** 文字の上だけに墨があることを，行ごとに確かめる． */
function expectInkAround(span: Element): void {
  const margin = 10;
  for (const { left, right, top, bottom } of span.getClientRects()) {
    const y = (top + bottom) / 2;
    const inside = [readAlpha(left + 2, y), readAlpha(right - 2, y), readAlpha(left + 4, top + 2)];
    expect(inside.every((alpha) => alpha > OPAQUE), `文字の上に墨がありません: ${inside}`);
    const outside = [readAlpha(left - margin, y), readAlpha(right + margin, y)];
    expect(outside.every((alpha) => alpha < OPAQUE), `文字からはみ出しています: ${outside}`);
  }
}

/**
 * 行内要素の途中の，指定した文字数のところで折り返すように，囲む要素の幅を決める．
 * 文字の幅は，入っているフォントによって変わるため，その場で測る．
 */
function wrapInside(text: HTMLElement, span: HTMLElement, characterCount: number): void {
  text.style.whiteSpace = "nowrap";
  const { left, width } = span.getBoundingClientRect();
  const characterWidth = width / span.textContent!.length;
  // 端数で折り返す位置が前後しないように，半文字分の余裕を加える．
  const room = (characterCount + 0.5) * characterWidth;
  text.style.width = `${left - text.getBoundingClientRect().left + room}px`;
  text.style.whiteSpace = "";
}

test("Bleed: 行の途中で折り返す行内要素に直接付けても，すべての行に描く", async () => {
  const text = createBox("margin:20px;font:16px/28px sans-serif");
  const samples = [
    // 2行目が1行目より左から始まり，左から右への幅が負になる形．
    { before: "前置きの長い文章です", inside: "折り返す強調", room: 2, lineCount: 2 },
    {
      before: "前置き",
      inside: "三行にわたって折り返す，とても長い強調の文章をここに書きます",
      room: 9,
      lineCount: 3,
    },
  ];
  for (const { before, inside, room, lineCount } of samples) {
    text.innerHTML = `${before}<span>${inside}</span>後ろの文章`;
    const span = text.querySelector("span")!;
    wrapInside(text, span, room);
    const { length } = span.getClientRects();
    expect(length === lineCount, `行の数: ${length}（期待した数 ${lineCount}）`);
    const bleed = createBleed(span, { fill: "#000", roughness: 0, progress: 1 });
    await waitFrames(3);
    expectInkAround(span);
    bleed.dispose();
    expect(span.getAttribute("style") === "", `スタイルが残っています: ${span.style.cssText}`);
  }
});

test("Bleed: 行内要素の折り返しが，親の幅に合わせて変わっても付いていく", async () => {
  const text = createBox("margin:20px;font:16px/28px sans-serif");
  text.innerHTML = "前置きの文章です<span>途中で折り返すことになる強調</span>後ろの文章";
  const span = text.querySelector("span")!;
  const { length } = span.textContent!;
  wrapInside(text, span, length);
  const bleed = createBleed(span, { fill: "#000", roughness: 0, progress: 1 });
  for (const { room, isWrapped } of [
    { room: length, isWrapped: false },
    { room: 4, isWrapped: true },
    { room: length, isWrapped: false },
  ]) {
    wrapInside(text, span, room);
    await waitFrames(3);
    expect(span.getClientRects().length > 1 === isWrapped, `${room}文字分の幅での折り返しが違います`);
    expectInkAround(span);
  }
  bleed.dispose();
});

test("Bleed: 行内要素に枠線があっても，文字と同じ位置に描く", async () => {
  const text = createBox("margin:20px;font:20px/60px sans-serif");
  text.innerHTML = '前<span style="border:16px solid transparent"><i>強調</i></span>後';
  const bleed = createBleed(text.querySelector("span")!, { fill: "#000", roughness: 0, progress: 1 });
  await waitFrames(3);
  expectInkAround(text.querySelector("i")!);
  bleed.dispose();
});

test("Bleed: 細い線で縁の揺れが大きくても，先端の上下が入れ替わらない", async () => {
  const text = createBox("width:260px;margin:20px;font:20px/32px sans-serif");
  text.textContent = "下線を引く文字";
  const { prototype } = CanvasRenderingContext2D;
  const original = prototype.quadraticCurveTo;
  const ends: number[] = [];
  prototype.quadraticCurveTo = function (...args) {
    ends.push(args[3]);
    original.apply(this, args);
  };
  try {
    for (const style of ["underline", "strike"] as const) {
      const bleed = createBleed(text, { style, roughness: 12, thicknessRatio: 0.04, progress: 0.3 });
      await waitFrames(3);
      bleed.dispose();
    }
  } finally {
    prototype.quadraticCurveTo = original;
  }
  expect(ends.length >= 6, `描いた曲線の数: ${ends.length}`);
  // 1行につき，右上，右下，左下の順に曲線を引く．
  for (let index = 0; index < ends.length; index += 3) {
    const [upper, lower] = [ends[index]!, ends[index + 1]!];
    expect(upper <= lower + 1e-9, `先端の上下が入れ替わっています: ${upper} > ${lower}`);
  }
});

/** 画面上の点のうち，指定した要素に当たるものを調べる． */
function hitTest(element: Element, { left, right, top, bottom }: DOMRect): boolean[] {
  const hits: boolean[] = [];
  for (let y = top + 1; y < bottom; y += 2) {
    for (let x = left + 1; x < right; x += 2) {
      hits.push(document.elementFromPoint(x, y) === element);
    }
  }
  return hits;
}

test("InkStage: 太い枠線や左右で違う枠線があっても，内側の角丸の隅まで覆う", async () => {
  const shapes = [
    "border:12px solid #ccc;border-radius:30px",
    "border:12px solid #ccc;border-radius:8px",
    "border:10px solid #ccc;border-radius:50%",
    "border:solid #ccc;border-width:0 0 20px;border-radius:999px",
    "border:solid #ccc;border-width:4px 24px 12px 0;border-radius:40px 10px 60px 20px / 20px 50px",
    "border-radius:30px",
  ];
  for (const shape of shapes) {
    // 中身を切り取るときにブラウザが使う形を，正しい形とみなして比べる．
    const box = createBox(`${BOX};${shape};overflow:hidden`);
    const filler = createBox("height:100%", box);
    const area = box.getBoundingClientRect();
    const expected = hitTest(filler, area);
    box.style.overflow = "";
    const blot = createBlot(box, { fill: "#000" });
    await waitFrames(3);
    const canvas = getCanvas();
    filler.style.pointerEvents = "none";
    canvas.style.pointerEvents = "auto";
    const actual = hitTest(canvas, area);
    const mismatch = actual.filter((isHit, index) => isHit !== expected[index]).length;
    expect(mismatch <= 4, `${shape}: 形が違う点が${mismatch}個あります`);
    blot.dispose();
    box.remove();
  }
});

/** Canvasが，コンテナの見えている範囲とちょうど重なっていることを確かめる． */
function expectCanvasCoversView(box: HTMLElement, label: string): void {
  const view = box.getBoundingClientRect();
  const canvas = getCanvas().getBoundingClientRect();
  expectClose(canvas.left, view.left + box.clientLeft, 0.6, `${label} 左端`);
  expectClose(canvas.top, view.top + box.clientTop, 0.6, `${label} 上端`);
}

test("InkStage: 中身や大きさが変わっても，Canvasがスクロールできる範囲を広げたままにしない", async () => {
  const box = createBox("width:280px;height:100px;margin:20px;overflow:auto");
  const inner = createBox("height:300px", box);
  const blot = createBlot(box, { fill: "#000" });
  await waitFrames(3);
  box.scrollTop = 200;
  await waitFrames(3);
  expectCanvasCoversView(box, "端までスクロール");
  box.style.height = "200px";
  await waitFrames(4);
  expect(box.scrollHeight === 300, `広げたあとの中身の高さ: ${box.scrollHeight}`);
  expectCanvasCoversView(box, "広げたあと");

  inner.style.height = "80px";
  await waitFrames(3);
  box.scrollTop -= 1;
  await waitFrames(4);
  expect(box.scrollTop === 0, `スクロールが残っています: ${box.scrollTop}`);
  expect(box.scrollHeight === 200, `縮めたあとの中身の高さ: ${box.scrollHeight}`);
  blot.dispose();
});

test("InkStage: スクロール量が負になる向きでも，Canvasが見えている範囲に留まる", async () => {
  const cases = [
    { style: "", end: 1, axis: "scrollTop" },
    { style: "direction:rtl", end: -1, axis: "scrollLeft" },
    { style: "display:flex;flex-direction:column-reverse", end: -1, axis: "scrollTop" },
    { style: "display:flex;flex-direction:row-reverse", end: -1, axis: "scrollLeft" },
    { style: "display:flex;flex-direction:row-reverse;direction:rtl", end: 1, axis: "scrollLeft" },
    { style: "writing-mode:vertical-rl", end: -1, axis: "scrollLeft" },
  ] as const;
  for (const { style, end, axis } of cases) {
    const box = createBox(`width:200px;height:120px;margin:20px;overflow:auto;${style}`);
    createBox("width:500px;height:400px;flex:none", box);
    const blot = createBlot(box, { fill: "#000" });
    await waitFrames(3);
    for (const amount of [70, 1000]) {
      box[axis] = amount * end;
      await waitFrames(3);
      expect(box[axis] * end >= 70, `${style}: スクロールしていません（${box[axis]}）`);
      expectCanvasCoversView(box, `${style} ${amount}`);
    }
    blot.dispose();
    box.remove();
  }
});

test("Bleed: 下線は文字の下端，打ち消し線は中ほどに描き，進捗の分だけ伸び縮みする", async () => {
  const text = createBox("width:260px;margin:20px;font:20px/32px sans-serif");
  text.innerHTML = "<span>線を引く文字 1234</span>";
  const { left, right, width, top, bottom, height } = text
    .querySelector("span")!
    .getBoundingClientRect();
  const bleed = createBleed(text, { fill: "#000", roughness: 0, thicknessRatio: 0.2 });
  const bands = { underline: [0.8, 1], strike: [0.4, 0.7] } as const;
  for (const style of ["underline", "strike"] as const) {
    bleed.configure({ style });
    bleed.reveal();
    await waitUntilIdle();
    const columns = findInk("column", (left + right) / 2);
    expect(columns.length === 1, `${style} の本数: ${columns.length}`);
    const [{ start, end }] = columns as [{ start: number; end: number }];
    expectClose(end - start, height * 0.2, 1, `${style} の太さ`);
    const [from, to] = bands[style];
    const isInside = start >= top + height * from - 1 && end <= top + height * to + 1;
    expect(isInside, `${style} の位置: ${start}〜${end}（文字は ${top}〜${bottom}）`);
    bleed.setProgress(0.5);
    await waitUntilIdle();
    const [half] = findInk("row", (start + end) / 2);
    expectClose(half!.end, left + width / 2, 3, `${style} の途中の右端`);
    bleed.clear();
    await waitUntilIdle();
    expect(measureShare((alpha) => alpha > 0) === 0, `${style} が clear のあとに残っています`);
  }
  bleed.dispose();
});

test("Blot: stamp は一部に，iris は真円で，wash は薄いところから濃くなるように描く", async () => {
  const box = createBox("width:200px;height:200px;margin:20px");
  const center = { x: 0.5, y: 0.5 };
  const blot = createBlot(box, { style: "stamp", fill: "#000", origin: center, progress: 1 });
  await waitUntilIdle();
  const stamped = measureShare((alpha) => alpha > OPAQUE);
  expect(stamped > 0.1 && stamped < 0.9, `stamp の広さ: ${stamped}`);

  blot.configure({ style: "iris" });
  blot.setProgress(0.5);
  await waitUntilIdle();
  const { left, top } = box.getBoundingClientRect();
  const [row] = findInk("row", top + 100);
  const [column] = findInk("column", left + 100);
  expectClose(row!.end - row!.start, column!.end - column!.start, 1, "iris の縦横の長さ");
  expectClose((row!.start + row!.end) / 2, left + 100, 1, "iris の中心");

  blot.configure({ style: "wash" });
  await waitUntilIdle();
  expectClose(readAlpha(left + 100, top + 100), OPAQUE, 4, "wash の途中の濃さ");
  blot.spread();
  await waitUntilIdle();
  expect(measureShare((alpha) => alpha > 250) === 1, "wash が最後まで覆っていません");
  blot.retract();
  await waitUntilIdle();
  expect(measureShare((alpha) => alpha > 0) === 0, "縮めたあとに残っています");
  blot.dispose();
});

test("Well: 窪みは余白の分だけ大きく角を丸めて塗り，crater はその外に縁も描く", async () => {
  const box = createBox(`${BOX};position:relative`);
  box.innerHTML = '<b style="position:absolute;left:80px;top:40px;width:60px;height:40px"></b>';
  const target = box.querySelector("b")!;
  const { left, right, top, bottom } = target.getBoundingClientRect();
  const well = createWell(box, { style: "sink", fill: "#000", padding: 8, radius: 12 });
  well.focusElement(target);
  await waitUntilIdle();
  const middle = (top + bottom) / 2;
  const sink = findInk("row", middle);
  expect(sink.length === 1, `sink の範囲の数: ${sink.length}`);
  expectClose(sink[0]!.start, left - 8, 0.6, "sink の左端");
  expectClose(sink[0]!.end, right + 8, 0.6, "sink の右端");
  expect(readAlpha(left - 7, top - 7) < OPAQUE, "角が丸まっていません");
  well.configure({ style: "crater" });
  await waitUntilIdle();
  expect(findInk("row", middle).length === 3, "crater の左右に縁がありません");
  expect(findInk("column", (left + right) / 2).length === 3, "crater の上下に縁がありません");
  well.clear();
  await waitUntilIdle();
  expect(measureShare((alpha) => alpha > 0) === 0, "閉じたあとに残っています");
  well.dispose();
});

test("Crest: 値の大きさに応じた高さで，上下の中央から描く", async () => {
  const box = createBox("width:300px;height:100px;margin:20px");
  const { left, top } = box.getBoundingClientRect();
  const crest = createCrest(box, { bands: 3, style: "bars", fill: "#000", amplitude: 0.8 });
  const readHeights = (): number[] =>
    [50, 150, 250].map((x) => {
      const ranges = findInk("column", left + x);
      expect(ranges.length === 1, `${x}px の範囲の数: ${ranges.length}`);
      expectClose((ranges[0]!.start + ranges[0]!.end) / 2, top + 50, 1, "上下の中央");
      return ranges[0]!.end - ranges[0]!.start;
    });
  crest.setValues([0.25, 1, 0.5]);
  await waitUntilIdle();
  for (const [index, height] of readHeights().entries()) {
    expectClose(height, [20, 80, 40][index]!, 1.5, `${index + 1}本目の高さ`);
  }
  crest.configure({ style: "mirror" });
  await waitUntilIdle();
  const [peak] = findInk("column", left + 150);
  expectClose(peak!.end - peak!.start, 77, 2, "mirror の中央の高さ");
  crest.configure({ style: "ribbon" });
  await waitUntilIdle();
  expect(findInk("column", left + 75).length === 1, "ribbon の線がありません");
  crest.dispose();
});

test("墨の8種は，動きを減らす設定でも止まり，破棄すると要素が元どおりになる", async () => {
  const operations: Record<string, (box: HTMLElement) => { dispose(): void }> = {
    bleed(box) {
      const bleed = createBleed(box, { style: "redact" });
      bleed.reveal();
      return bleed;
    },
    blot(box) {
      const blot = createBlot(box, { irregularity: 0.2 });
      blot.spread({ x: 0, y: 1 });
      return blot;
    },
    crest(box) {
      const crest = createCrest(box);
      crest.setLevel(1);
      return crest;
    },
    seam(box) {
      const seam = createSeam(box);
      seam.setRatio(0.8);
      seam.push();
      return seam;
    },
    well(box) {
      const well = createWell(box);
      well.focusElement(box.querySelector("span")!);
      return well;
    },
    lens(box) {
      const lens = createLens(box, { count: 4 });
      lens.setFocus(2);
      return lens;
    },
    weir(box) {
      const weir = createWeir(box, { values: [1, 2] });
      weir.setValues([2, 1]);
      return weir;
    },
    drip(box) {
      const drip = createDrip(box, { traceDuration: 0.2 });
      drip.drop();
      return drip;
    },
  };
  for (const isReduced of [false, true]) {
    await window.setReducedMotion(isReduced);
    try {
      for (const [name, operate] of Object.entries(operations)) {
        const box = createBox(`${BOX};color:red`);
        box.innerHTML = "<span>墨</span>";
        const before = box.outerHTML;
        const instance = operate(box);
        await waitUntilIdle();
        expect(getCanvas().width > 0, `${name} のCanvasに大きさがありません`);
        operate(box).dispose();
        instance.dispose();
        await waitFrames(2);
        expect(box.outerHTML === before, `${name} の破棄後: ${box.outerHTML}`);
        expect(!isLoopRunning(), `${name} のループが残っています`);
        box.remove();
      }
    } finally {
      await window.setReducedMotion(false);
    }
  }
});

test("Blot: covered が終わった時点で，起点や縁の揺れによらず隅まで覆っていて，まだ静止していない", async () => {
  const origins = [{ x: 0.5, y: 0.5 }, { x: 0, y: 0 }, { x: 0.9, y: 0.1 }, { x: 1, y: 0.5 }];
  for (const style of ["bleed", "iris", "wash"] as const) {
    const box = createBox(BOX);
    const blot = createBlot(box, { style, fill: "#000", irregularity: 0.25 });
    for (const origin of origins) {
      const label = `${style} (${origin.x}, ${origin.y})`;
      blot.spread(origin);
      expect(await blot.covered(), `${label}: 覆い終わりを待てません`);
      const share = measureShare((alpha) => alpha > 250);
      expect(share === 1, `${label}: 覆った割合 ${share}`);
      expect(style === "wash" || isLoopRunning(), `${label}: 静止するまで待っています`);
      expect(await blot.settled(), `${label}: 静止を待てません`);
      blot.retract();
      expect(!(await blot.covered()), `${label}: 縮めているのに覆ったと答えました`);
      await waitUntilIdle();
    }
    blot.dispose();
    box.remove();
  }
});

test("途中で画面外に出ると結果まで進み，戻っても続きの動きを見せない", async () => {
  const box = createBox(BOX);
  createBox("height:3000px");
  const blot = createBlot(box, { fill: "#000" });
  await waitUntilIdle();
  let completions = 0;
  blot.onComplete(() => completions++);
  blot.spread();
  await waitFrames(4);
  const { progress } = blot.getSnapshot();
  expect(progress > 0 && progress < 1, `画面外に出す前の進み具合: ${progress}`);
  window.scrollTo(0, 2000);
  expect(await blot.settled(), "画面外で待ち続けています");
  await waitUntilIdle();
  expect(blot.getSnapshot().progress === 1, `画面外での進み具合: ${blot.getSnapshot().progress}`);
  window.scrollTo(0, 0);
  await waitFrames(4);
  expect(!isLoopRunning(), "戻ったあとに動いています");
  expect(measureShare((alpha) => alpha > 250) === 1, "戻ったときに覆われていません");
  expect(completions === 1, `知らせた回数: ${completions}`);
  blot.dispose();
  box.remove();

  const ring = createBox("width:80px;height:80px;margin:20px");
  document.body.prepend(ring);
  const swirl = createSwirl(ring, { progress: 0.1 });
  await waitUntilIdle();
  swirl.setProgress(0.9);
  await waitFrames(4);
  window.scrollTo(0, 2000);
  expect(await swirl.settled(), "Swirl: 画面外で待ち続けています");
  swirl.setProgress(null);
  expect(await swirl.settled(), "Swirl: 画面外での指示を待ち続けています");
  await waitFrames(4);
  expect(!isLoopRunning(), "Swirl: 見えないのに回っています");
  window.scrollTo(0, 0);
  await waitFrames(6);
  expect(isLoopRunning(), "Swirl: 戻っても回りません");
  swirl.dispose();
});

test("見えたのと同時に指示しても，動きが省かれない", async () => {
  createBox("height:2000px");
  const box = createBox(BOX);
  const blot = createBlot(box, { fill: "#000" });
  await waitUntilIdle();
  const seen: number[] = [];
  // 利用者の監視と液体の監視のどちらが先に呼ばれても，同じように動く必要がある．
  const observer = new IntersectionObserver(([entry]) => {
    if (entry!.isIntersecting) {
      blot.spread();
    }
  });
  observer.observe(box);
  await waitFrames(3);
  box.scrollIntoView();
  for (let frame = 0; frame < 12; frame++) {
    await waitFrames(1);
    seen.push(blot.getSnapshot().progress);
  }
  observer.disconnect();
  expect(
    seen.some((progress) => progress > 0.02 && progress < 0.9),
    `途中の絵がありません: ${seen.map((progress) => progress.toFixed(2))}`,
  );
  expect(await blot.settled(), "静止を待てません");
  blot.dispose();
  window.scrollTo(0, 0);
});
