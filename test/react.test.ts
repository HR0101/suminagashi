import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, useRef, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import {
  useBead,
  useBridge,
  useBrim,
  useDrag,
  useFlow,
  useFluid,
  useFluidShape,
  useMotion,
  usePlume,
  useRipple,
  useSplash,
  useSwell,
  useSwirl,
  useTide,
  useVeil,
  useWake,
} from "../src/react/index.js";

test("サーバー側では，画面がなくても失敗や警告なしでHTMLを出力する", () => {
  const warnings: unknown[] = [];
  const original = console.error;
  console.error = (...values: unknown[]) => warnings.push(values);
  function Card(): ReactElement {
    const stage = useRef<HTMLDivElement>(null);
    const ref = useRef<HTMLDivElement>(null);
    const fluid = useFluid(stage, { mergeDistance: 20 });
    useMotion(ref, { x: 20 });
    useDrag(ref, { bounds: stage });
    useFluidShape(fluid, ref);
    useFlow(stage, ref);
    useRipple(ref);
    useVeil(stage, 0.25, { edge: "bottom" });
    useTide(stage, [3, 2], { colors: ["red", "blue"] });
    useSwirl(ref, { style: "ring" });
    useBead(ref, 0.5, { style: "toggle" });
    useWake(stage, { style: "trail" });
    useBrim(ref, { trigger: "both" });
    usePlume(stage, false, { panel: ref, anchor: ref });
    useBridge(stage, { steps: [ref], step: 0, edges: [{ from: ref, to: stage }] });
    useSwell(stage, { style: "divider", source: stage });
    useSplash(ref, { style: "burst" });
    return createElement("div", { ref: stage }, createElement("div", { ref }, "墨"));
  }
  try {
    assert.equal(renderToString(createElement(Card)), "<div><div>墨</div></div>");
  } finally {
    console.error = original;
  }
  assert.deepEqual(warnings, []);
});
