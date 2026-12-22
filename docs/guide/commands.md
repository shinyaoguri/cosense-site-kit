# 設定とコマンド

## `cosense.config.ts`

サイトのリポジトリに置く設定ファイルです。スターターには同梱済みで、Cosense プロジェクト名はリポジトリ変数 `COSENSE_PROJECT` から読むので、ふだんは編集不要です。サイト名などを変えたいときに `site` ブロックを書き換えます。

```ts
import { defineCosenseSite } from "@cosense-site-kit/core";

export default defineCosenseSite({
  site: {
    title: "My Site",
    description: "...",
    baseUrl: "https://example.com",
    lang: "ja",
    base: "/",                                        // GitHub Pages のサブパス用、例: "/my-site"
  },

  source: {
    type: "cosense",
    project: "your-public-project",
  },

  publish: {
    default: "none",                                  // または "all"
    includeTags: ["publish"],
    excludeTags: ["draft", "private", "internal"],
  },

  routing: {
    slug: "metadata-or-encoded-title",                // または "title" / "encoded-title"
  },

  siteConfig: {
    page: ".site",                                    // null にすると機能を無効化
  },

  deploy: {
    target: "cloudflare-workers",                     // または "github-pages"
    schedule: "17 1,13 * * *",                        // 1日2回、毎時00分を避ける
  },
});
```

## 日常の操作（npm scripts）

スターターには npm scripts が用意されているので、ふだんは次のコマンドだけで完結します（内部で Astro と `cosense-site` CLI が動きます。CLI を直接覚える必要はありません）:

| コマンド | 動作 |
|---|---|
| `npm run dev` | 開発サーバー（http://localhost:4321）。Cosense から取得して描画 |
| `npm run build` | Cosense 取得 → `astro build` で `dist/` を生成 |
| `npm run fetch` | Cosense から取得して `.cosense-cache/` を更新（差分） |
| `npm run validate` | fetch せずに `cosense.config.ts` を検証・要約 |
| `npm run doctor` | 公開前診断（publish 結果・リンク切れ・構造参照）。CI ゲート向け |

## doctor

長期運用の観点で最も効くのが `npm run doctor` です。ナビの参照切れ・内部リンク切れ・draft タグの漏れ・公開ページ 0 件などを公開前に検出します。実行例:

```
Doctor report for "my-project"

  ✓ Pipeline warnings  none
  ✓ Publish rules produce pages  23 kept, 5 excluded
  ✓ Site-config page  ".site" parsed successfully
  ✗ Nav references resolve  1 nav reference(s) point to missing pages
      · "Contact" is not a published page
  ✓ Home reference resolves  home.page "Home" found
  ✓ Featured references resolve  2 featured item(s) all resolve
  ✓ Posts tag has content  4 page(s) tagged #post
  ✓ No orphan posts  every #post page is published
  ✓ Redirect destinations exist  no redirects
  ⚠ Internal page links resolve  1 link target(s) point to unpublished pages
      · "Old Topic" referenced by 2 page(s) ("Notes", "Roadmap")
  ✓ Links to uncreated pages  2 link target(s) not on Cosense (shown as plain text)
      · "読んだ本" referenced by 1 page(s) ("Reading")
      · "Someday" referenced by 1 page(s) ("Roadmap")
  ✓ Template usage  2 templates in use
      · 20× page
      · 3× profile
  ✓ Template mapping titles  1 mapping(s) all resolve
  ✓ No slug collisions  all slugs unique
  ✓ No draft leak  no excluded-tag pages published
  ✓ Site data lives in Cosense  no site data in the repository

Summary: 14 ok, 1 warn, 1 fail
```

内部リンクは、リンク先によって扱いが分かれます。

