# 稼働管理アプリ（kadou-app）

クライアントごとの「契約した稼働量」と「実際の稼働」を、スマホと PC の両方から記録・確認するための Web アプリです。

- 公開 URL: https://kono-taka.github.io/kadou-app/
- このリポジトリには **画面のプログラムだけ** が入っています。稼働データは非公開リポジトリ [`kadou-kanri`](https://github.com/kono-taka/kadou-kanri) の `data/` に保存され、記録するたびに 1 件 1 コミットで履歴が残ります。
- サーバーはありません。ブラウザから GitHub API に直接読み書きします。

## 初回設定（端末ごとに1回）

1. アプリを開くと設定画面が出ます。「GitHub でトークンを作る」から fine-grained token を作成します。
   - Repository access: **Only select repositories** → `kadou-kanri` だけ
   - Permissions: **Contents → Read and write**
2. 作成したトークン（`github_pat_…`）を貼り付けて「接続」。
3. スマホは、PC で接続したあと ⚙ →「別の端末用リンクをコピー」で作ったリンクを自分のスマホで開けば設定完了です（リンクにはトークンが入っているので他人には送らないこと）。
4. スマホでは共有メニューの「ホーム画面に追加」でアプリのように使えます。

トークンは各端末のブラウザ（localStorage）にだけ保存されます。トークンの期限が切れたら同じ手順で作り直してください。

## 仕組み

| ファイル | 役割 |
| --- | --- |
| `index.html` / `app.js` | 画面 |
| `kadou.js` | 集計ロジック（`kadou-kanri` の Python 版と同じ規則） |
| `store.js` | GitHub Contents API での読み書き。他の端末と同時に保存した場合は読み直して再試行します |

## テスト

```sh
node --test tests/kadou.test.mjs
```
