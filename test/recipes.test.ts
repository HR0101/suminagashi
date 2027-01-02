import test from "node:test";
import assert from "node:assert/strict";
import {
  LIQUID_DESIGN_COUNT,
  attachLiquid,
  attachLiquidAll,
  getLiquidRecipe,
  hasLiquidRecipe,
  listLiquidDesigns,
  type LiquidPatternName,
} from "../src/recipes/index.js";
import type { Bleed } from "../src/bleed/index.js";
import type { Crest } from "../src/crest/index.js";
import type { Drip } from "../src/drip/index.js";
import type { Flow } from "../src/flow/index.js";
import type { Lens } from "../src/lens/index.js";
import type { Plume } from "../src/plume/index.js";
import type { Tide } from "../src/tide/index.js";
import type { Wake } from "../src/wake/index.js";
import type { Weir } from "../src/weir/index.js";
import type { Well } from "../src/well/index.js";
import {
  advanceFrame,
  countPendingFrames,
  reportedErrors,
  runUntilIdle,
} from "./fakeBrowser.js";
import { asElement, createMockElement, withDom, type MockElement } from "./_extendedDomMock.js";

const UILEARN_COUNT = 300;
// UIサンプルの25カテゴリのうち，2つはUIlearnと同じ名前なので，そちらの対応を使う．
const UISAMPLE_COUNT = 23;
const PATTERN_COUNT = 21;
const OPERATIONS = ["click", "input", "focusin", "pointerdown", "pointerenter", "pointermove"];
const ITEM_PATTERNS: readonly LiquidPatternName[] = ["fluid", "flow", "bridge", "lens"];

/** 文書の中にある，横に並んだ項目を作る． */
function createItems(count: number): HTMLElement[] {
  return Array.from({ length: count }, () =>
    asElement(Object.assign(createMockElement(20, 20), { isConnected: true })),
  );
}

/** 開発者向けの警告を集める． */
function collectWarnings(body: () => void): string[] {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (message: string) => warnings.push(message);
  try {
    body();
  } finally {
    console.warn = original;
  }
  return warnings;
}

function createDesignElement(dataset: Record<string, string>): MockElement {
  return Object.assign(createMockElement(280, 120), { dataset });
}

test("一覧：UIlearnの300種とUIサンプルのカテゴリを，重複なく21種のパターンに対応付ける", () => {
  const all = listLiquidDesigns();
  assert.equal(listLiquidDesigns({ source: "uilearn" }).length, UILEARN_COUNT);
  assert.equal(listLiquidDesigns({ source: "uisample" }).length, UISAMPLE_COUNT);
  assert.equal(LIQUID_DESIGN_COUNT, UILEARN_COUNT + UISAMPLE_COUNT);
  assert.equal(new Set(all.map(({ design }) => design)).size, LIQUID_DESIGN_COUNT);
  assert.equal(new Set(all.map(({ pattern }) => pattern)).size, PATTERN_COUNT);
  assert.equal(hasLiquidRecipe("donut-chart"), true);
  assert.equal(getLiquidRecipe("donut-chart").style, "arc");
  assert.equal(getLiquidRecipe("dock-magnifier").style, "dock");
  assert.equal(hasLiquidRecipe("custom-unknown-widget"), false);
  assert.equal(getLiquidRecipe("custom-unknown-widget").pattern, "ripple");
});

test("一覧：専用の見た目がある名前には，その見た目を割り当てる", () => {
  for (const [design, pattern, style] of [
    ["skeleton", "swirl", "shimmer"],
    ["badge", "drip", "badge"],
    ["range-slider", "bead", "track"],
    ["spoiler-blur", "bleed", "redact"],
  ] as const) {
    const recipe = getLiquidRecipe(design);
    assert.deepEqual([recipe.pattern, recipe.style], [pattern, style], design);
  }
});

