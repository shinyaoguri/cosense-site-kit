# 0008. サイトの異常は利用者自身のリポジトリの Issue で知らせ、判定は npm の CLI に置く

## 状態

採用

## 文脈

テンプレート（cosense-theme-default）から作ったサイトは、GitHub Actions の cron で Cosense から取り込んで
公開し続ける。コンテンツは Cosense で編集されて PR を通らないので、壊れた編集（リンク切れ・`.site` の誤り・
未対応の記法）に気付く機会は cron のビルドしかない（#222）。

- ビルドが赤になれば GitHub の既定のメールが cron の最終編集者に届く。届かないのは、**緑のまま出る警告**のほう
- PR 1（#223）で警告を実行ページの注釈と Job Summary に出したが、実行ページを開かない限り見えない
- **ワークフローはテンプレートから作った時点でコピーされ、以後テンプレートを直しても既存の利用者には届かない**。
  一方 npm パッケージは lockfile が gitignore 済みで、cron のたびに最新の patch が入る
- 利用者はコードを書かない人も想定する。Slack の Webhook のような追加の設定は求められない

通知先と、ロジックの置き場には次の候補があった。

- **Slack / Discord の Webhook** — 利用者に Secret の登録を求める。設定しない人には届かない（#224 で別途扱う）
- **ワークフローの YAML に `gh issue create` を書く**（ogurilab.org の `deploy.yml` が実例）— 動くが、
  文面・重複抑止・復旧時の close を直すたびに全利用者の YAML を直してもらう必要がある
- **ビルドジョブの中で Issue を立てる** — `issues: write` の token が、サイトの依存ツリー（astro ほか多数）の
  install script やビルドから読める（#185 で Cloudflare の token について同じ理由で分けた）

## 決定

**通知先は利用者自身のリポジトリの Issue（ラベル `site-health`）にし、判定・文面・重複抑止はすべて
`@cosense-site-kit/cli` の `cosense-site notify` に置く。** YAML は結果を渡すだけの薄いフックに留める。

- **Issue に集約する**: 所有者は自分のリポジトリを既定で Watch しているので、設定なしでメールとモバイルに届く。
  Secret も要らない。open な Issue は 1 件に保ち、問題が変わったときだけコメントし、復旧したらコメントして閉じる
- **重複抑止の状態は Issue の中に持つ**: 問題の組み合わせ（`health.json` の `fingerprint` に、どこで止まったかの
  種類を前置したもの）を HTML コメントのマーカーとして本文とコメントに埋め、次の実行はそれを読む。
  外部の保存先（キャッシュ・リポジトリへのコミット）を使わない。マーカーは Issue を立てたアカウント
  （Actions の bot）のものだけを読み、公開リポジトリで第三者が貼ったマーカーに左右されない
- **手で閉じた Issue は蒸し返さない**: open な Issue が無いときは直近に閉じた Issue を見て、マーカーが今回と同じなら
  黙る（承知の上で閉じた、と読む）。自動で復旧したときはマーカーを `recovered` で上書きするので、再発は新しく起票する
- **通知ジョブを依存のインストールから隔離する**: `notify` ジョブは checkout も `npm install` もせず、
  `npx --yes -p @cosense-site-kit/cli@0` で CLI だけを取得し、`permissions` は `issues: write` だけを持つ。
  `@0` で 0.x の最新を取るので、通知ロジックの改善は YAML を変えずに既存の利用者へ届く
- **ビルドジョブから渡すのは doctor の報告だけ**（artifact `site-health`）。notify は `health.json` を厳格に検証し
  （`fingerprint` が 16 桁の 16 進数でなければ報告なしとして扱う）、本文の `@` を改めて無害化する。
  ビルドジョブはサイトの依存を実行するので、その出力を信用しきらない
- **通知のせいでビルドを赤にしない**: Issues が無効・権限不足・API の失敗は `::warning::` の注釈にして exit 0。
  `npx` 自体の失敗（レジストリ障害、`notify` を知らない古い CLI）は YAML の `continue-on-error` で吸収する
- **取り消した実行は何もしない**: `cancelled` / `skipped` はサイトの状態について何も言っていないので、
  起票も close もしない

## 影響

- `deploy init` の生成物は既定で `notify` ジョブを持つ（`--no-notify` で外せる）。dogfood の `build.yml` も同じ形にし、
  notify ジョブと報告のアップロードが生成物と一致することをテストで確かめる
- 既存の利用者のリポジトリには、YAML を 1 回直すまで Issue は届かない（権限 `issues: write` が無いため）。
  それまでは #223 の Summary と注釈が届く。手順は `docs/guide/deploy.md` の「異常の通知」に置き、
  テンプレートへの導入は #222 の PR 3 で行う
- `notify` の判定を変えると、次の `npm install` で全利用者の挙動が変わる。判定表は
  `packages/cli/test/notify.test.ts` で固定している
- **覆す条件**: GitHub が `GITHUB_TOKEN` から Issue を作る仕組みを制限した場合や、`@0` の追従で通知が壊れる事故が
  起きた場合は、バージョンを固定するか、kit が提供する再利用可能な workflow（`workflow_call`）に寄せることを再検討する
