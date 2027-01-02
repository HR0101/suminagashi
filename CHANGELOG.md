# Changelog

このプロジェクトの主な変更点を記録します．形式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に準拠します．

## [Unreleased]

### Added

- 墨の表現を8種類加えました．
  - `suminagashi/bleed`：文章の行に沿うハイライト，下線，打ち消し線，見た目だけの黒塗り
  - `suminagashi/blot`：指定した位置から広がり，中身を覆う・現す墨
  - `suminagashi/crest`：渡した値の列を表す波形と棒
  - `suminagashi/seam`：引くとたわむ境目
  - `suminagashi/well`：対象に注目させる照明と窪み
  - `suminagashi/lens`：位置を示す点とドックの拡大
  - `suminagashi/weir`：棒グラフ，折れ線，円弧のゲージ
  - `suminagashi/drip`：落ちる雫と，入力中を示す点
- `suminagashi/recipes`：UIデザインの名前（323種）に合うパターンを選んで付ける `attachLiquid` と，HTMLの属性からまとめて付ける `attachLiquidAll` を加えました．
- `suminagashi/react`：上の機能に対応する9つのフック（`useBleed`，`useBlot`，`useCrest`，`useSeam`，`useWell`，`useLens`，`useWeir`，`useDrip`，`useLiquid`）を加えました．
- 21種類のパターンと `attachLiquid` の戻り値：指示した動きの終わりを待つ `settled()` と，終わるたびに呼ばれる `onComplete()` を加えました．
- `Blot.covered()`：墨が全体を覆うまで待てるようにしました．
- `FluidSurface.hasSkipped`：動きを減らす設定のために，糸の伸び縮みを省いたかどうかがわかるようにしました．
- `Swell.setSource()`：合わせるスクロールを，あとから替えられるようにしました．
- `Well.cover()`：注目をやめて，全体を覆えるようにしました．

### Changed

- `animate`：`onStart` と `onComplete` は，`to` で始まった動きだけを知らせます．これまでは `set` だけでも `onComplete` が呼ばれ，`set` の直後に `to` を呼ぶと `onStart` が呼ばれませんでした．
- `useTide`，`useVeil`：渡した値が前回から変わったときだけ反映します．戻り値の `open` などで動かした状態は，再レンダリングでは戻りません．
- `createSwirl` と墨の8種類：途中で画面外に出ると，その場で止めずに結果の状態まで進めます．画面に戻っても，続きの動きは見せません．
- `useVeil`：`edge` を変えると，作り直して反映します．これまでは無視していました．

### Fixed

- 動きの最後の通知（`onUpdate`）の中で次の動きを指示すると，無視される不具合を直しました．通知の中で止めて動かし直したときに，1フレームで2回進むこともなくなりました．
- CSSの `scale` で拡大・縮小した要素の中で，押した位置や対象の位置と，液体を描く位置がずれる不具合を直しました．
- `enableDrag`：編集できる要素の中に置いた要素を，ドラッグできない不具合を直しました．`bounds` に数値でない値や逆転した範囲を渡しても，例外になりません．
- `animate`，`enableDrag`：破棄したあとの操作が，要素のスタイルを書き換える不具合を直しました．
- `onReducedMotionChange`：通知先の1つが例外を出すと，残りに届かない不具合を直しました．
- `createSwell`：`source` に要素自身を指定したとき，波形や液面が中身と一緒に流れて見えなくなる不具合を直しました．
- `usePlume`：閉じると同時にパネルの要素が外れると，全体へ広がってから閉じる不具合を直しました．
- `createFluid`：文書から外した要素の図形が残る，大きさのない要素がほかの図形を引き寄せる，外したあとに前の絵が描かれる不具合を直しました．
- `FluidSurface`：切れた糸が離れた図形まで伸び続ける不具合と，`onTear` などの通知の中で糸を加えたり外したりすると，ほかの糸の処理が飛ばされる不具合を直しました．
- `createTide`，`createVeil`，`createRipple`，`createSwell`：動いている途中で「視差効果を減らす」設定を切り替えても，すぐに従うようにしました．
- `createTide`：大きさのない要素に付けたときや，破棄したあとに，描画が続く不具合を直しました．
- `createFlow`：`radius` に数値でない値や負の値を渡すと，形が崩れる不具合を直しました．同じ要素を選び直しても，位置が変わらなければ描き直しません．
- `createBridge`：手順の前に項目を増減すると，糸の名前（`step-0` など）が重なる不具合を直しました．
- `useBridge`：手順があとから増えたとき，渡した `step` まで進まない不具合を直しました．
- `useSwell`：`source` に渡した ref があとから決まったときや，替わったときに，付いていかない不具合を直しました．
- `useFluidShape`：渡す `fluid` を替えても，前の液体に残る不具合を直しました．
- `useTide`，`useFlow`，`useVeil`：内容の変わらない再レンダリングのたびに，描画が動き出す不具合を直しました．

## [0.1.0] - 2027-01-02

最初の版です．APIは今後変わる可能性があります．

### Added

#### 要素を動かす（`suminagashi`）

- 要素をばねで動かす `animate`．動いている途中で目標を変えても，速度を保ったまま続けて動きます
- 指に追従し，離すと滑って止まる `enableDrag`．動かせる範囲，吸着する位置，つかめる場所を指定できます
- ばねの設定の見本 `SPRING_PRESETS` と，質量・硬さ・減衰による指定との変換（`fromPhysicalSpring`，`toPhysicalSpring`）
- 自作の表現に使える低レベルAPI（`SpringValue`，`VelocityTracker`，`startTask`，`stopTask`，`onReducedMotionChange` など）

#### 液体の表現（13種）

- `suminagashi/fluid`：要素どうしが水滴のようにくっつき，伸び，ちぎれる融合．低レベルの `FluidSurface` は `OffscreenCanvas` でも使えます
- `suminagashi/flow`：タブなどの選択位置を液体でつなぐ表示
- `suminagashi/ripple`：押した位置から広がる墨滴，波紋，塗り
- `suminagashi/veil`：上下左右の辺からたわむ液体の幕
- `suminagashi/tide`：投票や水位のように，割合で競り合う境界線
- `suminagashi/swirl`：待機や進捗を示すリング，オーブ，シマー
- `suminagashi/bead`：トグルやスライダーの水玉
- `suminagashi/wake`：ポインタを追う航跡と，引き寄せられるスポット
- `suminagashi/brim`：要素の外周に沿う縁の光
- `suminagashi/plume`：吹き出しや，湧き出すパネル
- `suminagashi/bridge`：ステップや要素の間を結ぶ液体の橋
- `suminagashi/swell`：スクロールに合わせてうねる区切り，水面，マーブル模様
- `suminagashi/splash`：飛び散る飛沫と，ドロップした要素の着水

#### Reactから使う（`suminagashi/react`）

- コアと13種の表現に対応する16個のフック（`useMotion`，`useDrag`，`useFluid`，`useFluidShape`，`useTide` など）．動いている間，ライブラリが再レンダリングを起こすことはありません
- React 18以上に対応．Reactを使わない場合，Reactのインストールは不要です

#### 共通

- OSの「視差効果を減らす」設定への対応
- 依存パッケージなし．入口ごとに分かれているため，使わない表現は読み込まれません
- 型定義を同梱．配布形式はES Modulesのみで，CommonJSの `require` には対応していません
