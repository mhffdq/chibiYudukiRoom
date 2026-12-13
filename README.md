# ボクセル作業部屋

箱キャラが自律的に過ごすボクセル風の作業部屋。現実の時刻に合わせて窓の外・影・照明が変化し、開く度に開始場所が変わる。

## 構成

- `src/room.mjs` — 部屋・家具・キャラ・行動・モーション本体
- `src/textures.mjs` — ドット絵テクスチャ（base64埋め込み）
- `src/rng.mjs` — シード付き乱数（`?seed=` で再現可能）
- `src/util.mjs` — 純粋な数学ヘルパー
- `tools/build.mjs` — esbuildで単一の `dist/index.html` を生成（外部依存なし）

## ローカルでビルド

```sh
npm ci
npm run build   # dist/index.html ができる
```

## 公開方法（GitHub Pages）

- `main` ブランチにソースを置く
- `main` へpushすると GitHub Actions（`.github/workflows/deploy.yml`）がビルドし、成果物を `gh-pages` ブランチへデプロイする
- GitHub Pages は `gh-pages` ブランチ（root）を公開する設定にする
  （Settings → Pages → Build and deployment → Branch: `gh-pages` / (root)）

## デバッグ用URLパラメータ

- `?seed=` 乱数シード固定
- `?act=` 開始行動を指定（work / bed / sofa / cook など）
- `?hour=` 時刻を固定（例: `?hour=7.5`）
- `?speed=` 行動の速度倍率
- `?cam=` カメラ指定
