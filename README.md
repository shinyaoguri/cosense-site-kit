# cosense-site-kit

[Cosense](https://scrapbox.io)（旧 Scrapbox）の公開プロジェクトから静的サイトを生成する、小さな SSG フレームワークです。Cosense で書き、GitHub Actions が定期ビルドして GitHub Pages または Cloudflare Workers に公開します。個人ページ・研究室サイト・授業サイトなどに使えます。

- **ライブ例**: 公式ドキュメントサイト自身がこれで作られています — <https://shinyaoguri.github.io/cosense-site-kit/>（データソース: <https://scrapbox.io/cosense-site-kit/>、設定: [site/](site/)）
- **ステータス**: pre-1.0。実プロジェクトで end-to-end の動作を確認済みです。
- **稼働状況**: 公式サイト・テンプレートのデモ・Cosense API を 5 分ごとに外から確かめています — <https://shinyaoguri.github.io/cosense-site-kit-status/>（[ADR 0009](docs/decisions/0009-status-page-upptime-separate-repo.md)）

> 本プロジェクトは非公式のコミュニティ製ツールであり、Cosense およびその運営会社とは提携・関係はありません。「Cosense」は各権利者の商標です。

## できること

- **Cosense を CMS として使う** — `#publish` を付けたページだけを公開
- **サイト構造をブラウザで編集** — ナビ・ホーム・ブログ・リダイレクトを Cosense の `.site` ページに YAML で書く
- **Cosense の記法をそのまま描画** — コードハイライト・数式（KaTeX）・テーブル・画像・YouTube 埋め込みなど（[対応記法](docs/guide/writing.md#対応している記法)）
- **公開前の自動チェック** — `doctor` がリンク切れや下書きの公開漏れを検出し、壊れたままのデプロイを止める
- **SEO・フィードを自動生成** — OpenGraph / Twitter Card / canonical / JSON-LD、`/sitemap.xml`・`/robots.txt`・`/feed.xml`（RSS 2.0）・404 ページ
- **見た目の切り替え** — ページごとのテンプレートと、ライト / ダークなどのスキン

## はじめる

**サイトを作りたいだけなら、このリポジトリを clone する必要はありません。** スターターテンプレート [cosense-theme-default](https://github.com/shinyaoguri/cosense-theme-default) から自分のリポジトリを作るのが最短で、ブラウザだけ・コードの編集なしで公開まで進めます。

**[→ テンプレートから新しいリポジトリを作る（Use this template）](https://github.com/shinyaoguri/cosense-theme-default/generate)**

流れは次の 4 ステップです（所要 5〜10 分。画面ごとの詳しい手順は[テンプレートの README](https://github.com/shinyaoguri/cosense-theme-default#readme) が正本です）:

1. **Use this template** で自分のリポジトリを作る（GitHub Pages を無料で使うなら Public）
2. **Settings → Secrets and variables → Actions → Variables** に `COSENSE_PROJECT`（公開 Cosense プロジェクト名）を登録
3. **Settings → Pages → Source** を「GitHub Actions」に変更
4. **Actions → Build and deploy → Run workflow** で初回ビルド。以降は 1 日 2 回の cron が自動で再ビルド

手元で見た目を調整しながら開発したい場合は、作ったリポジトリを clone するか、テンプレートを degit で取得します（Node.js 20 以上）:

```bash
npx degit shinyaoguri/cosense-theme-default my-site
cd my-site
npm install
COSENSE_PROJECT=<公開 Cosense プロジェクト名> npm run dev   # http://localhost:4321
```

テーマは npm パッケージとして読み込まれるので、`npm update` でフレームワークとテーマの改善をそのまま取り込めます。

## 基本の使い方

サイトができたら、あとは Cosense 側で書くだけです。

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

### 3. 反映を確かめる

Cosense の変更は次回の cron ビルド（1 日 2 回）で公開されます。すぐ反映したいときは **Actions → Run workflow** で手動実行します。手元では次のコマンドを使います。

| コマンド | 動作 |
|---|---|
| `npm run dev` | 開発サーバーで確認 |
| `npm run doctor` | 公開前の診断（リンク切れ・参照切れなど） |
| `npm run build` | `dist/` に静的サイトを生成 |

## 目的別の読み先

| やりたいこと | 読む場所 |
|---|---|
| どのページを・どう出すかを Cosense 側で決める | [Cosense での書き方](docs/guide/writing.md)（公開タグ・日付・URL）/ [`.site` ページ](docs/guide/site-page.md)（ナビ・ホーム・リダイレクト） |
| 見た目を変える | [テーマとテンプレート](docs/guide/themes.md)（ページテンプレート・スキン・npm import と vendored） |
| テーマを作る | [docs/THEMES.md](docs/THEMES.md) |
| 既存の Astro プロジェクトに後付けする・設定を細かく変える | [設定とコマンド](docs/guide/commands.md)（`cosense.config.ts`・doctor・CLI） |
| Cloudflare Workers に出す・配信設定を変える | [デプロイ](docs/guide/deploy.md)（404・セキュリティヘッダー含む） |
| 仕組みを知る | [アーキテクチャ](docs/architecture.md)（データの流れ・中間スキーマ） |
| このリポジトリ（フレームワーク本体）を開発する | [CONTRIBUTING.md](CONTRIBUTING.md) |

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
