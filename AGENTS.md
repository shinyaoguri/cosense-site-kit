# AGENTS.md

このリポジトリ固有の文脈だけを書く。使い方は [README](README.md) と [docs/guide/](docs/guide/)、開発手順・リリースフローは
[CONTRIBUTING](CONTRIBUTING.md)、テーマ自作は [docs/THEMES.md](docs/THEMES.md) が正本なので、
ここでは繰り返さず**作業前に読むべき場所と、読まないと踏む落とし穴**だけを置く。

<!-- repo-core:begin sha256=db4c0334333a 生成物。直すのは shinyaoguri/claude-plugins の plugins/repo-standards/core/core.md -->
## 共通の核

shinyaoguri のリポジトリに共通する最低限の規約。**食い違うときは、この節の外に書いたリポ固有の規約が優先する。**

1. 変更は Issue から始め、PR 本文の `Closes #N` で閉じる (コミット側に書くと squash で消える)。閉じる Issue が無い例外には `no-issue` ラベルを付ける。CI が紐づけを見ていないリポでは任意
2. main へは PR と CI を通してだけ入れる。直接 push・force push・検査の迂回をしない
3. ブランチは `<type>/<短い説明>`。PR タイトルとコミットは Conventional Commits (`<type>(<scope>): <要約>`。type は feat / fix / docs / refactor / test / chore / ci / perf / build)。squash merge なので、PR タイトルがそのまま履歴になる
4. 1 PR は 1 つの説明で筋が通る範囲にする。途中で見つけた問題は、根本原因が同じなら同じ PR で直し、違えば起票する
5. 着手したら Issue に `status: in progress` を付け、merge か中断で外す
6. プラン・経過・決定は、会話や記憶ではなく Issue / PR に残す。PR 本文には目的・変更点・確認方法を書く
7. 恒久的な設計判断は ADR に書く。置き場は既にある所 (無ければ `docs/decisions/`)、新しい番号はその決定を扱う Issue の番号にする
8. バグ修正は、失敗する再現テストを先に書く
9. 新しいゲート・フック・ラベル・ワークフローは、塞ぐ実害を Issue で示せるときだけ足す
10. 秘密情報・個人情報・実データを、コミットにも投稿にも載せない
11. エージェントの投稿と、新しく作る Issue / PR の本文には、末尾にエージェント名とモデルの署名を付ける
12. PR 本文が揃い、必須チェックがあるリポでは、指示を待たず `gh pr merge --auto --squash` を掛けてよい。人の判断を待つ PR は Draft にして、理由を先頭に書く
<!-- repo-core:end -->

## このリポジトリは何か

Cosense（旧 Scrapbox）の公開プロジェクトをデータソースにする SSG フレームワーク。
npm workspaces のモノレポで、`packages/*` を npm 公開し、`site/` は
それ自身を dogfooding した公式ドキュメントサイト。

## 検証コマンド（すべてルートで）

| コマンド | 用途 |
|---|---|
| `npm run build` | tsup で全パッケージをビルド。**`site/` は `dist` を参照するので先に必須** |
| `npm test` | vitest（純粋ユニット + Astro Container API のレンダリング） |
| `npm run typecheck` | 各パッケージの `tsc --noEmit`。theme-* は `astro check` も走る |
| `npm run lint` | `biome check .` |

CI (`ci.yml`) の `check` ジョブがこの 4 つを順に流す。**PR で走る必須チェックは `check` だけ**
（`build.yml` は cron/手動専用、CodeQL は skipping）。必須はルールセット
（`.github/rulesets/main-protection.json`）で強制され、`main` へは `check` が通った PR からしか入らない。
`GITHUB_TOKEN` で作られる「chore: version packages」PR には `pull_request` の CI が走らないので、
`release.yml` の `dispatch-ci` が `ci.yml` を起動し、その `report-status` が結果を
コミットステータス `check` として付ける（dispatch の check run は PR に紐づかず数えられないため。CONTRIBUTING の CI 構成）。

## 踏みやすい落とし穴

- **`.astro` の biome エラーは既知の偽陽性**。マークアップ内のシンボル使用を追えないため未使用
  import/変数が出る。`.ts` のエラーだけ見ればよい。
- **`npm run build` を忘れると `site/` の確認が古い dist で行われる**。テーマを直したのに
  反映されないときはまずこれ。
- **pre-push hook が changeset を強制する**。`packages/*/src/**` か `packages/*/package.json` を
  変更して `.changeset/*.md` を足していないと push が止まる。docs・CI・テストだけの変更なら
  `git push --no-verify` が正しい逃げ道（`.githooks/pre-push`）。
- **pre-1.0 の caret は minor を拾わない**。`^0.2.x` は `0.3.0` を取り込まないので、消費側へ届けたい
  変更は新機能でも patch bump にする（[ADR 0004](docs/decisions/0004-changesets-with-npm-trusted-publishing.md)）。
- **リリースは `npm publish` を手で叩かない**。changeset を書いて main に入れ、自動で開く
  「chore: version packages」PR をマージすると CI が OIDC で公開する。

## 設計上の約束（変更前に必ず）

- **Cosense API の知識は `packages/core/src/source/cosense/` と `packages/core/src/parse/scrapbox.ts`
  だけに置く**。theme / astro / cli から直接 `fetch()` したり scrapbox-parser の型を import しない
  （[ADR 0001](docs/decisions/0001-cosense-api-knowledge-confined-to-core.md)）。
- **`packages/core/src/schema/v1/` は公開コントラクト**。テーマはこの中間モデルしか消費しない
  （[ADR 0002](docs/decisions/0002-versioned-intermediate-schema.md)）。
- ロジックは純粋関数に切り出して `packages/*/test/` に vitest を足す。`.astro` は薄く保つ。

## 作業の記録先

- 設計判断 → [docs/decisions/](docs/decisions/)（ADR。状態 / 文脈 / 決定 / 影響の 4 節）
- 中長期の計画 → [docs/roadmap.md](docs/roadmap.md)
- 進行中の調査・残課題 → GitHub Issue とそのコメント（例: 全体レビューのトラッキング #89）

セッションの記憶はいつでも失われる前提で、経過はここに書き出す。
