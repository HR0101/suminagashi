import test from "node:test";
import assert from "node:assert/strict";
import { InkStage, measureFrame, toLocalPoint, type InkStageHooks } from "../src/core/backdrop.js";
import { createBleed } from "../src/bleed/index.js";
import { createBlot } from "../src/blot/index.js";
import { createCrest } from "../src/crest/index.js";
import { createDrip } from "../src/drip/index.js";
import { createLens } from "../src/lens/index.js";
import { createSeam } from "../src/seam/index.js";
import { createWeir } from "../src/weir/index.js";
import { createWell } from "../src/well/index.js";
import { resolveFocusRect } from "../src/well/well.js";
import { advanceFrame, countPendingFrames, runUntilIdle } from "./fakeBrowser.js";
import {
  asElement,
  createMockElement,
  createMockRect,
  readLastDrawing,
  withDom,
} from "./_extendedDomMock.js";

test("Well: resolveFocusRect computes padded local rect", () => {
  const container = createMockElement(400, 300);
  const target = createMockElement(100, 40);
  const rect = resolveFocusRect(measureFrame(asElement(container)), asElement(target), 10, 12);
  assert.equal(rect.x, -10);
  assert.equal(rect.y, -10);
  assert.equal(rect.width, 120);
  assert.equal(rect.height, 60);
  assert.equal(rect.radius, 12);
});

test("Well: 閉じた状態から開くと，範囲は最初から対象の位置にある", () => {
  withDom(() => {
    const well = createWell(asElement(createMockElement(400, 300)));
    well.focusRect({ x: 40, y: 50, width: 120, height: 44, radius: 8 });
    advanceFrame();
    const { rect, depth, open } = well.getSnapshot();
    assert.deepEqual(rect, { x: 40, y: 50, width: 120, height: 44, radius: 8 });
    assert.ok(open && depth > 0 && depth < 1);
    runUntilIdle();
    assert.equal(well.getSnapshot().depth, 1);
    well.dispose();
  });
});

test("Well: 見えなくなると行き先の状態まで進めて止まり，破棄したあとの指示は無視する", () => {
  withDom((dom) => {
    const container = createMockElement(400, 300);
    const well = createWell(asElement(container));
    well.focusRect({ x: 40, y: 50, width: 120, height: 44 });
    advanceFrame();
    assert.ok(well.getSnapshot().depth < 1);
    dom.triggerIntersect(false);
    assert.ok(runUntilIdle() <= 2, "見えない間に動き続けています");
    assert.equal(well.getSnapshot().active, false);
    assert.equal(well.getSnapshot().depth, 1);
    dom.triggerIntersect(true);
    assert.equal(countPendingFrames(), 0, "戻っても，続きの動きは残らない");
    // 表示と同時に指示を受けると，見えたという知らせがあとから届く．
    dom.triggerIntersect(false);
    well.clear();
    dom.triggerIntersect(true);
    advanceFrame();
    assert.ok(well.getSnapshot().depth > 0, "見えているのに，動きが省かれました");
    assert.equal(well.getSnapshot().open, false);
    runUntilIdle();
    assert.equal(well.getSnapshot().depth, 0);
    well.dispose();
    well.dispose();
    well.open();
    assert.equal(countPendingFrames(), 0);
    assert.equal(container.children.length, 0);
  });
});

/** 何も動かさない処理．確かめたいものだけを差し替えて使う． */
function createHooks(overrides: Partial<InkStageHooks> = {}): InkStageHooks {
  return { step: () => false, settle() {}, isSettled: () => true, draw() {}, ...overrides };
}

/** グローバルの値を差し替えて body を実行し，終わったら元に戻す． */
function withGlobals(values: Record<string, unknown>, body: () => void): void {
  const globals = globalThis as Record<string, unknown>;
  const saved = Object.fromEntries(Object.keys(values).map((name) => [name, globals[name]]));
  Object.assign(globals, values);
  try {
    body();
  } finally {
    Object.assign(globals, saved);
  }
}

test("InkStage: 要素がなければ，画面のない環境でも原因のわかる例外になる", () => {
  withGlobals({ document: undefined }, () => {
    assert.throws(() => new InkStage(null as unknown as HTMLElement, createHooks()), TypeError);
  });
});

test("InkStage: 進める処理の中で破棄すると，そのあとは描かず，動いている扱いにもしない", () => {
  withDom(() => {
    let drawCount = 0;
    let hasStepped = false;
    const stage: InkStage = new InkStage(
      asElement(createMockElement(200, 80)),
      createHooks({
        isSettled: () => false,
        step() {
          hasStepped = true;
          stage.dispose();
          return true;
        },
        draw: () => drawCount++,
      }),
    );
    stage.start();
    stage.update();
    drawCount = 0;
    runUntilIdle();
    assert.equal(hasStepped, true);
    assert.equal(drawCount, 0);
    assert.equal(stage.isRunning, false);
  });
});

