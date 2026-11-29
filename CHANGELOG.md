# 変更の記録

版の番号は [セマンティック バージョニング](https://semver.org/lang/ja/) に従います。

## 次のバージョン

管理画面のホームをなくしました。ログインのあと、アカウントを選んだあと、ロゴ、`/admin` は、どれも友だち管理（`/admin/friends`）を開きます。ホームにあった配信クォータの残りとブロック数の前日比は、画面には出なくなりました。同じ値は API の `/api/line-accounts/delivery-health` で読めます。

## 0.1.0

最初の公開版です。

line-harness-oss v0.24.1 と同じ API とデータベースの形のまま、コードを書き直しました。管理画面は 53 画面あり、友だちが LINE の中で開く画面（LIFF）も入っています。line-harness-oss にあった認証の穴と不具合は直してあり、一覧は [README](README.md#line-harness-oss-との関係) の「line-harness-oss との関係」にあります。

### 更新のときにすること

line-harness-oss で使っていた D1 は、そのまま使えます。`db/migrations/0000_baseline.sql` は line-harness-oss と同じ形の表を作るので、既にある D1 では実行せず、適用済みとして記録してから配備してください。記録の仕方が分からないときは、Issue で相談してください。
