# デプロイ

ビルドは GitHub Actions の cron（デフォルトで 1 日 2 回）が定期実行し、GitHub Pages または Cloudflare Workers Static Assets に公開します。スターター（[cosense-theme-default](https://github.com/shinyaoguri/cosense-theme-default)）には workflow が同梱済みです。

## 生成されるファイル

`cosense-site deploy init` で次のファイルが生成されます:

- `.github/workflows/build.yml` — checkout → Cosense cache 復元 → `cosense-site fetch` → **`cosense-site doctor`（公開前ゲート）** → `astro build` → 別ジョブの `wrangler deploy` で Workers へ、または `actions/deploy-pages` で GitHub Pages へ公開
- `wrangler.jsonc`（Cloudflare 用のみ） — Workers Static Assets を `./dist` に向けた設定（404 ページ配信のための `not_found_handling: "404-page"` を含む）

ビルドは cron + `workflow_dispatch` の併用が前提です。Cosense は分単位で更新するものではないので、1 日 2 回で十分です。

### 公開前ゲート（doctor）

生成される workflow は fetch と build の間で `cosense-site doctor` を実行します。doctor は `fail` が 1 件でもあれば exit 1 でデプロイを止め、`warn` だけなら止めません（exit code の契約どおり）。ナビ参照切れ・リンク切れなどが壊れたまま公開されるのを既定で防ぎます。止めたくない運用では `deploy init --no-doctor` で外せます。**この機能より前に生成した既存サイト**は `deploy init --force` で再生成するとゲートが入ります。

### 取り込みの異常の見え方

GitHub Actions の中で `cosense-site fetch` / `cosense-site doctor` を実行すると、見つかった問題が実行ページに出ます（ワークフローの権限は要りません）:

- **注釈（Annotations）**: 実行ページの上部に、警告は ⚠️、公開を止めた問題と取り込みの失敗は ❌ として 1 件ずつ並びます
- **Summary**: 同じページの Summary に、何が起きたか・自分で Cosense 側で直せるものか（リンク切れ・`.site` の設定など）、フレームワーク側の問題か（`unsupported notation` = 未対応の記法）・どう直すかを日本語で書きます。リンク切れなどの詳細もここに並びます

ビルドが失敗（赤）した場合は、GitHub の既定の通知メールも届きます。一方で警告は、ビルドが成功したまま（緑）で出るのでメールは届きません。ときどき Actions タブの実行結果を開いて確認してください。リポジトリに Issue を立てて知らせる仕組みは [#222](https://github.com/shinyaoguri/cosense-site-kit/issues/222) で進めています。

`doctor --report <dir>` を付けると、同じ内容を `<dir>/health.json`（`status` は `ok` / `warn` / `fail` / `crashed`。ほかに問題の組み合わせを表す `fingerprint`）と `<dir>/health.md` にも書き出します。後続のステップで通知に使うためのものです。

### 依存のインストール

`package-lock.json` がコミットされていれば `npm ci`（lockfile どおりに固定）、無ければ `npm install`（cron のたびに範囲内の最新版を取り込む）を実行します。雛形は最新のフレームワークを追うため lockfile を gitignore しています。ビルドを再現可能にしたい場合は lockfile をコミットしてください。また checkout は `persist-credentials: false` なので、ビルド中のスクリプトから `GITHUB_TOKEN` は読めません。**以前に生成した既存サイト**は `deploy init --force` で再生成すると取り込めます。

### すぐ反映したいとき（手動リビルド）

cron は最大で半日ほど遅延します。Cosense を編集してすぐ公開したい場合は、生成された `build.yml` が `workflow_dispatch` を持つので、GitHub の **Actions タブ → 対象ワークフロー → Run workflow** から手動実行できます（差分 fetch のキャッシュが効くので速い）。Cosense には Webhook がないため、これが「今すぐ再ビルド」の標準手段です。

## GitHub Pages 用の追加設定

リポジトリの **Settings → Pages → Source** を **"GitHub Actions"** に切り替えます。これだけで OK です。

**base は自動検出されます**: 生成される workflow は `actions/configure-pages` が検出した base path / origin を `PAGES_BASE_PATH` / `PAGES_ORIGIN` としてビルドに渡し、`cosense.config.ts` がそれを `site.base` / `site.baseUrl` に取り込みます。そのため `<user>.github.io/<repo>/` 形式の project pages でも、**config を手で編集しなくても**サブパスが正しく効きます（フォークやリポジトリ改名で URL が変わっても追従。「改名したら CSS が当たらない」の典型原因を回避）。

明示したい場合（カスタムドメインなど、自動検出に任せたくないとき）だけ `cosense.config.ts` の `site.base` / `site.baseUrl` を設定します:

```ts
site: {
  baseUrl: "https://<user>.github.io",
  base: "/<repo>",                                    // 例: "/cosense-site-kit"
}
```

これで Astro の `base` 設定に渡り、内部リンク（`pathFor`）も自動で `/<repo>/...` プレフィックスを付けるようになります。

## Cloudflare Workers 用の追加設定

リポジトリ Secrets に2つ追加:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

トークンは依存をインストールするジョブには渡りません。build ジョブは `dist/` と `wrangler.jsonc` だけを artifact にして渡し、deploy ジョブはリポジトリを checkout せず、`npx wrangler@4 deploy` を npm から直接実行します。こうしておくと、依存のインストールスクリプトが `node_modules/.bin/wrangler` を差し替えても、トークンは読まれません。そのため deploy ジョブには、`wrangler.jsonc` と `dist/` 以外のファイルがありません。生成された assets 専用の設定に `main`（Worker スクリプト）などを足す場合は、それらも artifact に含めるようワークフローを調整してください。

## 404 ページ

存在しない URL 用の 404 ページはテーマが自動で用意します（`dist/404.html`）。**基本的に設定は不要**です。

- **GitHub Pages**: 追加設定なしで `404.html` を配信します。
- **Cloudflare Workers**: `cosense-site deploy init` が生成する `wrangler.jsonc` に `assets.not_found_handling: "404-page"` が入るので、新規サイトはそのまま動きます。**この機能より前に生成した既存サイト**だけ、設定を取り込むため一度だけ再生成してください:

  ```bash
  cosense-site deploy init --target cloudflare-workers --force
  ```

見た目はテーマ共通で、`themeDefault()` の CSS 変数や `preset`（配色）がそのまま 404 ページにも反映されます。ヘッダーと検索ボックスも表示されるので、迷った読者はそのまま検索やホームへ戻れます。

## セキュリティヘッダー

`@cosense-site-kit/astro` は、ビルド時に `dist/_headers` を書き出します。Cloudflare Workers はこのファイルを読み、全ページに次のヘッダーを付けます。

| ヘッダー | 値 |
|---|---|
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `Content-Security-Policy` | `frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; script-src 'self' 'wasm-unsafe-eval'` |

- **他サイトからの埋め込み**: `frame-ancestors 'self'` があるので、サイトを他サイトの iframe に埋め込むことはできません。
- **script の制限**: 実行できる script は、自サイトのファイルだけです（`'wasm-unsafe-eval'` は検索の Pagefind 用）。Cosense の本文などから HTML に script が紛れ込んでも、実行されません。このため、ビルドでは script を HTML に埋め込まず、すべて別ファイルとして出力します。style と画像の取得元は縛りません。
- **外部の script を使う場合**: Google Analytics などの解析タグや、Cloudflare のダッシュボードで有効にした Web Analytics（Cloudflare が HTML に自動で差し込みます）は、許可元を足すまで実行されません。統合のオプションで足してください:

  ```ts
  cosense({
    csp: {
      scriptSrc: [
        "https://static.cloudflareinsights.com", // Cloudflare Web Analytics
        "https://www.googletagmanager.com",      // Google Analytics
      ],
    },
  })
  ```

  GA の設定用のインライン script（`gtag('config', …)`）も実行されません。別ファイルに移すか、その `'sha256-…'` ハッシュを `scriptSrc` に足してください。script の制限そのものを外すには `csp: false` を指定します（他の 4 項目は残ります）。
- **カスタマイズ**: 自前の `public/_headers` を置くと、そちらがそのまま使われ、既定のファイルは書かれません。出力そのものを止めるには `cosense({ securityHeaders: false })` を指定します。
- **GitHub Pages**: レスポンスヘッダーを設定できないため、これらのヘッダーは付きません（`_headers` はただのファイルとして配信されるだけです）。

## サイトがサブディレクトリにある場合（`<repo>/site/` など）

```bash
cosense-site deploy init --working-directory site --repo-root ..
```

`--working-directory <dir>` を付けると、各ステップを `<dir>` にスコープしたワークフローが生成されます（`npm install` / `npx cosense-site fetch` / `npx astro build` はすべて `<dir>` で実行、キャッシュと `dist` のパスも `<dir>` 配下）。フレームワークは通常どおり npm から入るので、追加の設定は不要です。

> **注**: `--working-directory` は「サイトの場所」を指定するだけで、フレームワークをソースからビルドする挙動は含みません（両者は独立です）。このリポジトリ自身のように、フレームワークとサイトを 1 つの npm workspace に同居させてソースからビルドする構成は、内部用の `--framework-dev` フラグ（`--help` には非表示）で生成します。一般の利用者が使う必要はありません。