test("InkStage: 大きさを測る前や，大きさがない間は描かない", () => {
  withDom(() => {
    let drawCount = 0;
    const container = createMockElement(200, 80);
    const stage = new InkStage(asElement(container), createHooks({ draw: () => drawCount++ }));
    stage.update();
    assert.equal(drawCount, 0);
    stage.start();
    assert.equal(drawCount, 1);
    for (const width of [0, Number.NaN, undefined as unknown as number]) {
      container.width = width;
      stage.refresh();
      assert.equal(drawCount, 1, `幅: ${width}`);
    }
    stage.dispose();
  });
});

test("InkStage: 画素比や表示の監視がない環境でも描け，Canvasを作り直し続けない", () => {
  for (const devicePixelRatio of [undefined, Number.NaN]) {
    withDom(() => {
      withGlobals({ devicePixelRatio, IntersectionObserver: undefined }, () => {
        const container = createMockElement(200, 80);
        let remaining = 5;
        const stage = new InkStage(
          asElement(container),
          createHooks({ step: () => --remaining > 0, isSettled: () => remaining <= 0 }),
        );
        stage.start();
        const canvas = container.children[0]!;
        assert.equal(canvas.width, 200);
        let resizeCount = 0;
        Object.defineProperty(canvas, "width", { get: () => 200, set: () => resizeCount++ });
        stage.update();
        runUntilIdle();
        assert.equal(remaining, 0);
        assert.equal(resizeCount, 0);
        stage.dispose();
      });
    });
  }
});

test("InkStage: 準備の途中で失敗したら，置いたCanvasと変えたスタイルを元に戻す", () => {
  class BrokenObserver {
    constructor() {
      throw new Error("監視を始められません");
    }
  }
  for (const name of ["ResizeObserver", "IntersectionObserver"]) {
    withDom(() => {
      withGlobals({ [name]: BrokenObserver }, () => {
        const container = createMockElement(200, 80);
        assert.throws(() => createWell(asElement(container)), /監視を始められません/);
        assert.equal(container.children.length, 0, name);
        assert.equal(container.style["isolation"], "", name);
        assert.equal(container.listenerCount(), 0, name);
      });
    });
  }
  withDom(() => {
    const container = createMockElement(200, 80);
    const draw = (): void => {
      throw new Error("描けません");
    };
    const stage = new InkStage(asElement(container), createHooks({ draw }), { isPinned: true });
    assert.throws(() => stage.start(), /描けません/);
    assert.equal(stage.isDisposed, true);
    assert.equal(container.children.length + container.listenerCount(), 0);
  });
});

test("InkStage: 描画ループを使えない環境では，行き先の状態を1回だけ描く", () => {
  withDom(() => {
    withGlobals({ requestAnimationFrame: undefined }, () => {
      const container = createMockElement(400, 300);
      const well = createWell(asElement(container));
      well.focusRect({ x: 40, y: 50, width: 120, height: 44 });
      assert.equal(well.getSnapshot().active, false);
      assert.equal(well.getSnapshot().depth, 1);
      assert.ok(readLastDrawing(container).includes("fill:evenodd"));
      well.dispose();
    });
  });
});

test("InkStage: 端を越えて引かれている間は，Canvasを端に留める", () => {
  withDom(() => {
    const container = Object.assign(createMockElement(200, 100), {
      scrollLeft: 0,
      scrollTop: 0,
      scrollWidth: 200,
      scrollHeight: 300,
    });
    const well = createWell(asElement(container));
    const canvas = container.children[0]!;
    for (const [scrollTop, transform] of [
      [120, "translate(0px, 120px)"],
      [260, "translate(0px, 200px)"],
      [-40, ""],
    ] as const) {
      container.scrollTop = scrollTop;
      container.emit("scroll");
      assert.equal(canvas.style["transform"], transform, `${scrollTop}`);
    }
    well.dispose();
  });
});

test("toLocalPoint: 表示の倍率，枠線，スクロールを打ち消し，大きさがなければ等倍とみなす", () => {
  const measure = (shown: [number, number], actual: [number, number], layout = {}) =>
    toLocalPoint(
      Object.assign(asElement(createMockElement()), {
        getBoundingClientRect: () => createMockRect(30, 40, ...shown),
        offsetWidth: actual[0],
        offsetHeight: actual[1],
        ...layout,
      }),
      130,
      80,
    );
  assert.deepEqual(measure([200, 80], [100, 40]), { x: 50, y: 20 });
  assert.deepEqual(measure([100, 40], [100, 40]), { x: 100, y: 40 });
  assert.deepEqual(measure([100.4, 39.6], [100, 40]), { x: 100, y: 40 });
  assert.deepEqual(measure([0, 0], [0, 40]), { x: 100, y: 40 });
  const layout = { clientLeft: 6, clientTop: 4, scrollLeft: 10, scrollTop: 30 };
  assert.deepEqual(measure([200, 80], [100, 40], layout), { x: 54, y: 46 });
});

