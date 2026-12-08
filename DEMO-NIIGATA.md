# 新潟の撮影用デモ（12/12）

このブランチは撮影用です。`main` にはマージしません。作り物のデータを、架空の工務店「本町ホーム」向けに差し替えてあります。LINE にも Cloudflare にもつながりません。

## ノート PC での準備（前日までに 1 回）

Node.js 24 以上が要ります。`node -v` で確かめてください。

```bash
git clone -b demo/niigata-koumuten https://github.com/strickland-inc/line-cast.git line-cast-demo
cd line-cast-demo
npm ci
printf 'LINE_CHANNEL_ACCESS_TOKEN=dummy-token\nLINE_CHANNEL_SECRET=dummy-secret\nAPI_KEY=local-dev-key\nLIFF_URL=https://liff.line.me/0000000000-dummy\nLINE_LOGIN_CHANNEL_ID=0000000000\n' > .env
npm run db:seed
```

## 撮影の直前

```bash
npm run dev
```

表示された URL（ふつうは http://localhost:5173 ）の `/admin/login` を開き、`local-dev-key` でログインします。

## 見せる画面

- シナリオ配信（`/admin/scenarios`）: 友だち追加のあと 3 日で会社紹介、施工事例、見学会の案内を送る流れ。見学会のあとのフォローもあります
- 一斉配信（`/admin/broadcasts`）: 冬の完成見学会の案内、OB施主さま向けの点検案内など
- 1:1 チャット（`/admin/chats`）: 雪国らしい相談（屋根の形、断熱リフォーム、大雪で日程変更）
- 友だち（`/admin/friends`）: 新築検討、リフォーム検討、OB施主などのタグ

データを最初の状態に戻したいときは、`npm run db:seed` をもう一度実行し、`npm run dev` を起動し直します。

## 注意

- `.env` には本物のトークンやシークレットを入れないでください。
- `npx void deploy` は実行しないでください。Cloudflare にある本番の line-cast を上書きします。
