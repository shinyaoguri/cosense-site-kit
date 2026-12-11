# 0009. 公式サイトの稼働監視は Upptime を専用リポジトリで動かし、本体とテンプレートには置かない

## 状態

採用

## 文脈

公式ドキュメントサイトとテンプレート（cosense-theme-default）のデモサイトが外から見て動いているかを、
継続して確かめる仕組みが無かった（#242）。

- ビルドの赤は GitHub の通知メールで分かる。しかし配信側の障害（GitHub Pages の不調、404 化、base の取り違えで
  CSS が当たらない）は、**ビルドが緑のままでも起きる**
- データ源の Cosense API が落ちているかは、cron のビルドが失敗して初めて間接的に分かる。
  週次の `upstream-canary.yml` が見ているのは API の**形**の変化で、可用性は見ていない
- ADR 0008 の `site-health` の Issue は、ビルドの**中身**の異常（取り込みの警告）を知らせる。外から見た可用性は扱わない

監視には Upptime（GitHub Actions の定期実行で URL を確かめ、障害を Issue にし、GitHub Pages にステータスページを出す）を使う。
アカウントも運用も増やさず、設定がリポジトリに残るため。同じ作者の p5stage でも同じ構成で動いている
（`shinyaoguri/p5stage-status`）。決めるべきは置き場所で、候補は次の 3 つだった。

| 案 | 判断 | 理由 |
|---|---|---|
| このリポジトリに同居 | ✗ | Upptime は 5 分ごとに既定ブランチへ直接コミットする。`main-protection` ルールセット（PR 必須・`check` 必須）と両立しない。GitHub Pages もドキュメントサイトが使っているので、ステータスページを置けない。仮に置けても、コミット履歴とリリース PR が監視ログで埋まる |
| テンプレートに同梱 | ✗ | テンプレートから作った全サイトに、監視と `GH_PAT` の設定を負わせることになる。Pages もサイト本体と取り合う。Upptime 自体がテンプレートリポジトリなので、使いたい利用者は自分で作れる |
| 専用リポジトリ | ○ | Upptime の想定どおりの使い方。監視の履歴・障害 Issue・ステータスページが本体と分かれる |

## 決定

**Upptime のテンプレートから専用の公開リポジトリ [`shinyaoguri/cosense-site-kit-status`](https://github.com/shinyaoguri/cosense-site-kit-status) を作り、
そこで監視とステータスページ（<https://shinyaoguri.github.io/cosense-site-kit-status/>）を持つ。**
本体のリポジトリとテンプレートには監視を置かない。

- **監視するもの**（`.upptimerc.yml`）:

  | 項目 | URL | 意図 |
  |---|---|---|
  | ドキュメントサイト | `https://shinyaoguri.github.io/cosense-site-kit/` | 本体の dogfood サイト |
  | テンプレートのデモ | `https://shinyaoguri.github.io/cosense-theme-default/` | 利用者が最初に見るサイト |
  | Cosense API | `https://scrapbox.io/api/projects/cosense-site-kit` | データ源。ビルドの失敗が上流由来かを切り分ける |
  | GitHub | `https://www.githubstatus.com/api/v2/status.json` | 配信とビルドの基盤。GitHub の API は叩かず、公開ステータスだけを見る |

- **サイトの 2 件は本文も見る**: 応答に base 付きの Astro 資産パス（`/cosense-site-kit/_astro/` など）が無ければ
  down にする（`__dangerous__body_down_if_text_missing`）。200 のままの base の取り違えと空の応答を拾うため。
  ページ名や `Featured` 節のようなコンテンツ由来の文字列は使わない。Cosense の編集で誤報が出るため
- **通知は Upptime が開く障害 Issue の GitHub 通知で受ける**。別の通知先は置かない
- **独自ドメインは使わない**。`github.io` のサブパスで公開する
- **利用者のサイトの監視は提供しない**。[docs/guide/deploy.md](../guide/deploy.md) で、Upptime から自分で別リポジトリを作る方法を案内するだけにする

## 影響

- 監視の設定変更は `cosense-site-kit-status` の `.upptimerc.yml` を直す。このリポジトリの PR とルールセットは通らない
- 既知の限界:
  - Actions の定期実行は遅延・間引きがあり、5 分ちょうどには走らない。短い障害は検出し損ねうる
  - 確認は GitHub の実行環境 1 か所から行う。地域を限った障害は見えない
  - GitHub が落ちると監視も止まる。GitHub 自体の状態は githubstatus.com の項目で見る
  - **サイトが古いまま更新されないことは見えない**。cron のビルドが止まっても古いページは 200 を返し続ける。
    これは ADR 0008 の通知と、ビルド失敗時の通知メールの範囲とする
  - 本文の判定は Astro のビルド出力の形に依存する。テーマが CSS をすべてインライン化するなど、`_astro/` へのリンクが
    消える変更をしたら、判定の文字列を見直す（誤って down になる）
- `GH_PAT`（`cosense-site-kit-status` だけを対象にした fine-grained PAT）の失効で監視が止まる。失効時は作り直す
- **覆す条件**: 複数地域からの確認や、短い障害の検出が必要になったら、外部の監視 SaaS への乗り換えを検討する。
  公式サイトを独自ドメインに移したら、監視の URL と本文の判定文字列を合わせて直す
