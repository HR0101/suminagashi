# suminagashi

ばね物理による追従と，液体のような融合を扱う，TypeScript用のUIアニメーションライブラリです．名前は，水面に墨を流して模様を写し取る日本の技法「墨流し」から付けました．

現在は開発中です．npmには公開していません．APIは今後変わります．

## 試す

```bash
npm install
```

```bash
npm run dev
```

表示されたアドレスを開くと，カード，丸いボタン，メニューが融合するデモを操作できます．

## 要素を動かす

```ts
import { animate } from "suminagashi";

const card = animate(element, { response: 0.4, dampingRatio: 0.8 });
card.to({ x: 200, scale: 1.1 });
```

`response` は動きの速さ（秒），`dampingRatio` は弾みにくさです（1で弾まなくなります）．動いている途中で `to` を呼ぶと，今の速度を保ったまま新しい目標へ向かいます．

1回だけ別のばねで動かすには，`card.to({ x: 0 }, { spring: { response: 0.2 } })` のように指定します．省いた項目は `animate` で指定した値を使います．

表1：`animate` が返す値の主な機能

| 名前 | 内容 |
| --- | --- |
| `to(values, options)` | 目標へ動かします．`x`，`y`（px），`scale`，`scaleX`，`scaleY`，`rotate`（度），`opacity` を指定できます．`options.signal` で `AbortSignal` による中断も可能です．`HTMLElement` と `SVGElement` に対応します |
| `set(values)` | 動きを伴わずに値を変えます |
| `stop()` | 今の位置で止めます |
| `get(name)`，`getVelocity(name)`，`getTarget(name)` | 今の値，速度，向かっている目標を返します |
| `setHeld(isHeld)` | ドラッグなど外から位置を保持している間，静止扱いしないよう伝えます |
| `configure(options)` | ばねの設定や `respectReducedMotion` をあとから変えます |
| `onUpdate(listener)` | 動いている間，フレームごとに `deltaSeconds` 付きで呼ばれます |
| `onStart(listener)`，`onComplete(listener)`，`onDispose(listener)` | 動作開始・静止完了・破棄のタイミングで呼ばれます |
| `settled()` | 静止すると `true`，その前に破棄されると `false` で解決する Promise を返します |
| `dispose()` | 動きを止め，要素のスタイルを元に戻します |

要素の `transform` はライブラリが上書きします．CSSで `transform` を使っている要素は，内側か外側に要素を1つ足して分けてください．

OSの「視差効果を減らす」設定が有効な場合，移動は省かれ，不透明度だけが変化します．`respectReducedMotion: false` を指定すると要素ごとに無効化できます．

## ドラッグできるようにする

```ts
import { animate, enableDrag } from "suminagashi";

enableDrag(animate(element), {
  bounds: container,
  snapTo: [{ x: 0, y: 0 }, { x: 320, y: 0 }],
});
```

指に1対1で追従し，離すと速度を引き継いで滑ります．

表2：`enableDrag` の主な設定

| 名前 | 内容 |
| --- | --- |
| `axis` | `"x"` か `"y"` を指定すると，その向きだけに動きます |
| `bounds` | 動かせる範囲です．要素か，`left` などの数値，またはそれらを返す関数で指定します |
| `overdrag` | 範囲を越えて引ける最大の距離です（既定は90px） |
| `glide` | 離したあとに滑る長さです（既定は0.25秒，0で滑りません） |
| `snapTo` | 離したあとに収まる位置です．候補の一覧か，位置を返す関数を指定します |
| `releaseSpring` | 収まる位置や端へ戻るときのばね設定です |
| `handle`，`ignore` | ドラッグを開始できる要素／セレクタと，開始しないセレクタです（Shadow DOM 対応） |
| `onStart`，`onMove`，`onEnd`，`onCancel` | ドラッグ開始・移動中・終了・打ち切り（`pointercancel` 等）のコールバックです |

戻り値の `Drag` は `isDragging`・`configure(options)`・`cancel()`・`setEnabled(enabled)`・`dispose()` を持ちます．同一 `Motion` への二重登録は自動で置き換えられ，`motion.dispose()` に連動して解除されます．

## 低レベルAPI（ばね値・描画ループ・視差効果）

表3：`suminagashi` が公開している補助API