test("伏せ字の名前では，値を渡さなくても黒塗りで始まり，重ねている間だけ外れる", () => {
  withDom(() => {
    const element = createMockElement(280, 120);
    const liquid = attachLiquid(asElement(element), "spoiler-blur");
    const read = (): number => {
      runUntilIdle();
      return (liquid.instance as Bleed).getSnapshot().progress;
    };
    assert.equal(read(), 1);
    element.emit("pointerenter");
    assert.equal(read(), 0);
    element.emit("pointerleave");
    assert.equal(read(), 1);
    liquid.trigger();
    assert.equal(read(), 0);
    liquid.clear();
    assert.equal(read(), 1);
    liquid.update({ value: 0 });
    assert.equal(read(), 0);
    liquid.update({ value: undefined });
    assert.equal(read(), 1);
    liquid.dispose();

    const marker = attachLiquid(asElement(createMockElement(280, 120)), "spoiler-blur", {
      style: "marker",
    });
    runUntilIdle();
    const { progress } = (marker.instance as Bleed).getSnapshot();
    assert.equal(progress, 0, "別の見た目まで塗って始まりました");
    marker.dispose();
  });
});

test("すべての名前で，付けて動かして片付けても，Canvasや操作の受け取りが残らない", () => {
  withDom(() => {
    for (const { design, pattern } of listLiquidDesigns()) {
      const element = createMockElement(280, 120);
      const warnings = collectWarnings(() => {
        const liquid = attachLiquid(asElement(element), design);
        assert.equal(liquid.pattern, pattern);
        liquid.trigger();
        liquid.trigger(0.5);
        liquid.clear();
        liquid.dispose();
        liquid.dispose();
        liquid.trigger();
      });
      assert.equal(warnings.length, ITEM_PATTERNS.includes(pattern) ? 1 : 0, design);
      assert.equal(element.listenerCount(), 0, `${design} の受け取りが残っています`);
      assert.equal(element.children.length, 0, `${design} のCanvasが残っています`);
    }
  });
});

test("グラフは，値を渡すまで何も描かず，渡した値だけを表し，clear で最後のデータに戻る", () => {
  withDom(() => {
    const readValues = (): readonly number[] => {
      runUntilIdle();
      return (liquid.instance as Weir).getSnapshot().values;
    };
    const liquid = attachLiquid(asElement(createMockElement(280, 120)), "kpi-stat-card");
    liquid.trigger();
    assert.deepEqual(readValues(), []);
    liquid.update({ values: [10, 20], max: 40 });
    assert.deepEqual(readValues(), [0.25, 0.5]);
    liquid.trigger(30);
    assert.deepEqual(readValues(), [0.75]);
    liquid.clear();
    assert.deepEqual(readValues(), [0.25, 0.5]);
    liquid.update({ values: undefined, max: undefined });
    assert.deepEqual(readValues(), []);
    liquid.dispose();
  });
});

test("パターンの綴りが違うと，Canvasを作る前に，使える名前を添えて知らせる", () => {
  withDom(() => {
    const element = createMockElement(280, 120);
    const pattern = "riple" as LiquidPatternName;
    assert.throws(() => attachLiquid(asElement(element), "button", { pattern }), {
      name: "RangeError",
      message: /riple.*ripple/,
    });
    assert.equal(element.children.length, 0);
  });
});

test("中身を表示できない要素には，囲む要素に付けるよう知らせる", () => {
  withDom(() => {
    const element = Object.assign(createMockElement(280, 40), { tagName: "INPUT" });
    const warnings = collectWarnings(() => attachLiquid(asElement(element), "text-field").dispose());
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /<input>.*囲む要素/);
  });
});

test("autoBind を false にすると，どのパターンも操作を受け取らない", () => {
  withDom(() => {
    for (const { design } of listLiquidDesigns()) {
      const element = createMockElement(280, 120);
      collectWarnings(() => {
        const liquid = attachLiquid(asElement(element), design, { autoBind: false });
        assert.equal(element.listenerCount(OPERATIONS), 0, design);
        liquid.dispose();
      });
    }
  });
});

test("attachLiquidAll：属性の値を読み，1つが失敗しても報告して残りに付ける", () => {
  withDom(() => {
    const elements = [
      createDesignElement({ suminagashi: "modal" }),
      createDesignElement({ suminagashi: "button", suminagashiPattern: "riple" }),
      createDesignElement({ suminagashi: "kpi-stat-card", suminagashiValues: "1, x" }),
      createDesignElement({ suminagashi: " " }),
      createDesignElement({
        suminagashi: "kpi-stat-card",
        suminagashiValues: "10, 30",
        suminagashiMax: "40",
      }),
    ];
    reportedErrors.length = 0;
    const root = { querySelectorAll: () => elements } as unknown as ParentNode;
    const { attachments, dispose } = attachLiquidAll(root);
    assert.deepEqual(attachments.map(({ pattern }) => pattern), ["blot", "weir"]);
    assert.deepEqual((attachments[1]!.instance as Weir).getSnapshot().values, [0.25, 0.75]);
    const messages = reportedErrors.map((error) => (error as Error).message);
    assert.equal(messages.length, 2);
    assert.match(messages[0]!, /button.*riple/);
    assert.match(messages[1]!, /kpi-stat-card.*values/);
    dispose();
    dispose();
    for (const element of elements) {
      assert.equal(element.listenerCount() + element.children.length, 0);
    }
  });
});