- **Cosense にはあるのに `#publish` が付いていないページへのリンク**は `Internal page links resolve` の `warn` になります。Cosense では読めるのにサイトではリンクにならず、ただの文字になるので、`#publish` の付け忘れの可能性が高いからです
- **Cosense にまだ無いページへのリンク**は `Links to uncreated pages` に一覧されるだけで、警告になりません。キーワードとしてリンクを張るのは Cosense でよく使う書き方で、サイトでも文字として表示されるだけだからです（判断の経緯は [ADR 0010](../decisions/0010-uncreated-page-links-are-not-warnings.md)）

最後の `Site data lives in Cosense` は、Cosense ではなくサイトのリポジトリ側を見る検査です。cosense-site-kit ではページやデータは Cosense 側に書くので、リポジトリに次のものがあると `warn` を出します（`git ls-files` に載るファイルだけを見ます。gitignore 済みの生成物は対象外）:

- `src/pages/` の下のページ本文（`.md` / `.mdx` / `.markdown` / `.mdoc` / `.html`）
- `src/content/` の下のファイル
- `src/` と `theme/`（vendored テーマの置き場）の下の Markdown（`.md` / `.mdx` / `.markdown` / `.mdoc`）
- `src/` と `theme/` の下のデータファイル（`.json` / `.yaml` / `.yml` / `.csv` / `.toml`）
- `src/content.config.*` が `astro/loaders`（`glob` / `file` ローダー）を使っている
- `src/content.config.*` に `cosenseLoader` で読み込まないコレクションがある（`defineCollection` の数が `cosenseLoader` の数より多い）

`.astro` や `.ts` などのコードは対象外なので、テーマを vendored で持ち込んでも警告は出ません。`warn` なので公開は止まりません。意図して置いているファイルなら無視して構いません（判断の経緯は [ADR 0007](../decisions/0007-site-data-lives-in-cosense-doctor-check.md)）。

この原則を CI で守らせたいテンプレートやサイトは、`cosense-site doctor --strict-repo-content` で実行します。この検査だけが `warn` ではなく `fail` になり、exit code 1 で止まります。ほかの検査の重さは変わりません。