| 名前 | 内容 |
| --- | --- |
| `SpringValue` | DOMに依存しない単一数値のばね計算です．`current`・`velocity`・`target`・`step(dt)`・`drive(onUpdate)` を持ちます |
| `DEFAULT_SPRING`，`SPRING_PRESETS` | 既定のばね設定と用途別プリセット（`default`/`snappy`/`gentle`/`bouncy`/`stiff`/`smooth`）です |
| `fromPhysicalSpring`，`toPhysicalSpring` | `stiffness`/`damping`/`mass` と `response`/`dampingRatio` を相互変換します |
| `VelocityTracker` | 直近の位置履歴から速度（px/秒）を求めるヘルパーです（240Hz 入力対応） |
| `startTask(task, phase)`，`stopTask(task)` | 全体で1つだけ動く共有描画ループへ処理（`"update"` または `"render"`）を登録・解除します |
| `isLoopRunning()` | 共有描画ループが動作中かどうかを返します |
| `prefersReducedMotion()` | OSの「視差効果を減らす」設定が有効かどうかを返します |
| `onReducedMotionChange(listener)` | OSの「視差効果を減らす」設定変更を購読し，解除関数を返します |

## 液体のように融合させる

```ts
import { animate } from "suminagashi";
import { createFluid } from "suminagashi/fluid";

const fluid = createFluid(container, { mergeDistance: 24, fill: "#14181c" });
fluid.add(card);
fluid.add(button);

animate(button).to({ x: 120 }); // 液体も同じフレームで付いていく
```

`container` の背面にCanvasを1枚置き，登録した要素の形を液体として描きます．文字や操作は通常のDOMのままです．液体が見えるように，登録する要素の背景は透明にしてください．位置，大きさ，角の丸みは要素から読み取ります．

表4：`createFluid` の設定

| 名前 | 内容 |
| --- | --- |
| `mergeDistance` | この間隔（px）より近づくとつながります（既定は24） |
| `stretch` | つながる間隔の何倍まで伸びてからちぎれるかです（既定は2.8） |
| `fill` | 液体の色です（文字列・`CanvasGradient`・`CanvasPattern`） |
| `blendRange` | 混ぜ合わせる幅（px）です．省くと `mergeDistance` の 1.5 倍を使います |
| `holdSeconds` | 離れたままの糸が切れるまでの時間（秒）です（既定は `0.7`） |
| `maxPixelRatio` | 描画解像度の最大画素倍率です（既定は `2`） |
| `renderPath` | 輪郭パス構築後のカスタム描画フックです |
| `onMerge`，`onTear` | 2つの図形が新しくつながったとき／切れたときのコールバックです |
| `cellSize` | 輪郭を求める格子の幅（px）です（既定は6）．小さいほど細い部分を拾えますが，計算が増えます |
| `respectReducedMotion` | OSの「視差効果を減らす」設定に従い，糸の伸縮を省くかどうかです（既定は `true`） |

表5：`createFluid` が返す値の機能

| 名前 | 内容 |
| --- | --- |
| `add(element, options)` | 要素を加えます．`radius` で角の丸みを，`bondTo` で糸を結ぶ相手を指定できます |
| `remove(element)`，`clear()`，`has(element)` | 要素の削除・全消去・登録確認を行います |
| `bond(a, b)`，`unbond(a, b)`，`isBonded(a, b)` | 2つの要素の結合を動的に追加・解除・確認します |
| `configure(options)` | 表4の設定をあとから変えます |
| `refresh()` | 位置を測り直します．大きさを変えずに配置だけを変えたときに呼びます |
| `dispose()` | 液体を消し，`container` のスタイルを元に戻します |

低レベル出力として `FluidSurface`（`OffscreenCanvas` 対応・`group` による自動結合分離対応）・`traceContour`・`sampleField`・`createStrand`・`prepareStrand` も `suminagashi/fluid` から利用できます．

次の制限があります．

- `rotate` は液体の形に反映されません．
- 液体は `container` の内側にだけ描かれます．
- 液体は1色で塗るため，要素ごとの色や `backdrop-filter` とは併用できません．

## 競り合う境界線を描く

```ts
import { createTide } from "suminagashi/tide";

const tide = createTide(container, { colors: ["#c73e2b", "#1f4b73"], values: [1204, 1187] });
tide.to([1234, 1187]); // 票数を渡すと，境界線が波打ちながら動く
tide.push(0); // 1番目の勢力の側から押して波を立てる
```

投票の競り合いのように，勢力の境目を液体の境界線として描きます．波打っている間も，塗る面積は割合と一致します．優勢な側が変わらない限り，途中で逆転して見えることはありません．3つ以上の勢力や，`axis: "y"` を指定した水位の表示にも使えます．

表6：`createTide` の設定と機能

