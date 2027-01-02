# suminagashi

ばね物理による追従と，液体のような融合を扱う，TypeScript用のUIアニメーションライブラリです．名前は，水面に墨を流して模様を写し取る日本の技法「墨流し」から付けました．

現在は開発中です．npmには公開していません．APIは今後変わります．

## UI に合わせた液体パターンの選び方

表1：suminagashi が提供する 13 種類の液体表現パターン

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

## 試す

```bash
npm install
```

```bash
npm run dev
```

表示されたアドレスを開くと，カードやボタンが融合するデモに加えて，全 13 種類の液体パターン見本を1ページで操作できます．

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

回転ローダー，呼吸する墨オーブ，波打つスケルトンシマーを背面 Canvas に描きます．画面外（`IntersectionObserver`）や静止状態では共有描画ループを自動停止します．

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

表19：フックの一覧

| 名前 | 内容 |
| --- | --- |
| `useMotion(ref, values, options)` | `values` へ動かします．最初の表示では動かさず，変わった値だけを動かします |
| `useDrag(ref, options)` | ドラッグできるようにします．`bounds` には ref も渡せます |
| `useFluid(ref, options)` | ref が指す要素の背面に液体を描きます |
| `useTide(ref, values, options)` | ref が指す要素の背面に境界線を描きます．戻り値の `current` から `push` を呼べます |
| `useFluidShape(fluid, ref, options)` | 要素を液体に加えます．`bondTo` には ref の一覧を渡します |
| `useFlow(containerRef, activeRef, options)` | 選択要素間を流れる液体インジケータを描きます |
| `useRipple(ref, options)` | タップやクリックに反応して広がる有機的な波紋を描きます |
| `useVeil(ref, progress, options)` | 任意の 4 辺からたわみ・せり出しを行う液体膜を描きます |
| `useSwirl(ref, options)` | ローダー・進捗リング・オーブ・スケルトンシマーを描きます |
| `useBead(ref, value, options)` | トグルや 1D トラックの水玉・メニスカスを描き，`value` の変化へ追従します |
| `useWake(ref, options)` | ポインタへ追従する墨跡リボンまたはマグネットスポットを描きます |
| `useBrim(ref, options)` | 角丸の外周に沿うフォーカスリングやホバー発光を描きます |
| `usePlume(ref, isOpen, options)` | 吹き出し首・湧き出し分離のオーバーレイを描きます．`panel`/`anchor` に ref も渡せます |
| `useBridge(ref, options)` | ステッパーやノード間を結ぶ毛管液橋を描きます．`steps`/`edges` に ref を渡せます |
| `useSwell(ref, options)` | スクロール連動の波形区切り・メニスカス・マーブル・過引張り液面を描きます．`source` に ref も渡せます |
| `useSplash(ref, options)` | クリックやドロップ吸引着水に反応する粘性飛沫を描きます |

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

表20：フォルダと役割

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
| `src/react` | React用のフック |
| `demo` | 手元で操作できるデモ |
| `bench` | 実際のChromeで負荷を測るページ |

## 開発用のコマンド

表21：コマンド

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