`fail` が 1 件でもあれば exit code 1 を返すので、CI に組み込んで公開前ゲートとして使えます（生成される workflow は既定でこのゲートを持ちます。[デプロイ](deploy.md#公開前ゲートdoctor)）。

GitHub Actions の中で実行すると、問題を実行ページの注釈と Summary にも日本語の直し方付きで出します。`--report <dir>` で `health.json` / `health.md` を書き出せます（[取り込みの異常の見え方](deploy.md#取り込みの異常の見え方)）。生成される workflow はこれを `notify` ジョブに渡し、問題があればリポジトリに Issue を立てます（[異常の通知](deploy.md#異常の通知issue)）。

## 高度な使い方（`cosense-site` を直接呼ぶ）

上記スクリプトの実体は `cosense-site`（`@cosense-site-kit/cli`）です。テンプレートを使うなら意識不要ですが、**既存の Astro プロジェクトに後付けする**・**配信設定を生成し直す**ときだけ直接呼びます:

```
cosense-site init                 cosense.config.ts の雛形を生成
cosense-site deploy init          .github/workflows/build.yml と wrangler.jsonc を生成
                                  （target / schedule は cosense.config.deploy から。
                                   --no-doctor で公開前ゲートを、--no-notify で Issue 通知を外す）
cosense-site notify               ビルドの結果から site-health Issue を立てる・更新する・閉じる
                                  （GitHub Actions の notify ジョブ用）
```

`notify` は生成される workflow の `notify` ジョブが呼ぶもので、手で実行するものではありません。`--build-result` / `--deploy-result` に各ジョブの結果（`needs.<job>.result` の `success` / `failure` / `cancelled` / `skipped`）を、`--report <dir>` に `doctor --report` の出力先を渡します。環境変数 `GITHUB_TOKEN`（`issues: write`）と `GITHUB_REPOSITORY` を使います。何を通知するかは [異常の通知](deploy.md#異常の通知issue) を参照してください。

テンプレート（[cosense-theme-default](https://github.com/shinyaoguri/cosense-theme-default) を degit）には config も workflow も同梱済みなので、これらは通常不要です。ほかに `cosense-site fetch --export <file>`（中間モデル全体を JSON 出力）などの細かいフラグもあります。

## fetch キャッシュの仕組み

`.cosense-cache/pages/<shard>/<pageId>.json` に各ページの最新本文を保持します。`cosense-site fetch` は毎回 Cosense の一覧 API を呼んで `updated` タイムスタンプを比較し、変更されたページだけ本文を再取得します。キャッシュは `actions/cache` で CI 実行間にまたがって永続化され、ビルド中にネットワーク障害が起きても直前の cache でビルドを継続できます。

一覧の取得に成功するたびに、その一覧を `.cosense-cache/list.json` に記録します。Cosense 全体が止まっていて一覧 API がリトライ後も失敗した（ネットワーク断・5xx・429）ときは、この「最後に取得できた一覧」に載っていて本文がキャッシュにあるページだけでサイトを組み立て、そのことを警告として doctor とビルドのレポートに出します。キャッシュにしか残っていないページ（作者が削除したページなど）は、一覧に無いので復活しません。存在しない・非公開のプロジェクト（404）や、`list.json` が無いキャッシュでは、これまでどおりビルドを失敗させます。

ページの本文が 404 で取れなかったときは、一覧を取り直して確かめます。一覧から消えていれば（削除・改名）そのページだけを飛ばして続けます。一覧にまだ載っていれば Cosense の API の変更や不具合なので、ページの欠けたサイトを公開しないようにビルドを失敗させます。公開中のサイトは前回の内容のまま残ります。`@cosense-site-kit/*` を更新しても直らなければ、Issue で知らせてください。

`cosense-site fetch --force` でキャッシュを無視して全件再取得できます。

## 公開ページや `.site` が理由なく消えたとき

`cosense-site fetch` は成功するたびに、公開したページと `.site` を読めたかどうかを `.cosense-cache/published.json` に記録します。次のビルドで消えたものがあれば、Cosense での操作で説明できるかを確かめ、説明できなければ**ビルドを失敗させます**。公開中のサイトは前回の内容のまま残ります。

| 前回からの変化 | ビルド |
|---|---|
| ページを削除・改名した | 続ける |
| ページを編集して `#publish` を外した・`#draft` を付けた | 続ける |
| `cosense.config` の取得元・公開ルール・`.site` のページ名を変えた | 続ける（比べずに記録し直す） |
| 一覧に載っていないのに、ページはまだ Cosense にある | 止める |
| ページは編集されていないのに、公開対象から外れた | 止める |
| 前回は読めた `.site` が無い、または `code:site.yaml` を読めない | 止める |

止まったときは、まず `.site` を編集・改名・削除していないかを確かめてください。心当たりが無ければ Cosense の API か記法の変更なので、`@cosense-site-kit/*` を更新してからビルドし直します。

意図した変更なら、今の状態を新しい基準にします。

- 手元では `cosense-site fetch --accept-missing` を 1 回実行します
- GitHub Actions では、リポジトリの Actions → Caches で `cosense-cache` で始まるキャッシュを消してから、ワークフローを実行し直します（ページは全件取り直しになります）

`cosense-site doctor` と `astro build` も同じ基準と比べますが、記録は更新しません（判断の経緯は [ADR 0261](../decisions/0261-stop-builds-with-unexplained-losses.md)）。

## dev サーバの鮮度

`npm run dev` 中、パイプライン結果はプロセス内で共有・メモ化されますが、dev では約 30 秒の TTL が付きます。Cosense でページを編集したら、**最大 30 秒後のリロードで反映**されます（再取得は差分 fetch なので速い）。`cosense.config.ts` を編集した場合は、監視対象なので dev サーバが自動で再起動し反映されます。`.site` ページ由来のナビ・サイト構造の変更だけは起動時スナップショットのため、反映には再起動が必要です。なお起動時に Cosense へ到達できなくても失敗はメモ化されないので、回線が復旧すれば次のリロードで自動的に回復します。