test("吹き出しの型は，trigger でも値でも clear でも，途中の形を通って開閉する", () => {
  withDom(() => {
    const liquid = attachLiquid(asElement(createMockElement(280, 120)), "tooltip");
    const plume = liquid.instance as Plume;
    const expectMoving = (operate: () => void, goal: number): void => {
      operate();
      advanceFrame();
      advanceFrame();
      assert.ok(plume.progress > 0 && plume.progress < 1, `途中の割合: ${plume.progress}`);
      runUntilIdle();
      assert.equal(plume.progress, goal);
    };
    expectMoving(() => liquid.trigger(), 1);
    expectMoving(() => liquid.clear(), 0);
    expectMoving(() => liquid.update({ value: 1 }), 1);
    expectMoving(() => liquid.trigger(0), 0);
    liquid.dispose();

    const opened = attachLiquid(asElement(createMockElement(280, 120)), "tooltip", { value: 1 });
    assert.equal((opened.instance as Plume).progress, 1, "最初の状態には，動かさずに合わせる");
    opened.dispose();
  });
});

test("割合の比較は，負の値や数値でない値を0とみなし，例外を出さない", () => {
  withDom(() => {
    const element = asElement(createMockElement(280, 120));
    const liquid = attachLiquid(element, "stacked-bar", { values: [-5, 10, 30] });
    const tide = liquid.instance as Tide;
    runUntilIdle();
    assert.deepEqual(tide.shares, [0, 0.25, 0.75]);
    liquid.update({ values: [Number.NaN, 1] });
    runUntilIdle();
    assert.deepEqual(tide.shares, [0, 1]);
    liquid.update({ values: [Number.POSITIVE_INFINITY, 2] });
    runUntilIdle();
    assert.deepEqual(tide.shares, [0, 1]);
    liquid.dispose();
  });
});

test("雫の型は，最初に渡した値の位置にも落とし，入力中の型では点を出すかどうかになる", () => {
  withDom(() => {
    const badge = attachLiquid(asElement(createMockElement(280, 120)), "badge", { value: 0.3 });
    const count = (): number => (badge.instance as Drip).getSnapshot().activeDrops;
    assert.equal(count(), 1);
    badge.update({ value: 0.6 });
    assert.equal(count(), 2);
    badge.clear();
    assert.equal(count(), 0);
    badge.dispose();

    const element = asElement(createMockElement(280, 120));
    const typing = attachLiquid(element, "badge", { style: "typing", value: 1 });
    const read = (): readonly unknown[] => {
      const snapshot = (typing.instance as Drip).getSnapshot();
      return [snapshot.typing, snapshot.activeDrops];
    };
    assert.deepEqual(read(), [true, 0]);
    typing.trigger(0);
    assert.deepEqual(read(), [false, 0]);
    typing.clear();
    assert.deepEqual(read(), [true, 0]);
    typing.update({ value: 0 });
    assert.deepEqual(read(), [false, 0]);
    typing.trigger();
    assert.deepEqual(read(), [true, 0]);
    typing.dispose();
  });
});

test("照明の型は，項目があとから届いても，先に渡した番号の項目に注目する", () => {
  withDom(() => {
    const steps = [10, 20, 30].map((width) =>
      asElement(Object.assign(createMockElement(width, 20), { isConnected: true })),
    );
    const element = createMockElement(280, 120);
    const liquid = attachLiquid(asElement(element), "onboarding-walkthrough", { value: 2 });
    const readWidth = (): number => {
      runUntilIdle();
      return (liquid.instance as Well).getSnapshot().rect.width;
    };
    const padding = 20;
    liquid.update({ items: steps });
    assert.equal(readWidth(), 30 + padding);
    // 操作で進めた位置は，項目を渡し直しても保つ．
    liquid.update({ value: 0 });
    element.emit("click");
    assert.equal(readWidth(), 20 + padding);
    liquid.update({ items: [...steps] });
    assert.equal(readWidth(), 20 + padding);
    liquid.dispose();
  });
});

