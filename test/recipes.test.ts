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
import type { Weir } from "../src/weir/index.js";
import { reportedErrors, runUntilIdle } from "./fakeBrowser.js";
import { asElement, createMockElement, withDom, type MockElement } from "./_extendedDomMock.js";

const UILEARN_COUNT = 300;
// UIサンプルの25カテゴリのうち，2つはUIlearnと同じ名前なので，そちらの対応を使う．
const UISAMPLE_COUNT = 23;
const PATTERN_COUNT = 21;
const OPERATIONS = ["click", "input", "focusin", "pointerdown", "pointerenter", "pointermove"];
const ITEM_PATTERNS: readonly LiquidPatternName[] = ["fluid", "flow", "bridge", "lens"];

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