test("Well: 文書から外れた対象は測り直さず，最後の位置に残す", () => {
  withDom(() => {
    const target = Object.assign(createMockElement(100, 40), { isConnected: true });
    const well = createWell(asElement(createMockElement(400, 300)), { padding: 10 });
    well.focusElement(asElement(target));
    runUntilIdle();
    assert.equal(well.getSnapshot().rect.width, 120);
    target.isConnected = false;
    target.width = 0;
    well.configure({ fill: "#000" });
    runUntilIdle();
    assert.equal(well.getSnapshot().rect.width, 120);
    well.dispose();
  });
});

test("墨の8種: 破棄したあとは，どの指示も状態，重なり，ループを変えず，不正な値でも失敗しない", () => {
  withDom(() => {
    const brokenSpring = { response: -1 };
    const origin = { x: 0, y: 0 };
    const rect = { x: 9, y: 9, width: 9, height: 9 };
    const cases: {
      create: (element: HTMLElement) => { dispose(): void; getSnapshot(): object };
      calls: [name: string, ...args: unknown[]][];
    }[] = [
      {
        create: (element) => createBleed(element, { progress: 0.5 }),
        calls: [["setProgress", 1], ["reveal"], ["clear"], ["refreshRects"], ["configure", { style: "redact", spring: brokenSpring }]],
      },
      {
        create: (element) => createBlot(element, { progress: 0.5 }),
        calls: [["spread", origin], ["retract"], ["setProgress", 1], ["setOrigin", origin], ["configure", { layer: "back", reveal: true, spring: brokenSpring }]],
      },
      {
        create: (element) => createCrest(element),
        calls: [["setValues", [1, 1, 1]], ["setLevel", 1], ["push"], ["clear"], ["configure", { style: "bars" }]],
      },
      {
        create: (element) => createDrip(element),
        calls: [["drop"], ["setTyping", true], ["clear"], ["configure", { radius: 30 }]],
      },
      {
        create: (element) => createLens(element),
        calls: [["setActive", 3], ["setFocus", 2], ["push"], ["configure", { count: 9, spring: brokenSpring }]],
      },
      {
        create: (element) => createSeam(element),
        calls: [["setRatio", 0.8], ["pull", 9], ["release"], ["push"], ["configure", { spring: brokenSpring }]],
      },
      {
        create: (element) => createWeir(element, { values: [1] }),
        calls: [["setValues", [1, 2]], ["push"], ["configure", { maxValue: 9, spring: brokenSpring }]],
      },
      {
        create: (element) => createWell(element),
        calls: [["focusElement", asElement(createMockElement())], ["focusRect", rect], ["cover"], ["open"], ["clear"], ["configure", { style: "crater", spring: brokenSpring }]],
      },
    ];
    for (const { create, calls } of cases) {
      for (const [name, ...args] of calls) {
        const container = createMockElement(300, 200);
        const pattern = create(asElement(container));
        const { style } = container.children[0]!;
        pattern.dispose();
        const before = { ...pattern.getSnapshot(), zIndex: style["zIndex"] };
        const label = `${pattern.constructor.name}.${name}`;
        const method = Reflect.get(pattern, name) as (...values: unknown[]) => void;
        assert.doesNotThrow(() => method.apply(pattern, args), label);
        assert.deepEqual({ ...pattern.getSnapshot(), zIndex: style["zIndex"] }, before, label);
        assert.equal(countPendingFrames(), 0, label);
      }
    }
  });
});

test("墨の8種: 不正なばねはその場で断り，そのあとの設定の変更には影響しない", () => {
  withDom(() => {
    const creators = [createBleed, createBlot, createLens, createSeam, createWeir, createWell];
    for (const create of creators) {
      const pattern = create(asElement(createMockElement(300, 200)), { spring: { response: 0.3 } });
      const label = pattern.constructor.name;
      assert.throws(() => pattern.configure({ spring: { response: -1 } }), RangeError, label);
      assert.doesNotThrow(() => pattern.configure({ fill: "#ff0000" }), label);
      assert.doesNotThrow(() => pattern.configure({ spring: { dampingRatio: 0.9 } }), label);
      pattern.dispose();
    }
  });
});