| 名前 | 内容 |
| --- | --- |
| `colors`，`values` | 勢力ごとの色と量です．量は票数でも比率でもかまいません |
| `axis` | 勢力を並べる向きです．`"x"`（既定）か `"y"` を指定します |
| `sway` | 揺らし続ける強さ（0〜1）です．既定は0で，0より大きいと見えている間は描画が続きます |
| `to(values)`，`set(values)` | 割合を変えます．`set` は動きを伴いません |
| `push(index, { strength, place })` | 割合を変えずに波を立てます |
| `configure(settings)` | 色と `sway` をあとから変えます |
| `shares`，`onUpdate(listener)` | 表示中の割合です．動いている途中は，実際の得票率と異なります |
| `dispose()` | 境界線を消し，`container` のスタイルを元に戻します |

## Reactで使う

```tsx
import { useRef, useState } from "react";
import { useDrag, useFluid, useFluidShape, useMotion } from "suminagashi/react";

function Stage() {
  const stage = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  const fluid = useFluid(stage, { mergeDistance: 24 });
  useFluidShape(fluid, card);
  useFluidShape(fluid, button);
  useDrag(card, { bounds: stage });
  useMotion(button, { x: isOpen ? 120 : 0 });

  return (
    <div ref={stage}>
      <div ref={card}>カード</div>
      <button ref={button} onClick={() => setIsOpen(!isOpen)}>開く</button>
    </div>
  );
}
```

動きは要素に直接書き込むため，アニメーション中に再レンダリングは起こりません．

表7：フックの一覧

| 名前 | 内容 |
| --- | --- |
| `useMotion(ref, values, options)` | `values` へ動かします．最初の表示では動かさず，変わった値だけを動かします |
| `useDrag(ref, options)` | ドラッグできるようにします．`bounds` には ref も渡せます |
| `useFluid(ref, options)` | ref が指す要素の背面に液体を描きます |
| `useTide(ref, values, options)` | ref が指す要素の背面に境界線を描きます．戻り値の `current` から `push` を呼べます |
| `useFluidShape(fluid, ref, options)` | 要素を液体に加えます．`bondTo` には ref の一覧を渡します |

Vue 3・Svelte・OffscreenCanvas での利用レシピは [docs/frameworks.md](docs/frameworks.md) を参照してください．

## 設計方針と対象外（Non-goals）

`suminagashi` は，依存ゼロ・軽量・割り込み可能なばね物理と，墨流しのような液体融合表現に特化します．軽量さと設計の一貫性を保つため，次は対象外とします．

- 汎用タイムライン・キーフレーム・CSSイージング・スクロールスクラブ
- 任意CSSプロパティ補間・レイアウト（FLIP）エンジン
- 汎用マルチタッチ・複合ジェスチャー認識フレームワーク
- 汎用剛体物理エンジン・粒子流体・WebGL 3D レンダラ
- レガシーブラウザおよび CommonJS への過度な後方互換

## 対応環境

- ブラウザ：ES2022・ESM をサポートするモダンブラウザ
- 開発・テスト実行：Node.js 20 以上

## 構成

表8：フォルダと役割

| 場所 | 役割 |
| --- | --- |
| `src/core` | ばねの計算，要素の動き，ドラッグ，全体で1つだけ動く描画ループ |
| `src/fluid` | 図形の融合，液体の糸，輪郭の抽出，Canvasへの描画，`animate` との連携 |
| `src/tide` | 勢力の境目を描く，液体の境界線 |
| `src/react` | React用のフック |
| `demo` | 手元で操作できるデモ |
| `bench` | 実際のChromeで負荷を測るページ |

## 開発用のコマンド

表9：コマンド

| コマンド | 内容 |
| --- | --- |
| `npm run check` | 型検査・単体テスト・ビルド・配布物検証を一括実行 |
| `npm test` | 計算，要素の動き，ドラッグ，停止後にループが残らないことの確認 |
| `npm run test:browser` | 液体の位置とReactの動作の，実際のChromeでの確認（Google Chromeが必要） |
| `npm run typecheck` | 型検査（`tsconfig.json` と `tsconfig.build.json`） |
| `npm run build` | 型検査後に配布用ファイルを作成し，圧縮後サイズと予算を確認 |
| `npm run verify:dist` | `dist/` の公開エントリと主要シンボル解決の確認 |
| `npm run bench` | 負荷の計測（Google Chromeが必要） |
| `npm run bench:safari` | Safariでの負荷の計測（計測中はSafariのウィンドウを表示しておく） |
