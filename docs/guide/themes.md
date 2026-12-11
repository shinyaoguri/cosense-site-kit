# テーマとテンプレート

テーマを**使う・調整する**ためのガイドです。テーマを 0 から**作る**場合は [docs/THEMES.md](../THEMES.md) を参照してください。

## 公式テーマ

| パッケージ | キャラクター | 主な用途 |
|---|---|---|
| `@cosense-site-kit/theme-default` | ニュートラルな汎用テーマ。`page` / `profile` / `collection`、ホーム / アーカイブ / タグ、Notion 風ホバー TOC、コードブロック copy ボタン。`light` / `dark` スキン | ドキュメントサイト、wiki、ノート公開、個人サイト |

theme-default は本体同梱（npm）の「ライブラリ型」テーマで、**唯一の公式テーマ**です。それ以外のテーマは **すべてサードパーティ** — ユーザが自由に作り、「Use this template」リポジトリとして共有するものです。

### 公式テーマで始める（Use this template）

始め方の手順は [README の「はじめる」](../../README.md#はじめる)を参照してください。公式の出発点は `default` テーマの「動くサイト」リポジトリです。テーマ本体は npm パッケージ `@cosense-site-kit/theme-default` から読み込むので（リポジトリには同梱しません）、`npm update` で改善にそのまま追従できます。リポジトリに置くのは設定（`cosense.config.ts` / `astro.config.ts` / `content.config.ts`）とデプロイ workflow だけ。

| テーマ | id | リポジトリ | 用途 |
|---|---|---|---|
| Default | `default` | [cosense-theme-default](https://github.com/shinyaoguri/cosense-theme-default) | 汎用・ドキュメント・個人サイト |

## ページテンプレート

WordPress のテンプレート階層と同じ発想で、**ページごとに違う見た目**を出せます。URL は `/<slug>` のまま、中身のレンダリングだけテーマが切り替えます。

### 仕組み

1. 各 Cosense ページには **`template: string`** が解決されます（中間モデルの一部）
2. テーマは `_dispatcher.astro` の中に `template名 → .astro コンポーネント` のレジストリを持ちます
3. `/[...slug]` のディスパッチャがその map を引いて、適切なテンプレートに `entry` を渡します

### テンプレートの指定方法（優先度順）

| 優先度 | 仕組み | 例 |
|---|---|---|
| 1 | ページ本文の `#template/<name>` タグ | `#template/profile` をページに付ける |
| 2 | `.site` YAML の `templates:` マッピング | `templates: { "About Me": profile }` |
| 3 | デフォルト | `page` |

タグが付いている場合はそれが勝ち、無ければ YAML のマッピング、それも無ければ `page` テンプレート。

### theme-default が提供するテンプレート

| 名前 | 用途 |
|---|---|
| `page` | 通常ページ（デフォルト）。タイトル + タグチップ + 本文 + backlinks |
| `profile` | プロフィール系。中央寄せヒーロー + 本文。タグチップなし |
| `collection` | データ駆動のリストページ（CV・業績一覧・作品集・リンク集など）。本文の最初の YAML コードブロックをセクション分けした一覧として描画し、項目がタグを持てば自動でフィルタチップが付く |

### ページごとの切り替え例

Cosense の `About Me` ページ本文に:
```
About Me

私についての説明...

#publish #template/profile
```

または、`.site` の YAML で一括:
```yaml
templates:
  "About Me": profile
  "Members":  members
  "Welcome":  landing
```

### カスタムテンプレートの作り方

既存テーマに 1 テンプレ追加するだけなら、`.astro` ファイルを 1 つ書いて `_dispatcher.astro` の `TEMPLATES` レジストリに登録するだけです（テーマのソースを手元に置く [vendored](#テーマのカスタマイズnpm-import-と-vendored) が前提）:

```astro
---
// my-theme/src/templates/landing.astro
import type { CollectionEntry } from "astro:content";
import Layout from "../components/Layout.astro";
interface Props { entry: CollectionEntry<"pages"> }
const { entry } = Astro.props;
---
<Layout title={entry.data.title}>
  <!-- 自由なマークアップ -->
</Layout>
```

```astro
---
// my-theme/src/templates/_dispatcher.astro に追加
import Landing from "./landing.astro";
const TEMPLATES = { page: Page, profile: Profile, landing: Landing };
---
```

未知のテンプレート名は `page` にフォールバックするので、Cosense 側のタイポでサイトが 500 を返すことはありません。

### doctor のサポート

`npm run doctor` は使われているテンプレートの内訳と、`.site` の `templates:` マッピングが解決するかを検証します:
```
✓ Template usage  3 templates in use
    · 6× page
    · 2× profile
    · 1× landing
✓ Template mapping titles  2 mapping(s) all resolve
```

## テーマのカスタマイズ：npm import と vendored

theme-default は **2 通り**にカスタマイズできます。`cosense.config.ts` はどちらでも共通です。

1. **npm import（既定。上記スターターのモード）** — `@cosense-site-kit/theme-default` を import するだけ。ルート・テンプレート・スタイルはパッケージ（`node_modules`）が提供し、改善は **`npm update` で追従**できます。見た目は `themeDefault({ ... })` の options（`nav` / `siteTitle` / `copyright` / `search` など）・`preset`（CSS 変数）・`.site` の `theme.skin` で調整します。このドキュメントサイト自身（[site/](../../site/)）もこのモードです。
2. **vendored（手動）** — さらに作り込みたいときは、テーマパッケージが同梱する `src/`（生の `.astro` テンプレート）を自分のリポジトリにコピーし、`astro.config.ts` から参照します。`.astro` を直接書き換えられますが、`npm update` の自動追従からは外れ、テーマ本体の改善は手動マージになります。

npm import の最小構成は 3 ファイルだけ:

```ts
// astro.config.ts
import { defineConfig } from "astro/config";
import cosense from "@cosense-site-kit/astro";
import themeDefault from "@cosense-site-kit/theme-default";

export default defineConfig({
  integrations: [
    cosense({ configFile: "./cosense.config.ts" }),
    themeDefault({ copyright: "You" }), // 見た目は options / preset / .site の theme.skin で調整
  ],
});
```

```ts
// src/content.config.ts
import { defineCollection } from "astro:content";
import { cosenseLoader, cosenseSchema } from "@cosense-site-kit/astro";

export const collections = {
  pages: defineCollection({
    loader: cosenseLoader({ configFile: "./cosense.config.ts" }),
    schema: cosenseSchema,
  }),
};
```

```bash
# dependencies は最新版をそのままインストール（pre-1.0 は caret が次の
# minor を拾わないため、ドキュメントにバージョンを書き写すと古い組み合わせに
# なりがち。npm install で揃えるのが安全）
npm install @cosense-site-kit/astro @cosense-site-kit/cli \
  @cosense-site-kit/core @cosense-site-kit/theme-default astro
```

3 つ目の `cosense.config.ts` は [設定とコマンド](commands.md#cosenseconfigts) を参照。

| | npm import（既定） | vendored（手動コピー） |
|---|---|---|
| テンプレの所在 | `node_modules`（読み取り専用） | リポジトリの `src/`（編集自由） |
| 見た目の作り込み | options / `preset`（CSS 変数） / `.site` の `theme.skin` | `.astro` を直接書き換え |
| テーマ改善の取り込み | `npm update` | 手動マージ |
| 向いている人 | 早く立ち上げ、本体更新に追従したい | デザインを本格的に作り込む |

迷ったら **npm import** のままで OK。テンプレートを本格的に作り込みたくなったら、テーマの `src/` を自分のリポジトリにコピーして vendored へ移行できます。`cosense.config.ts` と `.site` はそのまま使えます。別のテーマに切り替えるときは `astro.config.ts` の import をそのテーマパッケージに差し替えます。

## スキン（preset）

配色やフォントだけを変える「着せ替え」は、**新しいテーマパッケージを作らず preset で行います**。preset は `:root` の CSS 変数（デザイントークン）を上書きするだけのデータで、`.astro` を一切書く必要がありません。新テンプレと違って描画ロジックを複製しないので、保守コストが増えません。

**いちばん簡単な切り替え方（コード不要・ブラウザだけ）**: Cosense の `.site` ページの `code:site.yaml` に `theme.skin` を書くだけ。リポジトリもコードも触らず、次回のビルドで反映されます。

```yaml
# .site の code:site.yaml（Cosense 上＝ブラウザで編集）
theme:
  skin: dark        # 同梱: light / dark
```

`astro.config.ts` 側で `preset` を指定する開発者向けの方法もあります（既定のスキン）。両方ある場合は **`.site` の指定が優先**されます（運用者が Cosense だけで切り替えられるように）。

```ts
// astro.config.ts
import themeDefault, { presetDark } from "@cosense-site-kit/theme-default";

export default defineConfig({
  integrations: [
    cosense({ configFile: "./cosense.config.ts" }),
    themeDefault({ preset: presetDark }),   // ダークスキン
  ],
});
```

`preset` に渡せる形:

| フィールド | 用途 |
|---|---|
| `tokens` | `:root` の CSS 変数上書き（例 `{ "--color-bg": "#191919" }`）。`<html>` のインライン style として注入されるので stylesheet の順序に関係なく確実に勝つ |
| `colorScheme` | `"light"` / `"dark"`。`<html>` の color-scheme を設定し、スクロールバー等ネイティブ UI の配色を合わせる |
| `fontHref` | フォントの stylesheet URL を差し替える（`--font-*` トークンと併用） |
| `options` | nav / copyright などテーマ options の既定値。直接渡した options が優先 |

同梱 preset は `presetDark`（Notion 風の暖色を保ったダーク）。独自スキンは preset オブジェクトを書いて `preset:` に渡すだけです:

```ts
themeDefault({
  preset: {
    name: "sepia",
    tokens: { "--color-bg": "#faf4e8", "--color-text": "#433422" },
  },
});
```

## サードパーティ／自作テーマ

`default` 以外のテーマはすべてサードパーティです。誰でも「フレームワーク（`@cosense-site-kit/*`）に依存し、`@cosense-site-kit/theme-utils` で本文を描画する Astro Integration」を作り、テーマソースを同梱した **Use this template リポジトリ**として配布できます。

```bash
npx degit <user/repo> my-site   # 任意のテーマリポジトリを取得
```

テーマを一から作るときの出発点には、[cosense-theme-starter](https://github.com/shinyaoguri/cosense-theme-starter)（「Use this template」で取得できる template リポジトリ。[ライブデモ](https://shinyaoguri.github.io/cosense-theme-starter/)）があります。`theme/` に最小の骨組みだけを同梱した vendored テーマで、AI エージェント向けの `AGENTS.md`（コンテンツも構造も Cosense、リポジトリは見せ方だけ、という置き場の対応表）と、置き場の誤りやサブパスで壊れるリンクを検出する `npm run check` が付いています。

参考実装には、研究室向けテーマ [cosense-theme-lab](https://github.com/shinyaoguri/cosense-theme-lab)（メンバー / 研究テーマ / 業績 / お知らせ、独立ルートを inject する構造の異なるテーマ）もあります。**starter は「最小の出発点」、lab は「構造が違う完成テーマの見本」**という役割の違いで、骨組みは starter から始め、独立ルートやデータブロックなど構造の作り込みは lab を読む、という使い分けです。どちらも公式テーマではなく、サードパーティテーマです。

### テーマを自作する

新しいテーマを 0 から作る場合は **[docs/THEMES.md](../THEMES.md)** に完全ガイドがあります。`Integration として何を返すか` / `injectRoute の使い方` / `virtual module で options を渡す方法` / `pages collection と SiteStructure の読み方` / `tsup の設定` まで網羅。

データレイヤだけ簡単に説明すると、テーマは次の 3 つだけを消費します:

| インタフェース | 用途 | API |
|---|---|---|
| `pages` collection | 公開済みページ一覧 | `getCollection("pages")` |
| `virtual:cosense-site-kit/site` | `cosense.config.ts` の `site` ブロック | `import site from "..."` |
| `virtual:cosense-site-kit/structure` | `.site` ページの構造体 (推奨は `loadStructure()` 経由) | `@cosense-site-kit/theme-utils` |

頻出処理は `@cosense-site-kit/theme-utils` にあるので積極的に使ってください (`loadStructure`, `loadTitleToSlug`, `navHref`, `path`, `isPublicTag`, `isHiddenTag`, 共通 `Backlinks.astro`)。
