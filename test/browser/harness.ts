// 実際のブラウザで動かすテストの共通部品．scripts/testBrowser.mjs から呼び出す．
import { isLoopRunning } from "../../src/core/index.js";

declare global {
  interface Window {
    runTests: () => Promise<{ name: string; error?: string }[]>;
    sendMouse: (action: "move" | "down" | "up", ...values: unknown[]) => Promise<void>;
    sendKey: (key: string) => Promise<void>;
    setReducedMotion: (isReduced: boolean) => Promise<void>;
  }
}

/** 液体が見つかった範囲．要素の位置と比べられるよう，画面の左上からの px で表す． */
export interface InkRange {
  start: number;
  end: number;
}

const tests: { name: string; run: () => Promise<void> }[] = [];
const MAX_IDLE_FRAMES = 600;
const OPAQUE_ALPHA = 128;
const ALPHA_CHANNEL = 3;
const CHANNELS = 4;

export function test(name: string, run: () => Promise<void>): void {
  tests.push({ name, run });
}

window.runTests = async () => {
  const results: { name: string; error?: string }[] = [];
  for (const { name, run } of tests) {
    try {
      await run();
      results.push({ name });
    } catch (error) {
      results.push({ name, error: error instanceof Error ? error.message : String(error) });
    }
    document.body.replaceChildren();
  }
  return results;
};

export function expect(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

export function expectClose(actual: number, expected: number, tolerance: number, label: string): void {
  expect(
    Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual.toFixed(2)}（期待した値 ${expected.toFixed(2)}，許容 ${tolerance}）`,
  );
}

export function waitFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    const next = (remaining: number): void => {
      if (remaining === 0) {
        resolve();
      } else {
        requestAnimationFrame(() => next(remaining - 1));
      }
    };
    next(count);
  });
}

/** 動きが収まり，ループが止まるまで待つ． */
export async function waitUntilIdle(): Promise<void> {
  // 大きさの通知が届いてから描画が始まるため，最初に数フレーム待つ．
  await waitFrames(3);
  for (let frame = 0; isLoopRunning(); frame++) {
    expect(frame < MAX_IDLE_FRAMES, "ループが止まりません");
    await waitFrames(1);
  }
}

export function createBox(style: string, parent: HTMLElement = document.body): HTMLElement {
  const element = document.createElement("div");
  element.style.cssText = style;
  parent.append(element);
  return element;
}

export function getCanvas(): HTMLCanvasElement {
  const canvases = document.querySelectorAll("canvas");
  expect(canvases.length === 1, `Canvasが${canvases.length}枚あります`);
  return canvases[0]!;
}

/** 画素を読み取るための写しを作る．液体のCanvasを直接読むと，その後の描き方が変わってしまう． */
export function copyCanvas(source: HTMLCanvasElement): CanvasRenderingContext2D {
  const copy = document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(source, 0, 0);
  return context;
}

/** 画面上の1本の横線（または縦線）に沿って，液体が塗られている範囲をすべて探す． */
export function findInk(direction: "row" | "column", position: number): InkRange[] {
  const canvas = getCanvas();
  const frame = canvas.getBoundingClientRect();
  const ratioX = canvas.width / frame.width;
  const ratioY = canvas.height / frame.height;
  const isRow = direction === "row";
  const ratio = isRow ? ratioX : ratioY;
  const offset = Math.round(
    isRow ? (position - frame.top) * ratioY : (position - frame.left) * ratioX,
  );
  const length = isRow ? canvas.width : canvas.height;
  const { data } = copyCanvas(canvas).getImageData(
    isRow ? 0 : offset,
    isRow ? offset : 0,
    isRow ? length : 1,
    isRow ? 1 : length,
  );
  const origin = isRow ? frame.left : frame.top;
  const ranges: InkRange[] = [];
  for (let index = 0; index < length; index++) {
    if (data[index * CHANNELS + ALPHA_CHANNEL]! < OPAQUE_ALPHA) {
      continue;
    }
    const last = ranges.at(-1);
    const start = origin + index / ratio;
    const end = origin + (index + 1) / ratio;
    if (last && start - last.end < 1e-6) {
      last.end = end;
    } else {
      ranges.push({ start, end });
    }
  }
  return ranges;
}

/** 要素の見た目の位置と，液体の位置が一致することを確かめる． */
export function expectInkMatches(element: HTMLElement, tolerance = 0.75): void {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const row = findInk("row", (top + bottom) / 2);
  const column = findInk("column", (left + right) / 2);
  expect(row.length === 1 && column.length === 1, `液体の数: 横${row.length} 縦${column.length}`);
  expectClose(row[0]!.start, left, tolerance, "左端");
  expectClose(row[0]!.end, right, tolerance, "右端");
  expectClose(column[0]!.start, top, tolerance, "上端");
  expectClose(column[0]!.end, bottom, tolerance, "下端");
}