test("max が有限の数でなければ，既定の1を満杯とみなす", () => {
  withDom(() => {
    for (const max of [Number.POSITIVE_INFINITY, Number.NaN, 0, -5]) {
      const element = asElement(createMockElement(280, 120));
      const liquid = attachLiquid(element, "modal", { pattern: "crest", value: 1, max });
      const { peak } = (liquid.instance as Crest).getSnapshot();
      runUntilIdle();
      assert.ok((liquid.instance as Crest).getSnapshot().peak > 0.9, `max ${max}: ${peak}`);
      liquid.dispose();
    }
  });
});

test("選択の印は，範囲の外の番号では端の項目に，数値でない番号では選ばれている項目に合わせる", () => {
  withDom(() => {
    const items = createItems(3);
    Object.assign(items[1]!, { matches: () => true });
    const element = asElement(createMockElement(280, 120));
    const liquid = attachLiquid(element, "tabs", { pattern: "flow", items, value: 99 });
    const readIndex = (): number => items.indexOf((liquid.instance as Flow).activeElement!);
    assert.equal(readIndex(), 2);
    for (const [value, expected] of [[-1, 0], [1.6, 2], [Number.NaN, 1]] as const) {
      liquid.update({ value });
      assert.equal(readIndex(), expected, `value: ${value}`);
    }
    liquid.dispose();
  });
});

test("values のあとに value だけを渡すと，その値に替わり，空の values では消える", () => {
  withDom(() => {
    const attach = (pattern: LiquidPatternName) =>
      attachLiquid(asElement(createMockElement(280, 120)), "modal", { pattern, values: [1, 3] });
    const weir = attach("weir");
    const readWeir = (): readonly number[] => {
      runUntilIdle();
      return (weir.instance as Weir).getSnapshot().values;
    };
    for (const values of [[], [2, 4]]) {
      weir.update({ values });
      assert.equal(readWeir().length, values.length);
      weir.update({ value: 0.5 });
      assert.deepEqual(readWeir(), [0.5]);
    }
    // 両方を渡したときは，values が優先する．
    weir.update({ value: 0.5, values: [] });
    assert.deepEqual(readWeir(), []);
    weir.dispose();

    const tide = attach("tide");
    tide.update({ values: [] });
    tide.update({ value: 0.25 });
    runUntilIdle();
    assert.deepEqual((tide.instance as Tide).shares, [0.25, 0.75]);
    tide.dispose();

    const crest = attach("crest");
    crest.update({ values: [] });
    crest.update({ value: 1 });
    runUntilIdle();
    assert.ok((crest.instance as Crest).getSnapshot().peak > 0.9);
    crest.dispose();
  });
});

test("黒塗りは，ポインタを重ねている間だけ外れ，ほかの塗りは重ねている間だけ付く", () => {
  withDom(() => {
    const cases = [
      { style: "redact", value: 1, hovered: 0, left: 1 },
      { style: "redact", value: undefined, hovered: 0, left: 0 },
      { style: "marker", value: undefined, hovered: 1, left: 0 },
    ];
    for (const { style, value, hovered, left } of cases) {
      const element = createMockElement(280, 120);
      const liquid = attachLiquid(asElement(element), "modal", { pattern: "bleed", style, value });
      const readAfter = (type: string): number => {
        element.emit(type);
        runUntilIdle();
        return (liquid.instance as Bleed).getSnapshot().progress;
      };
      assert.equal(readAfter("pointerenter"), hovered, `${style} ${value}`);
      assert.equal(readAfter("pointerleave"), left, `${style} ${value}`);
      liquid.dispose();
    }
  });
});

