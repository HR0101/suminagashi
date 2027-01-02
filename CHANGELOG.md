# Changelog

このプロジェクトの主な変更点を記録します．形式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に準拠します．

## [Unreleased]

### Added

- `FluidSurface.dispose()` と `FluidSurface.isDisposed`，および `respectReducedMotion` オプションを追加
- 新しい液体表現パターン 8 種（`suminagashi/swirl`，`suminagashi/bead`，`suminagashi/wake`，`suminagashi/brim`，`suminagashi/plume`，`suminagashi/bridge`，`suminagashi/swell`，`suminagashi/splash`）および対応する React フック 8 種（`useSwirl`・`useBead`・`useWake`・`useBrim`・`usePlume`・`useBridge`・`useSwell`・`useSplash`）を追加
- デモの `Tide` を，得票率と自動投票の付いた2択の投票に変更し，`npm run bench` に境界線の条件を追加
- デモを全 13 パターンのインタラクティブ見本へ拡張し，新 8 パターンの Chrome 実ブラウザ E2E テスト（`test/browser/morePatterns.test.ts`）を追加
- 既存の液体表現パターン `suminagashi/flow`（タブ・ナビ追従），`suminagashi/ripple`（墨滴・波紋・塗り），`suminagashi/veil`（4 辺弾性液体膜）および React フック `useFlow`・`useRipple`・`useVeil` を追加
- デモに Fluid / Flow / Ripple / Veil / Tide の操作見本と，実ブラウザ E2E テスト（`test/browser/patterns.test.ts`）を追加
- `FluidSurface` / `Fluid` に `hasShape`/`has`・`clear`・動的 `bond`/`unbond`/`isBonded`，`onMerge`/`onTear`，`renderPath`，`blendRange`/`holdSeconds`/`maxPixelRatio`，`CanvasGradient`/`CanvasPattern` 塗り，疎配置クラスタ分割，`OffscreenCanvas` 対応，`group` 分離を追加
- `suminagashi/fluid` から `FluidSurface`・`traceContour`・`sampleField`・`createStrand`・`prepareStrand` 等を公開
- `Motion` で `SVGElement` 対応（ジェネリック型互換），`scaleX`/`scaleY`，`onStart`/`onComplete`/`onDispose`，`onUpdate(deltaSeconds)`，`AbortSignal` 対応を追加
- `SpringValue.drive()` と `SPRING_PRESETS`・`fromPhysicalSpring`・`toPhysicalSpring`・`VelocityTracker` を公開
- `enableDrag` に二重登録防止，`motion.dispose()` 連動解除，`handle`/`ignore`，`onMove`，`cancel()`，`setEnabled()`，Shadow DOM（`composedPath()`）対応，240Hz 向け速度履歴拡張（32 件）を追加
- `docs/frameworks.md`（React/Vue/Svelte/OffscreenCanvas レシピ）を追加し，デモに `stretch` / `cellSize` スライダーを追加
- `onReducedMotionChange` を `suminagashi` から公開し，OS の「視差効果を減らす」設定の動的変更へ追従可能に
- `DragRelease.canceled` と `DragOptions.onCancel` を追加し，操作打ち切りと正常終了を区別可能に
- `scripts/verifyDist.mjs`・`npm run verify:dist`・`npm run check`・CI 検証ジョブを追加
- `test/fluidSurface.test.ts`・`test/field.test.ts` およびコア・ドラッグ・フレームループ・ばね計算の回帰テストを追加
- `CONTRIBUTING.md`・`CHANGELOG.md` を追加し，`README.md` に未記載 API・非目標・対応環境を追記

### Fixed

- `FluidSurface` での空シーン `Infinity` 境界，`resize()`/`configure()` の `NaN` 入力，`addShape()` の重複・自己結合を防御
- `field.ts` で `clampBlend` を導入し，`prepareStrand` の長さ 0 時のリセット漏れと非有限座標を防御
- `contour.ts` で非有限 `cellSize`/`bounds` と輪郭ループの無限走査を防御
- `Motion` で `onUpdate` 例外時の固着，破棄後の操作，`opacity` 空文字/`NaN`，同値 `set()` での不要通知，`stop()` 遅延，`willChange` 最適化を修正
- `DragController` で破棄時の誤発火，`pointercancel` 時の不要スナップ，`setPointerCapture` 例外リーク，`suppressNextClick` の他要素干渉とタイマーリーク，`overdrag`/`glide` の `NaN` を修正
- `frameLoop` で `reportError` 不在環境・SSR 環境・`visibilitychange` 復帰に対応
- `Flow` の選択変更と `Plume` の `setPanel` で，監視開始の通知によって途中の動きが省かれ，一瞬で移っていた不具合を修正
- `Flow`・`Plume`・`Bridge` で，文書から外した要素の液体が別の場所へ飛ぶ不具合を修正
- `Flow.configure()` の余白・角丸，`Ripple` の満ちたあとの色・大きさ，`Bridge` の辺ごとの `immediate` が反映されない不具合を修正
- `Swell` の `overscroll` が下端で枠の外に描かれる不具合と，画面外でも描き続ける無駄を修正
- `Fluid` で `scaleX`/`scaleY` が液体に反映されない不具合，描き始める前や付け直し後に `bond`/`unbond` が失われる不具合，`respectReducedMotion: false` が効かない不具合を修正
- 動きを減らす設定でも `onMerge`/`onTear` を知らせ，`renderPath` で図形の外へはみ出した影や線の消し残しを修正
- `Motion` の `onUpdate` の中で `stop()` を呼ぶと `settled()` が解決しない不具合と，`set()` 直後の `stop()` で液体が置いていかれる不具合を修正
- `enableDrag` の `handle`/`ignore` が要素の外側の祖先にも一致する不具合と，離したことが後から分かった場合に吸着先へ収まらない不具合を修正
- `Ripple`・`Brim`・`Splash`・`Wake` で，枠線やスクロールがある要素の押した位置がずれる不具合を修正
- `onUpdate` などの登録先が例外を投げると，各パターンの動きが途中で止まる不具合を修正
- `SpringValue` の非有限値検証と `springSolver` の臨界減衰付近・巨大 `zeta` での数値安定性を改善
