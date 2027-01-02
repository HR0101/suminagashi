import { createBleed } from "../../src/bleed/index.js";
import { createBlot } from "../../src/blot/index.js";
import { createDrip, type DripStyle } from "../../src/drip/index.js";
import { createLens } from "../../src/lens/index.js";
import { createSeam } from "../../src/seam/index.js";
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
  const { left, top, width } = canvas.getBoundingClientRect();
  const ratio = canvas.width / width;
  const x = Math.floor((clientX - left) * ratio);
  const y = Math.floor((clientY - top) * ratio);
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
