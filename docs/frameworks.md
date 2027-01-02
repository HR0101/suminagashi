# フレームワーク連携ガイド

`suminagashi` はフレームワークに依存しない設計です．ここでは React・Vue・Svelte・OffscreenCanvas で安全に使うためのレシピをまとめます．

## React（StrictMode 対応）

公式アダプタ `suminagashi/react` のフックは，StrictMode の二重マウントや再レンダリング時の競合を避けてクリーンアップを自動実行します．

```tsx
import { useRef, useState } from "react";
import { useDrag, useFluid, useFluidShape, useMotion } from "suminagashi/react";

export function Stage() {
  const stage = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  const fluid = useFluid(stage, { mergeDistance: 24 });
  useFluidShape(fluid, card);
  useDrag(card, { bounds: stage, handle: ".card-header" });
  useMotion(card, { x: isOpen ? 160 : 0 });

  return (
    <div ref={stage}>
      <div ref={card}>
        <div className="card-header">ここをドラッグ</div>
        <button onClick={() => setIsOpen((open) => !open)}>切替</button>
      </div>
    </div>
  );
}
```

注意点として，1 つの要素に複数の `useMotion` を同時に適用すると `configure()` が上書きし合うため，要素ごとに 1 つの `useMotion` にまとめてください．

また，各 UI パターン用のフックも StrictMode 対応済みです．

- インタラクション／単体表現：`useFlow(containerRef, activeRef, options)`・`useRipple(ref, options)`・`useVeil(ref, progress, options)`・`useTide(ref, values, options)`
- ローダー／入力／航跡／輪郭：`useSwirl(ref, options)`・`useBead(ref, value, options)`・`useWake(ref, options)`・`useBrim(ref, options)`・`useSplash(ref, options)`
- 複合・要素間・スクロール連動：`usePlume(ref, isOpen, options)`（`panel`/`anchor` に ref 許容）・`useBridge(ref, options)`（`steps`/`edges` に ref 許容）・`useSwell(ref, options)`（`source` に ref 許容）
- 墨の表現：`useBleed(ref, options)`（`target` に ref 許容）・`useBlot(ref, options)`・`useCrest(ref, options)`・`useSeam(ref, options)`・`useWell(ref, options)`（`target` に ref 許容）・`useLens(ref, options)`・`useWeir(ref, options)`・`useDrip(ref, options)`
- 名前で選ぶ表現：`useLiquid(ref, design, options)`（`items` に ref の配列も許容）

`usePlume` と `useBridge` は初回マウント時にそれぞれ `open`・`steps`/`step`/`edges` に応じて即座に配置され，以降の再レンダリングで値や対象要素が変わったときだけばねアニメーションで追従します．`useSwell` も `progress` の変更を検出して `to(progress)` へ滑らかに同期し，`source` の ref があとから決まったり替わったりしても，新しい対象に合わせます．

墨の表現と `useLiquid` も，`progress`・`ratio`・`values` などの値が変わると続けて動きます．音量のように細かく変わる値を描く `useCrest` と，1回ごとに落とす `useDrip` は，再レンダリングを避けるため，戻り値の `current` から `setValues(values)` や `drop()` を呼んで動かします．

## Vue 3

`onMounted` で初期化し，`onUnmounted` で必ず破棄します．`enableDrag` は `motion.dispose()` に連動して自動解除されます．

```ts
import { onMounted, onUnmounted, ref } from "vue";
import { animate, enableDrag, type Motion } from "suminagashi";

const cardRef = ref<HTMLElement | null>(null);
let motion: Motion | undefined;

onMounted(() => {
  if (!cardRef.value) return;
  motion = animate(cardRef.value);
  enableDrag(motion);
});

onUnmounted(() => {
  motion?.dispose();
});
```

## Svelte

アクション関数（`use:`）を使うとマウントとアンマウントに自然に対応できます．

```ts
import { animate, enableDrag, type DragOptions } from "suminagashi";

export function draggable(node: HTMLElement, options: DragOptions = {}) {
  const motion = animate(node);
  const drag = enableDrag(motion, options);
  return {
    update(next: DragOptions) {
      drag.configure(next);
    },
    destroy() {
      motion.dispose();
    },
  };
}
```

## OffscreenCanvas / Web Worker

DOM を介さない `FluidSurface` は `OffscreenCanvas` にも描画できます．

```ts
import { FluidSurface } from "suminagashi/fluid";

const offscreen = new OffscreenCanvas(600, 400);
const surface = new FluidSurface(offscreen, { mergeDistance: 24, cellSize: 6 });
surface.resize(600, 400, 1);
surface.addShape({ centerX: 200, centerY: 200, halfWidth: 40, halfHeight: 40, radius: 40, blend: 1 });
surface.draw();
```
