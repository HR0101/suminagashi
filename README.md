# suminagashi

ばね物理による追従と，液体のような融合を扱う，TypeScript用のUIアニメーションライブラリです．名前は，水面に墨を流して模様を写し取る日本の技法「墨流し」から付けました．

現在は開発中です．npmには公開していません．APIは今後変わります．

## UI に合わせた液体パターンの選び方

表1：suminagashi が提供する 21 種類の液体表現パターン

| パターン | 入口 | 向いている UI |
| --- | --- | --- |
| **Fluid（融合）** | `suminagashi/fluid` | FAB＋展開メニュー，ドラッグ可能なカードやボタンの合体・分離 |
| **Flow（流れ）** | `suminagashi/flow` | タブバー，セグメントコントロール，ナビゲーションの選択インジケータ |
| **Ripple（波紋）** | `suminagashi/ripple` | ボタン・カード・リスト項目のタップ／クリック／長押しフィードバック |
| **Veil（幕・辺）** | `suminagashi/veil` | pull-to-refresh，スワイプドロワー，シート端のオーバースクロール，画面遷移カーテン |
| **Tide（潮目）** | `suminagashi/tide` | 投票や進捗の競り合い，水位計，複数比率の液体ゲージ |
| **Swirl（渦・脈動）** | `suminagashi/swirl` | スピナー，進捗リング，AI 待機オーブ，スケルトンシマー |
| **Bead（水玉・軌道）** | `suminagashi/bead` | トグルスイッチ，スライダー，1D 進捗バー（つまみとメニスカス） |
| **Wake（航跡）** | `suminagashi/wake` | ポインタ追従リボン，マグネットスポット，ホバー背景追従 |
| **Brim（縁・輪郭）** | `suminagashi/brim` | 入力欄やカードの角丸に沿うフォーカスリング，ホバー発光，完了パルス |
| **Plume（吹き出し・湧き出し）** | `suminagashi/plume` | ツールチップ，ポップオーバー，ドロップダウン，吹き出し付きオーバーレイ |
| **Bridge（液橋・接続）** | `suminagashi/bridge` | ステッパー，ウィザード，タイムライン，ノードグラフ間の流体接続 |
| **Swell（うねり・境界波）** | `suminagashi/swell` | スクロール連動の波形区切り，読書進捗メニスカス，マーブル背景，両端オーバースクロール |
| **Splash（飛沫・着水）** | `suminagashi/splash` | いいね／達成の粘性飛沫，コンテナ外への余白飛び散り，Drag & Drop 吸引着水 |
| **Bleed（滲み・線）** | `suminagashi/bleed` | 文章の行に沿うハイライト，下線，打ち消し線，見た目だけの黒塗り |
| **Blot（染み・遷移）** | `suminagashi/blot` | 押した位置から広がる画面やカードの切り替え，背景の染み |
| **Crest（波頭・波形）** | `suminagashi/crest` | 音声の入力レベル，再生中の波形，イコライザ風の棒 |
| **Seam（継ぎ目・境界）** | `suminagashi/seam` | 分割画面や比較スライダーの，引くとたわむ境目 |
| **Well（窪み・照光）** | `suminagashi/well` | 操作案内で対象だけを残して暗くする照明，選択中の要素の後ろの窪み |
| **Lens（拡大・連珠）** | `suminagashi/lens` | カルーセルやページの位置を示す点，ドックの拡大 |
| **Weir（堰・計量）** | `suminagashi/weir` | 小さな棒グラフ，折れ線，円弧のゲージ |
| **Drip（滴り・輪跡）** | `suminagashi/drip` | バッジや通知から落ちる雫，入力中を示す3つの点 |
| **Recipes（名前で選ぶ）** | `suminagashi/recipes` | UIデザインの名前から，上の 21 種類のうち合うものを選んで付けます（[使い方](#名前を指定して付けるrecipes)） |

## 試す

```bash
npm install
```

```bash
npm run dev
```

表示されたアドレスを開くと，カードやボタンが融合するデモに加えて，全 21 種類の液体パターン見本を1ページで操作できます．

## 要素を動かす

```ts
import { animate } from "suminagashi";

const card = animate(element, { response: 0.4, dampingRatio: 0.8 });
card.to({ x: 200, scale: 1.1 });
```

`response` は動きの速さ（秒），`dampingRatio` は弾みにくさです（1で弾まなくなります）．動いている途中で `to` を呼ぶと，今の速度を保ったまま新しい目標へ向かいます．

1回だけ別のばねで動かすには，`card.to({ x: 0 }, { spring: { response: 0.2 } })` のように指定します．省いた項目は `animate` で指定した値を使います．

表2：`animate` が返す値の主な機能

| 名前 | 内容 |
| --- | --- |
| `to(values, options)` | 目標へ動かします．`x`，`y`（px），`scale`，`scaleX`，`scaleY`，`rotate`（度），`opacity` を指定できます．`options.signal` で `AbortSignal` による中断も可能です．`HTMLElement` と `SVGElement` に対応します |
| `set(values)` | 動きを伴わずに値を変えます．`onStart` と `onComplete` は呼ばれません |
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

表3：`enableDrag` の主な設定

| 名前 | 内容 |
| --- | --- |
| `axis` | `"x"` か `"y"` を指定すると，その向きだけに動きます |
| `bounds` | 動かせる範囲です．要素か，`left` などの数値，またはそれらを返す関数で指定します |
| `overdrag` | 範囲を越えて引ける最大の距離です（既定は90px） |
| `glide` | 離したあとに滑る長さです（既定は0.25秒，0で滑りません） |
| `snapTo` | 離したあとに収まる位置です．候補の一覧か，位置を返す関数を指定します |
| `releaseSpring` | 収まる位置や端へ戻るときのばね設定です |
| `handle`，`ignore` | ドラッグを開始できる要素／セレクタと，開始しないセレクタです．動かす要素自身と，その内側だけを調べます（Shadow DOM 対応） |
| `onStart`，`onMove`，`onEnd`，`onCancel` | ドラッグ開始・移動中・終了・打ち切り（`pointercancel` 等）のコールバックです |

戻り値の `Drag` は `isDragging`・`configure(options)`・`cancel()`・`setEnabled(enabled)`・`dispose()` を持ちます．同一 `Motion` への二重登録は自動で置き換えられ，`motion.dispose()` に連動して解除されます．

## 低レベルAPI（ばね値・描画ループ・視差効果）

表4：`suminagashi` が公開している補助API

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

表5：`createFluid` の設定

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

表6：`createFluid` が返す値の機能

| 名前 | 内容 |
| --- | --- |
| `add(element, options)` | 要素を加えます．`radius` で角の丸みを，`bondTo` で糸を結ぶ相手を指定できます |
| `remove(element)`，`clear()`，`has(element)` | 要素の削除・全消去・登録確認を行います |
| `bond(a, b)`，`unbond(a, b)`，`isBonded(a, b)` | 2つの要素の結合を動的に追加・解除・確認します |
| `configure(options)` | 表5の設定をあとから変えます |
| `refresh()` | 位置を測り直します．大きさを変えずに配置だけを変えたときに呼びます |
| `dispose()` | 液体を消し，`container` のスタイルを元に戻します |

低レベル出力として `FluidSurface`（`OffscreenCanvas` 対応・`group` による自動結合分離対応）・`traceContour`・`sampleField`・`createStrand`・`prepareStrand` も `suminagashi/fluid` から利用できます．

次の制限があります．

- `rotate` は液体の形に反映されません．
- 液体は `container` の内側にだけ描かれます．
- 液体は1色で塗るため，要素ごとの色や `backdrop-filter` とは併用できません．

## 選択間を液体でつなぐ（Flow）

```ts
import { createFlow } from "suminagashi/flow";

const flow = createFlow(tabBar, { fill: "#14181c", viscosity: 0.65 });
flow.select(activeTab);
```

先行する液滴と遅れて追従する液滴を融合させることで，タブやナビの選択切り替え時に液体が伸びて合流する表現を作ります．

表7：`createFlow` の主な設定

| 名前 | 内容 |
| --- | --- |
| `fill` | 液体の塗りです（文字列・`CanvasGradient`・`CanvasPattern`） |
| `padding` | 選択要素の周囲に加える余白（px）です（既定は `0`） |
| `radius` | 角の丸み（px）です．省くと選択要素の `border-radius` を使います |
| `viscosity` | 粘り気（0〜1）です（既定は `0.6`）．高いほど後尾が遅れて伸びます |
| `response`，`dampingRatio` | 先行する液滴のばね設定です |
| `select(element, { immediate })` | 移動先の要素を選びます．`null` を渡すと滑らかに消えます |

## 墨滴や波紋で反応する（Ripple）

```ts
import { createRipple } from "suminagashi/ripple";

const ripple = createRipple(button, { style: "ink", fill: "rgba(20, 24, 28, 0.2)" });
```

ボタンやカードを押した場所から，低次の調和振動で揺らぐ有機的な墨滴・波紋・塗りを広げます．

表8：`createRipple` の主な設定

| 名前 | 内容 |
| --- | --- |
| `style` | `"ink"`（広がる墨滴），`"ring"`（広がる輪），`"fill"`（満ちて留まる液体） |
| `trigger` | `"pointerdown"`（既定），`"click"`（キーボード起動対応），`"manual"` |
| `wobble` | 輪郭の有機的なゆらぎの強さ（0〜1，既定は `0.45`） |
| `fill`，`lineWidth` | 塗り／輪の色と，`"ring"` 時の基準線幅（px）です |
| `drop(x, y)`，`fill(x, y)`，`drain()` | 手動で波紋を出す／満たす／引く操作です |

## 辺からたわむ液体の幕を描く（Veil）

```ts
import { createVeil } from "suminagashi/veil";

const veil = createVeil(panel, { edge: "top", fill: "#14181c" });
veil.pull(80, 0.5); // 辺の中央を 80px 引いてたわませる
veil.release();     // 表面張力で波打ちながら戻る
```

コンテナの上下左右（`"top"` / `"bottom"` / `"left"` / `"right"`）から，たわみ・せり出し・波打ちを行う液体膜を描きます．

表9：`createVeil` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `edge` | 液体膜が生える辺（`"top"` / `"bottom"` / `"left"` / `"right"`） |
| `fill`，`tension` | 塗りと表面の張り（0〜1，既定は `0.5`）です |
| `to(progress)`，`set(progress)`，`open()`，`close()` | せり出し割合（0〜1）を動かします／即座に変えます |
| `pull(amountPx, place)`，`release()`，`push(strength, place)` | 辺の一部を引く／離して波打たせる／波を与えます |

## 競り合う境界線を描く

```ts
import { createTide } from "suminagashi/tide";

const tide = createTide(container, { colors: ["#c73e2b", "#1f4b73"], values: [1204, 1187] });
tide.to([1234, 1187]); // 票数を渡すと，境界線が波打ちながら動く
tide.push(0); // 1番目の勢力の側から押して波を立てる
```

投票の競り合いのように，勢力の境目を液体の境界線として描きます．波打っている間も，塗る面積は割合と一致します．優勢な側が変わらない限り，途中で逆転して見えることはありません．3つ以上の勢力や，`axis: "y"` を指定した水位の表示にも使えます．

波の高さは，中心から片側へ境界線の長さの約13%（最大46px）を目安に抑えています．細い帯では波がほとんど見えないため，液体らしく見せるには，境界線の長さを200px以上にしてください．

表10：`createTide` の設定と機能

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

## 渦やオーブで待機を描く（Swirl）

```ts
import { createSwirl } from "suminagashi/swirl";

const swirl = createSwirl(loader, { style: "ring", fill: "#14181c" });
swirl.setProgress(0.65); // 不確定回転から確定リングへシームレスに移行する
```

回転ローダー，呼吸する墨オーブ，波打つスケルトンシマーを背面 Canvas に描きます．画面外（`IntersectionObserver`）や静止状態では共有描画ループを自動停止します．途中で画面外に出た動きは，結果の状態まで進めてから止めます．

表11：`createSwirl` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style` | `"ring"`（既定，回転・進捗リング），`"orb"`（呼吸オーブ），`"shimmer"`（シマー帯） |
| `active`，`progress` | `active` は初期動作状態（既定 `true`），`progress` は `0..1` または `null`（不確定，既定） |
| `fill`，`speed`，`lineWidth`，`radius`，`wobble`，`response` | 塗り，速度倍率（既定 `1`），線幅（既定 `3`），半径，ゆらぎ（`0..1` 既定 `0.45`），応答時間（既定 `0.42`） |
| `start()`，`stop()`，`setProgress(value)`，`pulse(strength?)` | 開始・収束停止・確定進捗と不確定の切替・一時脈動を行います |
| `configure(options)`，`dispose()` | 設定の動的更新と，監視・描画ループ・Canvas の解放を行います |

## 水玉やメニスカスで 1D 状態を描く（Bead）

```ts
import { createBead } from "suminagashi/bead";

const bead = createBead(toggle, { style: "toggle", fill: "#14181c", viscosity: 0.6 });
bead.toggle(); // 先行液滴と追従液滴がメタボール接続で伸びて反転する
```

トグルスイッチのくびれ分離や，1D スライダー・プログレスバーのメニスカス充填を，格子計算なしの解析パスで描きます．

表12：`createBead` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`axis`，`value` | `"toggle"`（既定）か `"track"`，向き `"x"`（既定）／`"y"`，初期値（`0..1` 既定 `0`） |
| `fill`，`trackFill`，`padding`，`showKnob` | 塗り，軌道背景塗り，内側余白（px 既定 `0`），`"track"` 時の先端つまみ表示（既定 `false`） |
| `viscosity`，`response`，`dampingRatio` | 粘り気（`0..1` 既定 `0.6`），先行ばねの応答時間（既定 `0.28`），減衰比（既定 `0.85`） |
| `to(value)`，`set(value)`，`toggle()`，`nudge(strength?)` | 滑らかな移動／即時設定／反転／表面張力振動の付与を行います |
| `configure(settings)`，`onUpdate(listener)`，`dispose()` | 設定変更・現在値購読・解放を行います |

## ポインタの航跡を描く（Wake）

```ts
import { createWake } from "suminagashi/wake";

const wake = createWake(surface, { style: "trail", fill: "rgba(20, 24, 28, 0.18)" });
```

連結ばね鎖によって，カーソルに追従する先細りの墨跡リボン（`"trail"`）や速度方向へ伸び歪むマグネットスポット（`"magnet"`）を描きます．

表13：`createWake` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`trigger` | `"trail"`（既定）／`"magnet"`，入力発火 `"pointer"`（既定）／`"manual"` |
| `fill`，`radius`，`length`，`viscosity` | 塗り，基準半径（px 既定 `18`），鎖の節点数（`2..16` 既定 `8`），粘り気（`0..1` 既定 `0.55`） |
| `response`，`dampingRatio`，`fadeResponse` | 追従応答（既定 `0.16`），減衰比（既定 `0.85`），出現・消滅応答（既定 `0.25`） |
| `move(x, y)`，`leave()`，`clear()` | 手動追従・離脱フェード・即時消去を行います（`isActive` で表示状態を参照） |
| `configure(options)`，`dispose()` | 設定更新と，イベント購読・ループ・Canvas の解放を行います |

## 外周に沿って縁を光らせる（Brim）

```ts
import { createBrim } from "suminagashi/brim";

const brim = createBrim(fieldWrapper, { fill: "#14181c", lineWidth: 2.5, swell: 4 });
brim.pulse(); // 完了やバリデーション通知の波紋を外周全体へ走らせる
```

角丸矩形の外周パラメータに沿って，起点から左右へ回り込むフォーカスリングやポインタ付近で内向きに膨らむホバー発光を描きます．

表14：`createBrim` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `trigger`，`fill`，`lineWidth`，`radius`，`swell` | `"both"`（既定）／`"hover"`／`"focus"`／`"manual"`，塗り，線幅（既定 `2.5`），角丸（省略時は CSS から取得），ホバー膨らみ量（px 既定 `4`） |
| `response`，`dampingRatio`，`respectReducedMotion` | 展開応答（既定 `0.35`），減衰比（既定 `0.82`），視差効果の抑制追従（既定 `true`） |
| `focus(place?)`，`blur()`，`hover(x, y)`，`leave()` | フォーカス・解除・ホバー位置更新・ホバー解除を行います（`isFocused` 参照可） |
| `pulse(strength?, place?)`，`configure(options)`，`dispose()` | 外周への太さパルス・設定更新・解放を行います |

## 吹き出しや湧き出しを重ねる（Plume）

```ts
import { createPlume } from "suminagashi/plume";

const plume = createPlume(stage, { panel: popover, anchor: triggerBtn, style: "callout" });
plume.open();
```

アンカー起点とパネル本体を継ぎ目のない単一閉パスで結び，吹き出し首を維持する `"callout"` と，展開途中でくびれが千切れて独立する `"bud"` を描きます．

表15：`createPlume` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`panel`，`anchor`，`open` | `"callout"`（既定）／`"bud"`，パネル要素または矩形，アンカー（要素・座標・定位置），初期開閉（既定 `false`） |
| `fill`，`padding`，`radius`，`neckWidth`，`tipRadius` | 塗り，余白（既定 `0`），角丸（省略時は `panel` または `12`），首幅（既定 `24`），先端丸み（既定 `4`） |
| `tension`，`wobble`，`response`，`dampingRatio`，`renderPath` | メニスカス広がり（既定 `0.55`），ゆらぎ（既定 `0.35`），応答（既定 `0.38`），減衰比（既定 `0.78`），カスタム描画フック |
| `open(options?)`，`close(options?)`，`toggle()`，`set(isOpen)` | 開閉と即時切替を行います（`isOpen`・`progress`・`onUpdate` 参照可） |
| `setAnchor(anchor)`，`setPanel(panel)`，`pulse(strength?)`，`refresh()`，`configure(settings)`，`dispose()` | 対象の付け替え・表面張力パルス・再計測・設定更新・解放を行います |

## 要素間を毛管液橋でつなぐ（Bridge）

```ts
import { createBridge } from "suminagashi/bridge";

const bridge = createBridge(stepper, { steps: [step1, step2, step3], trackFill: "#e4e9ec" });
bridge.toStep(2); // ステップ間を液橋がカスケード流動して接続する
```

ステッパー／ウィザードの連続ステップやノードグラフの要素間を，両端メニスカスと重力たわみを持つ 3 次ベジェ液管で結びます．

表16：`createBridge` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `steps`，`step`，`edges`，`port` | 連続ステップ要素列，初期ステップ（既定 `0`），個別エッジ定義配列，接続ポート（`"auto"` 既定） |
| `fill`，`trackFill`，`lineWidth`，`meniscus`，`curvature`，`sag`，`viscosity` | 塗り，未充填軌道塗り，線幅（既定 `5`），メニスカス（既定 `0.6`），曲率（既定 `0.42`），重力たわみ（既定 `0`），粘り気（既定 `0.55`） |
| `setSteps(elements, options?)`，`toStep(step, options?)` | ステッパー要素列の設定とカスケード遷移を行います |
| `connect(from, to, options?)`，`disconnect(...)`，`setEdges(edges, options?)`，`setProgress(id, progress, options?)` | 個別エッジの追加・切断・一括同期・充填率制御を行います |
| `pulse(idOrFrom?, options?)`，`preview(from, x, y, options?)`，`clearPreview(options?)`，`configure(settings)`，`refresh()`，`clear()`，`dispose()` | 伝播パルス・ドラッグ仮ワイヤ・再計測・全消去・解放を行います |

## スクロールのうねり・境界波を描く（Swell）

```ts
import { createSwell } from "suminagashi/swell";

const swell = createSwell(readerHeader, { style: "meniscus", edge: "bottom", source: "window" });
```

スクロールの速度や位置に反応する波形区切り（`"divider"`），壁際メニスカス付き進捗液面（`"meniscus"`），墨流しマーブル帯（`"marble"`），両端オーバースクロール液面（`"overscroll"`）を描きます．

表17：`createSwell` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`edge`，`axis`，`source`，`progress`，`layers` | `"divider"`（既定）／`"meniscus"`／`"marble"`／`"overscroll"`，基準辺，軸，スクロール源，進捗（`0..1`），層数（`1..6`） |
| `fill`，`amplitude`，`tension`，`meniscus`，`warp`，`sway`，`sensitivity` | 単色または層配列の塗り，波高（既定 `16`），張り（既定 `0.5`），メニスカス，位相歪み，環境揺らぎ（既定 `0`），感度（既定 `1`） |
| `to(progress)`，`set(progress)`，`scroll(deltaPx, progress?)` | 境界・進捗を目標へ追従／即時設定／スクロール入力します |
| `setSource(source?)` | 合わせるスクロールをあとから替えます．`null` を渡すと反応しなくなり，省くとスタイルごとの既定の対象に戻ります |
| `pull(amountPx, place?)`，`release()`，`push(strength?, place?)` | オーバースクロールの引張り・離脱復帰・局所波インパルスを与えます |
| `configure(settings)`，`refresh()`，`onUpdate(listener)`，`dispose()` | 設定更新・再計測・状態購読・解放を行います（`progress`・`overscroll` 参照可） |

## 飛沫と吸引着水で反応する（Splash）

```ts
import { createSplash } from "suminagashi/splash";

const splash = createSplash(card, { style: "burst", trigger: "drop", bleed: 16 });
```

押下や完了時に粘性ブリッジを伴って弾ける飛沫（`"burst"`／`"bloom"`）と，Drag & Drop 時にポインタへ液柱を伸ばして着水させる吸引（`attract`／`absorb`）を描きます．`bleed` で要素境界の外側へもはみ出して描画できます．

表18：`createSplash` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`trigger` | `"burst"`（既定，鋭い飛散）／`"bloom"`（大粒が開き溶ける），`"click"`（既定）／`"pointerdown"`／`"drop"`／`"manual"` |
| `fill`，`count`，`radius`，`viscosity`，`bleed` | 塗り，小滴数（`3..16` 既定 `8`），基準半径，粘り気（`0..1` 既定 `0.55`），要素外余白（px 既定 `0`） |
| `response`，`fadeResponse`，`respectReducedMotion` | 飛散応答（既定 `0.42`），消滅応答（既定 `0.38`），視差効果の抑制追従（既定 `true`） |
| `burst(x?, y?, options?)`，`attract(x, y)`，`release()`，`absorb(x?, y?, options?)`，`clear()` | 手動飛沫・吸引開始・吸い戻し・着水飛沫・全消去を行います（`activeCount`・`isAttracting` 参照可） |
| `configure(options)`，`dispose()` | 設定更新と，イベント購読・ループ・Canvas の解放を行います |

## 文章に墨を滲ませる（Bleed）

```ts
import { createBleed } from "suminagashi/bleed";

const bleed = createBleed(paragraph, { style: "marker" });
bleed.reveal();
```

文章を行ごとに分け，先頭の行から順に滲ませます．文章が折り返していても，太字やリンクを含んでいても使えます．

> **注意**：`"redact"` の黒塗りは見た目だけです．文字はHTMLに残り，コピーや読み上げ，ソースの表示で読めます．個人情報や機密情報は，そもそもHTMLに含めないでください．

表19：`createBleed` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`fill` | `"marker"`（既定）／`"underline"`／`"strike"`／`"redact"` と，墨の色を指定します．`"redact"` だけは文字の手前に描きます |
| `target`，`maxRects` | 対象の要素（既定は中のすべての文字）と，行数の上限（既定 `200`）です |
| `thicknessRatio`，`roughness`，`progress`，`spring` | 線の太さ（行の高さに対する割合），縁の揺らぎ（px），最初の進捗，ばねの設定です |
| `reveal()`，`clear()`，`setProgress(progress)` | 最後まで滲ませる，引く，途中まで滲ませる（`0..1`）操作です |
| `refreshRects()` | 要素の大きさが変わらずに文章だけが変わったときに，行を測り直します |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 墨で覆う・現す（Blot）

```ts
import { createBlot } from "suminagashi/blot";

const blot = createBlot(panel, { fill: "#14181c" });
blot.spread({ x: 0.2, y: 0.8 });
```

指定した位置から墨が広がり，要素の中身を隅まで覆います．`reveal: true` では逆に，覆われた状態から始まり，広がった範囲の中身が現れます．覆っている間も，下のボタンやリンクは操作できます．押されたくない場合は，`inert` 属性などで操作を止めてください．

表20：`createBlot` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style` | `"bleed"`（既定），円形の `"iris"`，濃さも変わる `"wash"`，途中までの染みになる `"stamp"` です |
| `layer` | `"front"` は中身の手前，`"back"` は背景に描きます．既定は `"front"` で，`"stamp"` だけは `"back"` です |
| `fill`，`reveal`，`origin`，`irregularity`，`progress`，`spring` | 色，現す向きにするか，広がり始める位置（`0..1`），輪郭の揺らぎ（既定 `0.08`），最初の進捗，ばねの設定です |
| `spread(origin?)`，`retract(origin?)`，`setProgress(progress)`，`setOrigin(origin)` | 広げる，縮める，途中まで広げる，起点を変える操作です |
| `covered()` | 墨が全体を覆うまで待つ Promise を返します（[動きの終わりを待つ](#動きの終わりを待つ)） |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 値の列を波形で描く（Crest）

```ts
import { createCrest } from "suminagashi/crest";

const crest = createCrest(recorder, { style: "bars", bands: 24 });
crest.setValues([0.2, 0.8, 0.5]);
```

音声の取得は行いません．`AnalyserNode` などから得た値（`0..1`）を，変わるたびに渡してください．上がるときは速く，下がるときはゆっくり動きます．

表21：`createCrest` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`fill`，`bands` | `"ribbon"`（既定）／`"bars"`／`"mirror"`，色，横に並べる数（`3..256`，既定 `24`）です |
| `attack`，`release`，`noiseGate`，`amplitude` | 上がる速さと下がる速さ，`0` とみなす大きさ，高さに対する波の大きさです |
| `setValues(values)`，`setLevel(level)`，`clear()` | 値の列を渡す，1つの値を山の形で表す，`0` に戻す操作です |
| `push(strength?)` | 渡した値を変えずに，いったん下げてから元の高さへ戻します．`strength` は下げる割合（`0..1`，既定 `0.5`）です |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 引くとたわむ境目を描く（Seam）

```ts
import { createSeam } from "suminagashi/seam";

const seam = createSeam(splitPane, { ratio: 0.4 });
seam.pull(18, 0.5);
seam.release();
```

線だけを描き，左右の領域の大きさは変えません．領域の大きさを変えるときに，同じ比率を `setRatio` に渡してください．

表22：`createSeam` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `axis`，`style`，`fill`，`thickness` | 領域を並べる向き（既定 `"x"`），`"bow"`（既定）／`"pinch"`／`"notch"`，色，線の太さです |
| `ratio`，`maxDeflection`，`spread`，`spring` | 最初の位置（`0.05..0.95`），たわみの上限（既定 `28` px），たわむ範囲の広さ，ばねの設定です |
| `setRatio(ratio, focus?)` | 位置を変えます．動いている間だけたわみます |
| `pull(px, focus?)`，`release()`，`push(strength?, focus?)` | 引いたまま保つ，離して戻す，軽くはじいて震わせる操作です |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 対象に注目させる（Well）

```ts
import { createWell } from "suminagashi/well";

const well = createWell(page, { style: "spotlight" });
well.focusElement(saveButton);
```

対象の周りを暗くする照明（`"spotlight"`）と，対象の後ろの窪み（`"sink"`／`"crater"`）を描きます．開いたまま別の対象を指定すると，そこへ滑って移ります．暗くした部分の下も操作できるため，案内中に押されたくない場合は `inert` 属性などで止めてください．

表23：`createWell` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`fill`，`padding`，`radius` | `"spotlight"`（既定）／`"sink"`／`"crater"`，色，対象の周りの余白（既定 `10` px），角の丸み（既定 `12` px）です |
| `open`，`spring` | 最初から開いておくかどうかと，ばねの設定です |
| `focusElement(element)`，`focusRect(rect)` | 要素か，要素の中の範囲に注目させます |
| `open()`，`cover()`，`clear()` | 最後に注目した範囲のまま開く，全体を覆う，閉じる操作です |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 位置を点で示す（Lens）

```ts
import { createLens } from "suminagashi/lens";

const lens = createLens(pager, { style: "worm", count: 5 });
lens.setActive(2);
```

点は，要素の幅を等分した位置に描きます．ボタンなどの位置には合わせないため，重ねる場合は等間隔に並べてください．

表24：`createLens` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`fill`，`count`，`activeIndex` | 選択の印のない `"dock"`（既定），選ばれた点を濃くする `"pips"`，印が伸びて移る `"worm"`，色，点の数，最初の位置です |
| `magnification`，`sigma`，`baseRadius`，`spring` | 拡大の倍率（既定 `1.65`），拡大が及ぶ広さ，点の半径（既定 `7` px），ばねの設定です |
| `setActive(index)`，`setFocus(index \| null)` | 選ばれている位置を変える，指定した点の周りを拡大する操作です．どちらも小数を渡せます |
| `push(strength?)` | 位置を変えずに1回だけ動かします．`"dock"` では拡大し，ほかでは横に揺れます |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 小さなグラフを描く（Weir）

```ts
import { createWeir } from "suminagashi/weir";

const weir = createWeir(card, { style: "bars", values: [24, 58, 42], maxValue: 100 });
weir.setValues([82, 34, 91]);
```

動きの行き過ぎは小さく抑えてあり，既定では，動く途中でも `0` から最大値の範囲を超えて描きません．目盛りや数値は描かないため，文字でも値を示してください．

表25：`createWeir` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style`，`fill`，`values` | `"bars"`（既定）／`"sparkline"`／先頭の値だけを表す `"arc"`，色，値の列（128個まで）です |
| `maxValue`，`clampOvershoot`，`spring` | 満杯とみなす値（既定は列の中の最大値），範囲に収めるかどうか（既定 `true`），ばねの設定です |
| `setValues(values)`，`push(strength?)` | 値の列を変える（空の配列を渡すと消える），値を変えずに1回だけ揺らす操作です |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 雫を落とす（Drip）

```ts
import { createDrip } from "suminagashi/drip";

const drip = createDrip(badge, { style: "badge" });
drip.drop();
```

表26：`createDrip` の主な設定と機能

| 名前 | 内容 |
| --- | --- |
| `style` | 落ちて広がる `"hang"`（既定），上端の水滴からちぎれて落ちる `"badge"`，跡が輪になる `"trace"`，点だけを使う `"typing"` です |
| `fill`，`radius`，`gravity`，`traceDuration` | 色，雫の半径（既定 `7` px），落ちる加速度，跡が消えるまでの秒数（既定 `2.2`）です |
| `drop(x?)`，`setTyping(isTyping)`，`clear()` | 横の位置（`0..1`）から落とす，入力中の点を出すか消すか，すべて消す操作です．雫は同時に8滴までです |
| `configure(options)`，`getSnapshot()`，`dispose()` | 設定の変更（省いた項目は残り，`undefined` を渡した項目は既定に戻る），今の状態の取得，片付けを行います |

## 動きの終わりを待つ

```ts
tide.to([320, 180]);
if (await tide.settled()) {
  showResult();
}

// 墨が覆った裏で，画面を切り替える．
blot.spread();
if (await blot.covered()) {
  showNextPage();
  blot.retract();
}
```

21種類のパターンと `attachLiquid` の戻り値は，`animate` と同じ `settled()` と `onComplete(listener)` を持ちます．`settled()` は，指示した動きが終わると `true`，その前に破棄されると `false` で解決する Promise を返します．動いていなければ，すぐに `true` になります．`onComplete` は動きが終わるたびに呼ばれ，戻り値を呼ぶと解除できます．

表27：動きの種類と，終わったとみなすとき

| 動きの種類 | 例 | 終わったとみなすとき |
| --- | --- | --- |
| 行き先がある | 開閉，割合，選択の移動 | 行き先に着いて静止したとき．あとに残る揺れは待ちません |
| 1回きり | 波紋，飛沫，雫，`push`，`pulse` | 生まれた揺れや雫が消えたとき |
| 手で保持する | `pull`，`attract`，ポインタを追う Wake | 離したあと，静止するか消えたとき |
| 動き続ける | Swirl の回転，`sway` の揺れ，入力中を示す点 | 待つ対象にしません |

- **途中で行き先を変えた場合**：最後の行き先に着いたときに，1回だけ知らせます．`push` などで揺らしている間に変えた場合は，その揺れが消えるのも待ちます．
- **途中で `set` を使った場合**：その値に着いたものとして，`animate` と同じく1回だけ知らせます．動いていないときの `set` では知らせません．
- **途中で消した場合**：波紋や雫などを `clear()` で消すと，`settled()` は `true` になり，`onComplete` は呼ばれません．
- **画面外に出た場合**：待ち続けることはありません．Swirl と，Bleed から Drip までの8種類は，途中を省いて結果の状態にします．ほかの種類は，最後まで動いてから終わります．
- **動きを減らす設定の場合**：移動を省くため，すぐに終わります．波紋，航跡，飛沫，雫が薄れる時間は待ちます．
- **Blot の `covered()`**：墨が全体を覆うと `true` になります．静止するまで待つ `settled()` より早く終わります．途中で縮めたときや，全体を覆わない `"stamp"` と `reveal: true` では `false` になります．
- **Fluid**：糸の伸び縮みだけを待ちます．要素の動きは，`animate` の `settled()` で待ってください．

## 名前を指定して付ける（Recipes）

```ts
import { attachLiquid } from "suminagashi/recipes";

attachLiquid(button, "button");
attachLiquid(tabBar, "tabs", { items: "[role=tab]" });

const usage = attachLiquid(meter, "usage-meter", { value: 30, max: 100 });
usage.update({ value: 45 });
```

`"tabs"` や `"usage-meter"` などのUIデザインの名前（323種）に合うパターンを選び，要素に付けます．名前の一覧は `listLiquidDesigns()` で調べられます．一覧にない名前を渡すと，波紋（Ripple）になります．

ボタンや入力欄などは，付けるだけで操作に反応します．一方，タブの項目や進捗の値のように，要素だけではわからない情報は渡す必要があります．

表28：渡す情報と，付けたあとの動き

| パターン | 渡すもの | 渡さない場合 |
| --- | --- | --- |
| Fluid，Flow，Bridge，Lens | `items`（項目の要素の一覧か，CSSセレクタ） | 何も描かず，コンソールに警告を出します |
| Tide，Weir | `value` か `values` | 何も描きません |
| Crest | `value` か `values` | 無音の状態で描きます |
| Well | `items`（押すたびに次の項目へ移る） | 中央を残して暗くします |
| Bead | 不要（中のチェックボックスやスライダーに合わせて動く） | 入力欄がなければ，押すたびに切り替わります |
| Swirl | 不要（進捗を示すときは `value`） | 待機中を示す動きを続けます |
| Swell | 不要（要素自身か，囲む要素か，ページのスクロールに合わせて動く） | 進捗を自分で決めるときは `value` を渡します．`update({ value: undefined })` でスクロールに戻ります |
| Drip | 不要（`value` を渡すと，その横の位置に落ちる） | 押すたびに落ちます．`style: "typing"` では，`value` が `0.5` 以上のときに入力中の点を出します |
| Bleed | 不要（`style: "redact"` を指定するときは `value: 1`） | ポインタを重ねている間だけ滲みます．`"redact"` は，重ねている間だけ黒塗りが外れます．`"spoiler-blur"` は，値を渡さなくても黒塗りで始まります |
| そのほか | 不要 | 押す，ポインタを重ねる，入力欄を選ぶ，境目を引くなどの操作に反応します |

表29：`attachLiquid` の設定と，戻り値の機能

| 名前 | 内容 |
| --- | --- |
| `value`，`max` | 割合を表す型では `0..max`（既定の `max` は `1`），項目を選ぶ型では項目の番号（`0` から）です |
| `values`，`items` | 値の列と，項目の一覧です |
| `pattern`，`style`，`fill` | 名前から選ばずにパターンを指定する設定と，スタイル，色です |
| `autoBind` | `false` にすると，操作に反応しなくなります．既定は `true` です |
| `trigger(value?)` | 1回動かします．データを表す型で値を省くと，値を変えずに揺らします．Fluid と Flow は，値を省くと位置を測り直すだけです |
| `update(changes)`，`clear()` | `value`，`values`，`max`，`items` を変える操作と，最後に渡した状態へ戻す操作です．`values` は `value` より優先しますが，`value` だけを渡すと，その値に替わります |
| `settled()`，`onComplete(listener)` | [動きの終わりを待つ](#動きの終わりを待つ)機能です |
| `instance`，`dispose()` | パターン固有の操作をするための本体と，片付けです |

HTMLの属性だけでも付けられます．`attachLiquidAll()` が，`data-suminagashi` を持つ要素をまとめて探します．

```html
<nav data-suminagashi="tabs" data-suminagashi-items="button">…</nav>
<div data-suminagashi="sparkline-chart" data-suminagashi-values="3, 5, 4"></div>
```

使える属性は `-items`，`-value`，`-values`，`-max`，`-pattern`，`-style`，`-fill` です．空の属性は，省いたときと同じに扱います．サーバー側のように画面のない環境で呼んでも，何もせずに終わります．

- **読み込むサイズ**：名前に合わせて選べるよう，21種類すべてを読み込みます（圧縮後で約62KB）．使うパターンが決まっている場合は，`suminagashi/ripple` などを直接使うと小さく済みます．
- **`<input>` や `<img>`**：中に描けないため，囲む要素に付けてください．
- **境目（Seam）の位置**：引いてもたわむだけで，位置は変わりません．位置を変えるときは `update({ value })` を呼んでください．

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

動きは要素に直接書き込むため，アニメーション中に再レンダリングは起こりません．[動きの終わりを待つ](#動きの終わりを待つ)には，パターンのフックが返す ref の `current` から `settled` を呼びます．`useFluid` は本体をそのまま返します．

表30：フックの一覧

| 名前 | 内容 |
| --- | --- |
| `useMotion(ref, values, options)` | `values` へ動かします．最初の表示では動かさず，変わった値だけを動かします |
| `useDrag(ref, options)` | ドラッグできるようにします．`bounds` には ref も渡せます |
| `useFluid(ref, options)` | ref が指す要素の背面に液体を描きます |
| `useTide(ref, values, options)` | ref が指す要素の背面に境界線を描きます．戻り値の `current` から `push` を呼べます |
| `useFluidShape(fluid, ref, options)` | 要素を液体に加えます．`bondTo` には ref の一覧を渡します．`fluid` を替えると，新しい液体に移します |
| `useFlow(containerRef, activeRef, options)` | 選択要素間を流れる液体インジケータを描きます |
| `useRipple(ref, options)` | タップやクリックに反応して広がる有機的な波紋を描きます |
| `useVeil(ref, progress, options)` | 任意の 4 辺からたわみ・せり出しを行う液体膜を描きます．`edge` を変えると作り直します |
| `useSwirl(ref, options)` | ローダー・進捗リング・オーブ・スケルトンシマーを描きます |
| `useBead(ref, value, options)` | トグルや 1D トラックの水玉・メニスカスを描き，`value` の変化へ追従します |
| `useWake(ref, options)` | ポインタへ追従する墨跡リボンまたはマグネットスポットを描きます |
| `useBrim(ref, options)` | 角丸の外周に沿うフォーカスリングやホバー発光を描きます |
| `usePlume(ref, isOpen, options)` | 吹き出し首・湧き出し分離のオーバーレイを描きます．`panel`/`anchor` に ref も渡せます |
| `useBridge(ref, options)` | ステッパーやノード間を結ぶ毛管液橋を描きます．`steps`/`edges` に ref を渡せます |
| `useSwell(ref, options)` | スクロール連動の波形区切り・メニスカス・マーブル・過引張り液面を描きます．`source` に ref も渡せ，途中で替えられます |
| `useSplash(ref, options)` | クリックやドロップ吸引着水に反応する粘性飛沫を描きます |
| `useBleed(ref, options)`，`useBlot(ref, options)` | `progress` が変わると，文章の滲みや，覆う墨が続けて動きます．`useBleed` の `target` には ref も渡せ，替えると作り直します |
| `useCrest(ref, options)` | 波形を描きます．値は，戻り値の `current` から `setValues` で渡します．`bands` を変えると作り直すため，値も渡し直します |
| `useSeam(ref, options)`，`useLens(ref, options)` | `ratio` や `activeIndex` が変わると，境目や点が動きます |
| `useWell(ref, options)` | `open` が `true` の間，`target` の要素（ref も可）に注目させます．`target` を省くと全体を覆います |
| `useWeir(ref, options)` | `values` や `maxValue` が変わると，グラフが動きます |
| `useDrip(ref, options)` | 雫を描きます．戻り値の `current` から `drop` を呼びます |
| `useLiquid(ref, design, options)` | 名前を指定して付けます．`value`，`values`，`max`，`items` が変わると続けて動き，それ以外が変わると付け直します |

`useTide`，`useVeil` と，`useBleed` から `useLiquid` までは，渡した値が前回から変わったときだけ反映します．戻り値から直接動かした状態は，再レンダリングでは戻りません．`useBleed` から `useDrip` までは，渡すのをやめた設定が既定に戻ります．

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

表31：フォルダと役割

| 場所 | 役割 |
| --- | --- |
| `src/core` | ばねの計算，要素の動き，ドラッグ，全体で1つだけ動く描画ループ |
| `src/fluid` | 図形の融合，液体の糸，輪郭の抽出，Canvasへの描画，`animate` との連携 |
| `src/flow` | タブ・ナビの選択間を流れる液体インジケータ |
| `src/ripple` | 墨滴・波紋・塗りの有機的フィードバック |
| `src/veil` | 4 辺からたわみ・せり出しを行う液体膜 |
| `src/tide` | 勢力の境目を描く，液体の境界線 |
| `src/swirl` | 回転ローダー・進捗リング・オーブ・スケルトンシマー |
| `src/bead` | 1D トグルスイッチ・スライダー・メニスカス進捗バー |
| `src/wake` | ポインタ追従の墨跡トレイル・マグネットスポット |
| `src/brim` | 角丸外周のフォーカスリング・ホバー発光ボーダー |
| `src/plume` | 吹き出し首・湧き出し分離のオーバーレイ |
| `src/bridge` | ステッパー・ノード間の毛管液橋接続 |
| `src/swell` | スクロール連動の波形区切り・メニスカス・マーブル・オーバースクロール |
| `src/splash` | 粘性飛沫・花開き・Drag & Drop 吸引着水 |
| `src/bleed` | 文章の行に沿うハイライト・下線・打ち消し線・黒塗り |
| `src/blot` | 指定した位置から広がり，中身を覆う・現す墨 |
| `src/crest` | 値の列を表す波形と棒 |
| `src/seam` | 引くとたわむ境目 |
| `src/well` | 対象に注目させる照明と窪み |
| `src/lens` | 位置を示す点とドックの拡大 |
| `src/weir` | 棒グラフ・折れ線・円弧のゲージ |
| `src/drip` | 落ちる雫と，入力中を示す点 |
| `src/recipes` | UIデザインの名前とパターンの対応表と，名前を指定して付ける機能 |
| `src/react` | React用のフック |
| `demo` | 手元で操作できるデモ |
| `bench` | 実際のChromeで負荷を測るページ |

## 開発用のコマンド

表31：コマンド

| コマンド | 内容 |
| --- | --- |
| `npm run check` | 型検査・単体テスト・ビルド・配布物検証を一括実行 |
| `npm test` | 計算，要素の動き，ドラッグ，停止後にループが残らないことの確認 |
| `npm run test:browser` | 液体の位置とReactの動作の，実際のChromeでの確認（Google Chromeが必要） |
| `npm run typecheck` | 型検査（`tsconfig.json` と `tsconfig.build.json`） |
| `npm run build` | 型検査後に配布用ファイルを作成し，圧縮後サイズと予算を確認 |
| `npm run verify:dist` | `dist/` の公開エントリと主要シンボル解決の確認 |
| `npm run bench` | 融合，コア，境界線の負荷の計測（Google Chromeが必要） |
| `npm run bench:safari` | Safariでの負荷の計測（計測中はSafariのウィンドウを表示しておく） |

## ライセンス

Copyright (C) 2027 HR0101

GNU General Public License v3.0（`GPL-3.0-only`）で公開しています．条文は [LICENSE](LICENSE) を参照してください．このライブラリを組み込んだソフトウェアを配布する場合は，そのソフトウェア全体を，ソースコードの提供を含むGPL 3.0の条件に従って配布する必要があります．
