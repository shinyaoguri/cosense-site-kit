# 設計判断の記録（ADR）

このディレクトリには、あとから「なぜこうなっているのか」を再構成できるようにするための
Architecture Decision Record を置く。実装を読めば分かることではなく、**選ばなかった選択肢と、
その判断を覆すべき条件**を残すのが目的。

## 書き方

- ファイル名は `NNNN-短い英語の要約.md`（番号はその決定を扱う Issue の番号。0010 までは連番。再利用しない）
- 4 節構成: **状態 / 文脈 / 決定 / 影響**
- 状態は `採用` / `廃止` / `置換（→ NNNN）` のいずれか。決定を覆したときは元の ADR を消さず、
  状態を更新して新しい ADR から参照する
- 1 ADR = 1 判断。実装 PR と同じタイミングで書き、PR から参照する

## 一覧

| # | 状態 | 決定 |
|---|---|---|
| [0001](0001-cosense-api-knowledge-confined-to-core.md) | 採用 | Cosense API の知識を `core` に隔離する |
| [0002](0002-versioned-intermediate-schema.md) | 採用 | バージョン付き中間スキーマをテーマ向けの公開コントラクトにする |
| [0003](0003-npm-workspaces-monorepo.md) | 採用 | npm workspaces のモノレポで配布物とドキュメントサイトを同居させる |
| [0004](0004-changesets-with-npm-trusted-publishing.md) | 採用 | リリースは changesets + npm trusted publishing (OIDC) に任せる |
| [0005](0005-theme-distribution-npm-import-and-vendored.md) | 採用 | テーマは npm import と vendored の 2 モードで配布する |
| [0006](0006-sitesource-abstraction.md) | 採用 | データソースを `SiteSource` インターフェースの背後に置く |
| [0007](0007-site-data-lives-in-cosense-doctor-check.md) | 採用 | サイトのデータをリポジトリに置いたら `doctor` が警告する（CLI 側・warn のみ） |
| [0008](0008-site-health-issue-notification.md) | 採用 | サイトの異常は利用者自身のリポジトリの Issue で知らせ、判定は npm の CLI に置く |
| [0009](0009-status-page-upptime-separate-repo.md) | 採用 | 公式サイトの稼働監視は Upptime を専用リポジトリで動かし、本体とテンプレートには置かない |
| [0010](0010-uncreated-page-links-are-not-warnings.md) | 採用 | Cosense にまだ無いページへのリンクは `doctor` の警告にしない（非公開ページへのリンクだけ警告する） |
| [0261](0261-stop-builds-with-unexplained-losses.md) | 採用 | 公開ページや `.site` が理由なく消えたビルドは止める（しきい値を使わず、著者の操作で説明できるかで判定する） |

> これらは既に実装済みの判断を、記録が無いまま運用されていたため遡って書き起こしたもの。
> 以降の設計判断は、決定した PR と同じタイミングで追加する。