test("空の属性や空のセレクタは，省いたときと同じに扱う", () => {
  withDom(() => {
    const element = createDesignElement({
      suminagashi: "kpi-stat-card",
      suminagashiPattern: "",
      suminagashiStyle: " ",
      suminagashiFill: "",
      suminagashiItems: "",
      suminagashiValue: "",
      suminagashiValues: "",
      suminagashiMax: "",
    });
    element.querySelectorAll = (selector) => {
      assert.notEqual(selector, "", "空のセレクタで探しています");
      return [];
    };
    reportedErrors.length = 0;
    const root = { querySelectorAll: () => [element] } as unknown as ParentNode;
    const { attachments, dispose } = attachLiquidAll(root);
    assert.deepEqual(reportedErrors, []);
    assert.equal(attachments[0]!.pattern, "weir");
    assert.deepEqual((attachments[0]!.instance as Weir).getSnapshot().values, []);
    attachments[0]!.update({ items: "" });
    dispose();
  });
});

test("attachLiquidAll：画面のない環境では，探す範囲を省いても何もせずに終わる", () => {
  assert.equal(typeof document, "undefined");
  const { attachments, dispose } = attachLiquidAll();
  assert.deepEqual(attachments, []);
  dispose();
});

test("ドックは，項目がない間はポインタで動かず，点の数の上限を超えても位置がずれない", () => {
  withDom(() => {
    const element = createMockElement(280, 120);
    let liquid!: ReturnType<typeof attachLiquid>;
    collectWarnings(() => {
      liquid = attachLiquid(asElement(element), "dock-magnifier");
    });
    const lens = liquid.instance as Lens;
    runUntilIdle();
    element.emit("pointermove", { clientX: 140, clientY: 60 });
    assert.equal(countPendingFrames(), 0, "見えない点のためにループが動いています");

    liquid.update({ items: createItems(100) });
    element.emit("pointermove", { clientX: 280, clientY: 60 });
    runUntilIdle();
    const { count, focus } = lens.getSnapshot();
    assert.equal(focus, count - 1, "右端にある点を拡大していません");
    liquid.dispose();
  });
});

test("値を省いた trigger は，データを変えずに1回だけ動かし，データがなければ何も動かさない", () => {
  withDom(() => {
    const attach = (pattern: LiquidPatternName, options: object = {}) =>
      attachLiquid(asElement(createMockElement(280, 120)), "modal", { pattern, ...options });

    const weir = attach("weir", { values: [1, 2, 4] });
    const readWeir = (): readonly number[] => (weir.instance as Weir).getSnapshot().values;
    weir.trigger();
    for (let frame = 0; frame < 4; frame++) {
      advanceFrame();
    }
    assert.ok(readWeir()[2]! < 0.97 && readWeir()[2]! > 0.5, `揺れ: ${readWeir()}`);
    runUntilIdle();
    assert.deepEqual(readWeir(), [0.25, 0.5, 1]);
    weir.dispose();

    const crest = attach("crest", { value: 1 });
    const readPeak = (): number => (crest.instance as Crest).getSnapshot().peak;
    runUntilIdle();
    const peak = readPeak();
    crest.trigger();
    advanceFrame();
    assert.ok(readPeak() < peak * 0.97 && readPeak() > 0, `揺れ: ${readPeak()} / ${peak}`);
    runUntilIdle();
    assert.equal(readPeak(), peak);
    crest.dispose();

    for (const pattern of ["weir", "tide"] as const) {
      const empty = attach(pattern);
      runUntilIdle();
      empty.trigger();
      assert.equal(countPendingFrames(), 0, `${pattern}: 見えないのに動いています`);
      empty.dispose();
    }

    const wake = attach("wake");
    wake.trigger();
    advanceFrame();
    advanceFrame();
    assert.equal((wake.instance as Wake).isActive, true);
    runUntilIdle();
    assert.equal((wake.instance as Wake).isActive, false, "航跡が残っています");
    for (const stop of [() => wake.clear(), () => wake.dispose()]) {
      wake.trigger();
      advanceFrame();
      stop();
      assert.equal(countPendingFrames(), 0, "止めたあとも動いています");
    }
  });
});

test("操作の受け取りに失敗したら，Canvasを残さずに原因を伝える", () => {
  withDom(() => {
    const element = createMockElement(280, 120);
    const addEventListener = element.addEventListener;
    element.addEventListener = (type, listener, options) => {
      if (type === "click") {
        throw new Error("受け取れません");
      }
      addEventListener(type, listener, options);
    };
    assert.throws(() => attachLiquid(asElement(element), "modal"), /受け取れません/);
    assert.equal(element.children.length, 0);
    assert.equal(element.listenerCount(), 0);
    assert.equal(countPendingFrames(), 0);
  });
});
