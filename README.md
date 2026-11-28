# cosense-site-kit

[Cosense](https://scrapbox.io)（旧 Scrapbox）の公開プロジェクトから静的サイトを生成する、小さな SSG フレームワークです。Cosense で書き、GitHub Actions が定期ビルドして GitHub Pages または Cloudflare Workers に公開します。個人ページ・研究室サイト・授業サイトなどに使えます。

- **ライブ例**: 公式ドキュメントサイト自身がこれで作られています — <https://shinyaoguri.github.io/cosense-site-kit/>（データソース: <https://scrapbox.io/cosense-site-kit/>、設定: [site/](site/)）
- **ステータス**: pre-1.0。実プロジェクトで end-to-end の動作を確認済みです。

> 本プロジェクトは非公式のコミュニティ製ツールであり、Cosense およびその運営会社とは提携・関係はありません。「Cosense」は各権利者の商標です。

## できること

- **Cosense を CMS として使う** — `#publish` を付けたページだけを公開
- **サイト構造をブラウザで編集** — ナビ・ホーム・ブログ・リダイレクトを Cosense の `.site` ページに YAML で書く
- **Cosense の記法をそのまま描画** — コードハイライト・数式（KaTeX）・テーブル・画像・YouTube 埋め込みなど（[対応記法](docs/guide/writing.md#対応している記法)）
- **公開前の自動チェック** — `doctor` がリンク切れや下書きの公開漏れを検出し、壊れたままのデプロイを止める
- **SEO・フィードを自動生成** — OpenGraph / Twitter Card / canonical / JSON-LD、`/sitemap.xml`・`/robots.txt`・`/feed.xml`（RSS 2.0）・404 ページ
- **見た目の切り替え** — ページごとのテンプレートと、ライト / ダークなどのスキン

## クイックスタート

GitHub で [cosense-theme-default](https://github.com/shinyaoguri/cosense-theme-default) の「Use this template」を押すか、CLI で雛形を取得します。

```bash
npx degit shinyaoguri/cosense-theme-default my-site
cd my-site
# cosense.config.ts を編集: source.project（公開 Cosense プロジェクト名）と site.title / site.baseUrl
npm install
npm run dev           # http://localhost:4321
```

テーマは npm パッケージとして読み込まれるので、`npm update` でフレームワークとテーマの改善をそのまま取り込めます。

## 基本の使い方

### 1. ページを公開する

Cosense のページに `#publish` を付けると公開されます。`#draft` を付けたページは `#publish` があっても公開されません。

```
About Me

私についての説明...

#publish
```

URL・日付・テンプレートもタグで指定できます → [Cosense での書き方](docs/guide/writing.md)

### 2. サイト構造を決める（任意）

Cosense にタイトル `.site` のページを作り、`code:site.yaml` を置きます。無くてもサイトは動きます。

```
code:site.yaml
 home:
   page: "About Me"
 nav:
   - { label: "About",  page: "About Me" }
   - { label: "GitHub", href: "https://github.com/you" }
```

使えるフィールドの一覧 → [`.site` ページ](docs/guide/site-page.md)

### 3. 確認して公開する

| コマンド | 動作 |
|---|---|
| `npm run dev` | 開発サーバーで確認 |
| `npm run doctor` | 公開前の診断（リンク切れ・参照切れなど） |
| `npm run build` | `dist/` に静的サイトを生成 |

GitHub に push すれば、同梱の workflow が 1 日 2 回ビルドして公開します。GitHub Pages なら **Settings → Pages → Source** を "GitHub Actions" にするだけです → [デプロイ](docs/guide/deploy.md)

## ドキュメント

| ガイド | 内容 |
|---|---|
| [Cosense での書き方](docs/guide/writing.md) | 公開タグ、公開日・更新日、URL（slug） |
| [`.site` ページ](docs/guide/site-page.md) | ナビ・ホーム・posts・favicon・リダイレクトの宣言 |
| [テーマとテンプレート](docs/guide/themes.md) | テンプレートの切り替え、スキン、npm import と vendored、サードパーティテーマ |
| [設定とコマンド](docs/guide/commands.md) | `cosense.config.ts`、npm scripts、doctor、CLI、キャッシュ |
| [デプロイ](docs/guide/deploy.md) | GitHub Pages / Cloudflare、404、セキュリティヘッダー |
| [テーマを自作する](docs/THEMES.md) | テーマ作者向けの完全ガイド |
| [アーキテクチャ](docs/architecture.md) | データの流れ、中間スキーマとバージョニング |

## パッケージ構成

| パッケージ | 役割 |
|---|---|
| `@cosense-site-kit/core` | fetch、cache、parse、normalize、schema、pipeline、doctor、config loader |
| `@cosense-site-kit/astro` | `cosense()` Integration、`cosenseLoader` Content Loader、`virtual:cosense-site-kit/site` & `structure` |
| `@cosense-site-kit/theme-utils` | テーマ作者向け共有ヘルパ (loadStructure / navHref / Backlinks 等) |
| `@cosense-site-kit/theme-default` | デフォルトテーマ (Layout、ページ、タグ、posts、ホーム) |
| `@cosense-site-kit/cli` | `cosense-site` バイナリ。GitHub Actions ワークフローと Cloudflare `wrangler.jsonc` のジェネレータも内蔵 |

## 開発・コントリビュート

このリポジトリ自体の開発（セットアップ、ビルド / テスト / lint、CI とリリースフロー）は [CONTRIBUTING.md](CONTRIBUTING.md) を参照してください。

## ライセンス

MIT
