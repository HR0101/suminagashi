# Contributing

`suminagashi` へのコントリビューションありがとうございます．以下の手順と規約に沿って開発してください．

## 開発環境

- Node.js 20 以上
- Google Chrome（`npm run test:browser` および `npm run bench` を実行する場合）

```bash
npm install
npm run dev
```

## 品質確認コマンド

PR を送る前に以下が通ることを確認してください．

```bash
npm run check
```

実ブラウザ依存テストも変更に関係する場合は実行します．

```bash
npm run test:browser
```

## コード規約

- インデントはスペース 2 つ，変数名・関数名はキャメルケースで記述します．
- コメント・ドキュメントの日本語は，読点を全角カンマ（`，`），句点を全角ピリオド（`．`）で統一します．
- `src/` は `tsconfig.build.json`（`"types": []`）で検証されるため，Node 専用 API に依存しないでください．
- 公開クラスの内部状態は ECMAScript private field（`#field`）を使用し，`.d.ts` へ内部実装を露出させないでください．
- 依存ゼロ・軽量さという設計方針を守り，バンドルサイズ予算（`scripts/build.mjs`）を超えないようにしてください．

## ブランチ・コミット方針

- `main` ブランチへ直接コミットせず，作業ブランチを切って PR を作成してください．
- バグ修正や機能追加には，対応する単体テストまたは回帰テストを同梱してください．
