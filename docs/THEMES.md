# テーマを自作する

cosense-site-kit のテーマは **Astro Integration の薄いラッパ** です。「テーマ」と聞くと CSS だけのものを想像しがちですが、ここでのテーマは **URL の構造 (どのページがどの URL になるか) も含めて決める** ものを指します。WordPress でいう "テンプレート階層" に近い役割です。

本ドキュメントは、`theme-default` を読みながら自作するときのリファレンスです。最小実装から始めて、機能を追加していく順で説明します。

テーマを**使う・調整する**だけなら（テンプレートの切り替え・スキン・npm import と vendored の選び方）、先に [テーマとテンプレート](guide/themes.md) を参照してください。

---

## 目次

1. [テーマとは何か](#テーマとは何か)
2. [最小のテーマ](#最小のテーマ)
3. [パッケージ構成](#パッケージ構成)
4. [データレイヤ](#データレイヤ)
   - [`pages` collection](#pages-collection)
   - [`virtual:cosense-site-kit/site`](#virtualcosense-site-kitsite)
   - [`virtual:cosense-site-kit/structure`](#virtualcosense-site-kitstructure)
   - [`@cosense-site-kit/theme-utils`](#cosense-site-kittheme-utils)
5. [ルートの登録](#ルートの登録)
6. [テンプレートディスパッチ](#テンプレートディスパッチ)
7. [テーマオプション](#テーマオプション)
8. [Inline / PageContent の実装](#inline--pagecontent-の実装)
9. [スタイル](#スタイル)
10. [型シム](#型シム)
11. [ビルド設定](#ビルド設定)
12. [配布チェックリスト](#配布チェックリスト)

---

## テーマとは何か

cosense-site-kit のテーマは Astro Integration として実装され、次の3つを提供します:

1. **ルート**: `/`, `/<slug>`, `/tags/[tag]` 等を `injectRoute()` で Astro に登録
2. **テンプレート**: 各ルートに対応する `.astro` ファイル群
3. **見た目**: CSS と HTML マークアップ

データは framework が用意した3つのインタフェースから取得します:

| インタフェース | 内容 | API |
|---|---|---|
| `pages` collection | 公開済みページ一覧 (1ページ = 1エントリ) | `getCollection("pages")` |
| `virtual:cosense-site-kit/site` | `cosense.config.ts` の `site` ブロック (title / baseUrl / lang 等) | `import site from "..."` |
| `virtual:cosense-site-kit/structure` | `.site` ページの YAML から解析された `SiteStructure` (nav / home / posts / templates 等) | `import structure from "..."` |

テーマは **Cosense API を直接触らず**、これらだけを消費します。

---

## 最小のテーマ

`/` と `/<slug>` だけ提供する最小のテーマ（動く実物から始めたいなら、[cosense-theme-starter](https://github.com/shinyaoguri/cosense-theme-starter) を「Use this template」で取得して `theme/` を書き換えるのが早道です。[配布と発見](#配布と発見テーマリポジトリ)を参照）:

```ts
// src/index.ts
import type { AstroIntegration } from "astro";
import { fileURLToPath } from "node:url";

export default function themeMinimal(): AstroIntegration {
  // .astro / .css は tsup でバンドルされないので、dist/index.js から
  // ../src/<path> として参照する。
  const here = (p: string) =>
    fileURLToPath(new URL(`../src/${p}`, import.meta.url));

  return {
    name: "my-theme",
    hooks: {
      "astro:config:setup": ({ injectRoute }) => {
        injectRoute({ pattern: "/", entrypoint: here("templates/home.astro") });
        injectRoute({ pattern: "/[...slug]", entrypoint: here("templates/page.astro") });
      },
    },
  };
}
```

```astro
---
// src/templates/page.astro
import { getCollection, type CollectionEntry } from "astro:content";

export async function getStaticPaths() {
  const pages = await getCollection("pages");
  return pages.map((entry) => ({
    params: { slug: entry.data.slug },
    props: { entry },
  }));
}

const { entry } = Astro.props as { entry: CollectionEntry<"pages"> };
const page = entry.data;
---
<html>
  <body>
    <h1>{page.title}</h1>
    <pre>{JSON.stringify(page.blocks, null, 2)}</pre>
  </body>
</html>
```

`home.astro` も同様。これで cosense-site-kit が用意した `pages` collection を消費する Astro テーマとして成立します。

---

## パッケージ構成

```
packages/my-theme/
  package.json
  tsconfig.json
  tsup.config.ts
  src/
    index.ts                  # Integration 本体
    astro-shims.d.ts          # 開発時の型シム
    virtual/
      site.d.ts               # virtual:cosense-site-kit/site の型シム
      structure.d.ts          # virtual:cosense-site-kit/structure の型シム (theme-utils 経由なら不要)
      options.d.ts            # 自分のテーマの options の型シム
    components/
      Layout.astro              # head + Header + slot + Footer
      Header.astro              # サイトナビ
      Footer.astro              # フッタ
    templates/
      _dispatcher.astro         # /<slug> をテンプレ振り分け
      home.astro                # /
      page.astro                # default テンプレ
      profile.astro             # オプション例
      collection.astro          # オプション例（YAML block 駆動の一覧ページ）
      tag.astro                 # /tags/[tag]
    styles/
      global.css
    lib/                        # 補助関数 (必要なら)
```

`PageContent.astro` / `Inline.astro` は `@cosense-site-kit/theme-utils/components/` から **そのまま import するのを推奨** します。Cosense AST → HTML マッピングはテーマ毎に持つ意味がなく、parser に新しいノードが増えた時の追随コストが下がります。レイアウト・配色・ナビなどテーマらしさが出る部分（Layout / Header / Footer / global.css）に集中してください。

最小限なら `templates/` と `components/Layout.astro` だけでも作れますが、`theme-default` を参考にすると着地点が見えやすいです。

---

## データレイヤ

### `pages` collection

公開済み (`#publish` タグ付き、`excludeTags` に該当しないもの) Cosense ページが入った Astro Content Collection です。1ページ = 1エントリ、`entry.data` の型は `CosenseSitePage`:

```ts
interface CosenseSitePage {
  schemaVersion: "1";
  id: string;            // Cosense の内部 ID
  title: string;         // ページタイトル
  slug: string;          // URL 用スラッグ (assignSlugs() の結果)
  sourceUrl: string;     // https://scrapbox.io/proj/Title
  template: string;      // resolveTemplate() の結果 (デフォルト "page")
  createdAt?: string;    // Cosense の生タイムスタンプ (ISO)
  updatedAt?: string;
  publishedAt?: string;  // 表示用の公開日。#published/YYYY-MM-DD で上書き可、
                         // 無指定は createdAt にフォールバック。並び順・表示はこちらを使う
  modifiedAt?: string;   // 表示用の更新日 (#updated/... / updatedAt)
  summary?: string;      // 1段落目のテキスト
  image?: string;        // 本文先頭の画像 URL (OG カード用)
  tags: string[];        // #publish も含む生のタグ配列
  links: string[];       // [Other Page] で参照したタイトル一覧
  backlinks: string[];   // このページにリンクしている他ページのタイトル
  authors?: string[];    // 執筆・編集ユーザー名
  draft?: boolean;       // dev プレビューでのみ true (本番ビルドには現れない)
  blocks: CosenseBlock[]; // パース済み本文
}
```

利用例:

```ts
import { getCollection } from "astro:content";

const all = await getCollection("pages");
const recent = all
  .filter((e) => e.data.tags.includes("blog"))
  // 並び順は表示用の publishedAt を使う（createdAt/updatedAt は生タイムスタンプ）
  .sort((a, b) =>
    (b.data.publishedAt ?? "").localeCompare(a.data.publishedAt ?? ""),
  )
  .slice(0, 10);
```

### `virtual:cosense-site-kit/site`

`cosense.config.ts` の `site` ブロックを返す virtual module です。タイトルやベース URL を取得する用途で、操作者がテーマと cosense.config.ts に二度同じ値を書かなくて済みます。

```ts
import site from "virtual:cosense-site-kit/site";
// site.title, site.description?, site.baseUrl, site.lang, site.base
```

### `virtual:cosense-site-kit/structure`

`.site` ページの `code:site.yaml` を解析した `SiteStructure` を返します:

```ts
interface SiteStructure {
  home?: { page: string };
  favicon?: string;               // Cosense title (→ その画像) または http(s) URL
  nav: NavItem[];                 // [{ label, page }] or [{ label, href }]
  posts?: { tag: string; limit?: number; route?: string };
  featured: string[];             // Cosense title 配列
  redirects: Record<string, string>;
  templates: Record<string, string>;  // title -> template name
  // .passthrough() なのでテーマ独自セクションも保持される
}
```

直接 import するより、後述の `@cosense-site-kit/theme-utils` の `loadStructure()` を使うのがおすすめ (将来の互換性のため)。

### `@cosense-site-kit/theme-utils`

テーマで頻出する処理をまとめたヘルパパッケージ:

```ts
import {
  loadStructure,      // () => Promise<SiteStructure>
  loadTitleToSlug,    // () => Promise<Map<title, slug>>
  navHref,            // (item, titleToSlug) => string (BASE_URL 自動付与)
  path,               // (slug) => string (BASE_URL を前置)
  formatDate,         // (iso) => "YYYY-MM-DD" | undefined
  pageMetaDates,      // ({ tags, publishedAt, modifiedAt }) => 表示する日付
  hasTag,             // (tags, tag) => boolean — 大文字小文字を無視して照合
  isPublicTag,        // (name) => boolean — /tags/<name> に出すべきか
  isHiddenTag,        // (name) => boolean — publish/draft 等の制御タグ
  tagSlug,            // (name) => string — /tags/<slug> の slug (小文字化)
  groupByTag,         // (items, tagsOf) => { slug, label, items }[] — タグページの元
  buildSitemap,       // (urls) => sitemap.xml 本文
  buildRssFeed,       // (opts) => RSS 2.0 本文
  buildRobotsTxt,     // (opts) => robots.txt 本文
} from "@cosense-site-kit/theme-utils";

import Backlinks from "@cosense-site-kit/theme-utils/components/Backlinks.astro";
import PageMeta from "@cosense-site-kit/theme-utils/components/PageMeta.astro";
```

| 関数 | 用途 |
|---|---|
| `loadStructure()` | テーマ内で `.site` 設定を読む。サイトに `.site` が無い場合は空の structure を返す (例外を出さない) |
| `loadTitleToSlug()` | `.site` の `nav: [{ label, page }]` 等で参照される Cosense title を、実際の URL slug に変換するための map |
| `navHref(item, titleToSlug)` | `page` 形式と `href` 形式の両方を解決して URL を返す。`/blog` のようなサイト相対パスは `BASE_URL` を自動で前置 |
| `path(slug)` | `pathFor(slug, BASE_URL)` の thin wrapper。GitHub Pages の subpath デプロイでも壊れない |
| `formatDate(iso)` | ISO 文字列を `YYYY-MM-DD` (UTC) に整形。`undefined` はそのまま返すので `&&` でガードできる |
| `pageMetaDates({ tags, publishedAt, modifiedAt, show })` | 日付行に**何を出すか**の判定（`#no-date` の尊重、更新日は公開日と違う日のときだけ）。日付行を自作するときはこれを通す。マークアップごと任せられるなら `<PageMeta>` の方が安全 |
| `hasTag(tags, tag)` | タグの有無を**大文字小文字を無視して**判定。`.site` の `posts.tag` など著者が設定したタグの照合は必ずこれを使う |
| `isPublicTag` / `isHiddenTag` | inline rendering で `#publish` 等の制御タグを非表示にし、`template/<name>` 等の名前空間付きタグや、URL の 1 セグメントにできない名前（`..`・`100%`・`a?b` など、core の `isSafePathSegment` で判定）のタグは tag chip だけ抑制する。`/tags/[tag]` のルートを作るときも、このフィルタを通すこと（通さないとビルドが落ちる） |
| `tagSlug(name)` / `groupByTag(items, tagsOf)` | タグページの URL と束ね方。Cosense は `#Post` と `#post` を同じタグとして扱うので、`/tags/<slug>` の slug は `tagSlug()` で小文字にそろえ、リンクは `path(\`tags/${tagSlug(name)}\`)` で組む。`groupByTag()` は `isPublicTag` を通ったタグを表記違いごと 1 つに束ね、見出し用の `label`（最も多い表記。同数なら先に出た表記）と `items`（各 1 回・入力順）を返す。`/tags/[tag]` の `getStaticPaths` と sitemap はこれを使う（生の表記でまとめると一覧が 2 つに割れ、macOS など大文字小文字を区別しないファイルシステムでは出力が衝突して片方が消える。[#232](https://github.com/shinyaoguri/cosense-site-kit/issues/232)） |
| `buildSitemap` / `buildRssFeed` / `buildRobotsTxt`（＋ `escapeXml`） | 依存なしの XML/テキスト生成関数。`/sitemap.xml`・`/feed.xml`・`/robots.txt` のエンドポイントを自作テーマに足すのに使う（theme-default の `templates/*.ts` が実装例） |

`Backlinks.astro` はそのまま使える共有コンポーネント (`<Backlinks backlinks={page.backlinks} />`)。本文の YouTube 埋め込み・ネストリスト・リッチなテーブルセルは `PageContent` が内部で処理する（`youtubeEmbedSrc` / `buildListTree` も export されているが、通常は直接呼ぶ必要はない）。

#### 日付・メタ行は `<PageMeta>` に任せる

日付行を `<time>` から自作すると、**`#no-date` の尊重を落としやすい**（実際に fork テーマで起きた: [#126](https://github.com/shinyaoguri/cosense-site-kit/issues/126)）。`<PageMeta>` はページのタグを受け取って制御タグを自分で解釈するので、テーマ側が `#no-date` の存在を知らなくても効きます。

```astro
---
import PageMeta from "@cosense-site-kit/theme-utils/components/PageMeta.astro";
---
<header class="page-header">
  <h1>{page.title}</h1>
  <PageMeta tags={page.tags} publishedAt={page.publishedAt} modifiedAt={page.modifiedAt} />
</header>
```

- `#no-date` が付いたページは日付を出さない（データ上の日付は残るので、並び順・feed・sitemap には影響しない）
- 更新日は公開日と**違う日**のときだけ出る
- 出すものが何も無ければ行ごと描画しない（空の flex 行が残らない）
- 見た目はテーマの領分: `class`（既定 `page-meta`）・`timeClass`（既定 `updated`）・`updatedLabel`（既定 `Updated`、`""` で日付のみ）を渡して自分の CSS フックに合わせる
- 既定スロットは同じ行に並ぶ（タグチップ等）。一覧カードで日付を出さないなら `show={false}`

```astro
<PageMeta tags={tags} publishedAt={publishedAt} class="entry-meta">
  <EntryTags tags={tags} />
</PageMeta>
```

#### タグの照合は `hasTag()` を使う

Cosense は `#Blog` と `#blog` を同じタグとして扱います。素の `tags.includes("blog")` は大文字小文字を区別するため、**表記揺れでルーティングや一覧から漏れます**。`.site` の `posts.tag` のように著者が設定した値と突き合わせるときは、正規化込みで比較する `hasTag(tags, tag)` を使ってください（`hidesDates(tags)` も内部でこれを使っています）。

```ts
// ✗ #News と書かれたページが漏れる
const isNews = page.tags.includes("news");
// ✓
const isNews = hasTag(page.tags, "news");
```

---

## ルートの登録

テーマの `astro:config:setup` フックで `injectRoute()` を呼び、各 URL パターンに `.astro` ファイルを紐付けます。

```ts
"astro:config:setup": ({ injectRoute }) => {
  const here = (p: string) =>
    fileURLToPath(new URL(`../src/${p}`, import.meta.url));

  injectRoute({ pattern: "/", entrypoint: here("templates/home.astro") });
  injectRoute({ pattern: "/blog", entrypoint: here("templates/blog-index.astro") });
  injectRoute({ pattern: "/tags/[tag]", entrypoint: here("templates/tag.astro") });
  injectRoute({ pattern: "/[...slug]", entrypoint: here("templates/_dispatcher.astro") });
},
```

`here()` のパス計算が必要なのは、`tsup` が `.astro` / `.css` ファイルをバンドルしないためです (テーマパッケージは `dist/index.js` だけがコンパイル対象で、`.astro` は **生のまま** `src/` から配布する規約)。`dist/index.js` 起点で `../src/...` と書くのが正解。

### 予約 slug との衝突を避ける

`injectRoute()` で確保した固定ルート(例: `/posts`, `/tags`)と、Cosense ページの slug が一致すると URL がぶつかります(「Posts」というタイトルのページが slug `posts` を取り、`/posts` の一覧ルートと競合)。これを防ぐには、そのルート名を `cosense.config.ts` の `routing.reservedSlugs` に列挙します。予約 slug に一致するページは自動でサフィックス(`posts-2`)+ 警告になり、テーマのルートが URL を保持します。

```ts
routing: {
  reservedSlugs: ["posts", "tags"],   // theme-default が確保するルート
}
```

**theme-default が確保するルート**: `posts`, `tags`(および `sitemap.xml` / `robots.txt` / `feed.xml` / `404` — これらは拡張子付き/固定名なので通常の slug とは衝突しにくい)。theme-default を使う場合は上記 2 つを `reservedSlugs` に入れておくのが安全です。

---

## テンプレートディスパッチ

`/[...slug]` ルートに直接 `page.astro` を当てると全ページ同じ見た目になります。WordPress のテンプレート階層と同じく **ページごとに違うテンプレート** を当てたい場合は、間に `_dispatcher.astro` を挟みます:

```astro
---
// src/templates/_dispatcher.astro
import { getCollection, type CollectionEntry } from "astro:content";
import Page from "./page.astro";
import Profile from "./profile.astro";
import Cv from "./cv.astro";

const TEMPLATES: Record<string, typeof Page> = {
  page: Page,
  profile: Profile,
  cv: Cv,
};

// この getStaticPaths 定型は theme-utils の `pagePaths()` で共通化できます:
//   import { pagePaths } from "@cosense-site-kit/theme-utils";
//   export const getStaticPaths = () => pagePaths();
export async function getStaticPaths() {
  const pages = await getCollection("pages");
  return pages.map((entry) => ({
    params: { slug: entry.data.slug },
    props: { entry },
  }));
}

const { entry } = Astro.props as { entry: CollectionEntry<"pages"> };
// entry.data.template はパイプラインが事前に解決済み:
//   1. #template/<name> タグ
//   2. .site の templates: マッピング
//   3. デフォルト "page"
const Template = TEMPLATES[entry.data.template] ?? Page;
---
<Template entry={entry} />
```

テンプレートは Astro コンポーネント (`(props: { entry: CollectionEntry<"pages"> }) => Renderable`) として実装します。`theme-default` の `templates/page.astro`, `templates/profile.astro` がほぼそのまま雛形になります。

**特殊な振り分けが必要なケース** (例: `#blog` タグ付きを問答無用で `blog-post` テンプレで描画したい) では、`TEMPLATES[name]` ルックアップの前に条件で割り込みます:

```ts
const isBlogPost = entry.data.tags.includes(options.blogTag);
const Template = isBlogPost
  ? BlogPost
  : (TEMPLATES[entry.data.template] ?? Page);
```

---

## テーマオプション

テーマ利用者が `astro.config.ts` で渡せる設定を、テンプレート (`.astro` 内) から参照するには **virtual options module** パターンを使います:

```ts
// src/index.ts
import { optionsVirtualModule } from "@cosense-site-kit/theme-utils/integration";

export interface MyThemeOptions {
  siteTitle?: string;
  nav?: { label: string; page?: string; href?: string }[];
}

export default function myTheme(opts: MyThemeOptions = {}): AstroIntegration {
  const options = {
    siteTitle: opts.siteTitle,
    nav: opts.nav ?? [],
  };

  return {
    name: "my-theme",
    hooks: {
      "astro:config:setup": ({ injectRoute, updateConfig }) => {
        // theme-utils builds the virtual-module Vite plugin for you, so every
        // theme shares the same plumbing instead of copy-pasting it.
        updateConfig({
          vite: { plugins: [optionsVirtualModule("virtual:my-theme/options", options)] },
        });
        // ... injectRoute calls ...
      },
    },
  };
}
```

> `optionsVirtualModule` / `pagePaths` は `@cosense-site-kit/theme-utils/integration` ・ `@cosense-site-kit/theme-utils` から import できる**共有プラミング**です。theme-default も同じものを使っており、テーマ固有のボイラープレートは要りません。

これでテンプレート側から:

```astro
---
import options from "virtual:my-theme/options";
---
<h1>{options.siteTitle ?? "Untitled"}</h1>
```

`virtual:my-theme/options` の型は `src/virtual/options.d.ts` に書くと開発時に補完が効きます (詳細は[型シム](#型シム)節)。

注意点:

- options は `JSON.stringify` されて `.astro` に注入されます。**関数や Astro Component は渡せません** (シリアライズ不能)。値を渡せるのは JSON 可能な型のみ。
- `nav` などのフォールバックは、テーマ側ではなく `.site` YAML の値が優先されるのが慣習 (cosense-site-kit のテーマは「Cosense 側で書ける設定は Cosense 側を優先」が原則)。

---

## Inline / PageContent の実装

`CosenseSitePage.blocks` は構造化されたパース済みデータ (`paragraph` / `heading` / `quote` / `list` / `code` / `image` / `embed` / `table` / `raw`) です。**通常はテーマ作者がこれを HTML に変換するロジックを書く必要はありません**。`@cosense-site-kit/theme-utils/components/` の `PageContent.astro` と `Inline.astro` をそのまま import してください:

```astro
---
// src/templates/page.astro
import Layout from "../components/Layout.astro";
import PageContent from "@cosense-site-kit/theme-utils/components/PageContent.astro";

interface Props { entry: { data: CosenseSitePage } }
const { entry } = Astro.props;
---
<Layout title={entry.data.title}>
  <PageContent blocks={entry.data.blocks} />
</Layout>
```

`PageContent` は以下のオプションを受けます:

| Prop | Default | 用途 |
|---|---|---|
| `blocks` | (必須) | `CosenseSitePage.blocks` |
| `hideFilenames` | `[]` | `code:<filename>` のうち本文表示から除外するもの。`site.yaml` は常に除外（フレームワークがサイト設定として消費するため） |
| `class` | `"page-content"` | wrapper `<div>` のクラス。例: `class="page-content prose"` |

タグ・公開フィルタなど Cosense 固有の意味論は `Inline.astro` 内で正しく扱われます (`isPublicTag` / `isHiddenTag`)。

### 自前で実装したい場合

CSS だけでは届かない構造変更（例: heading レベルを `h2`/`h3`/`h4` ではなく `h3`/`h4`/`h5` にする、コードブロックをカスタム element でラップする）が必要なら、theme-utils のコンポーネントを直接 import せず、自分で `PageContent.astro` を書きます。実装は theme-utils のソースをコピーして調整するのが早いです:

```astro
case "tag":
  if (isHiddenTag(node.name)) return null;
  if (!isPublicTag(node.name)) {
    return <span class="tag tag-meta">#{node.name}</span>;
  }
  return <a class="tag" href={path(`tags/${tagSlug(node.name)}`)}>#{node.name}</a>;
```

実装例は [`packages/theme-utils/src/components/`](../packages/theme-utils/src/components/) を参照。

### Cosense の装飾はネストしない

Cosense のグラマーは「装飾の中の装飾」をサポートしません。`[**** outer [**** inner]]` のような書き方をすると、内側の `[**** inner]` は **装飾ではなく相対パスの内部リンク**として解釈され、`pageLink` ノードの `exists=false` になります。これは @progfay/scrapbox-parser だけの挙動ではなく Cosense 本体も同じです。

ネストできる組み合わせは次の通り:

| 構造 | 例 | 結果 |
|---|---|---|
| 装飾の中にリンク | `[* [Page]]` | OK |
| 装飾の中に外部リンク | `[* [https://x.com 表示]]` | OK |
| 装飾の中にタグ | `[* #tag 続き]` | OK |
| 装飾の中にインライン code | `` [* `code`] `` | 装飾が壊れる |
| 装飾の中に装飾 | `[* [/ italic]]` | 内側は不在ページリンクになる |
| リンクの中に装飾 | `[[* bold] in link]` | 外側の `[` `]` がリテラル化する |

そのため `.page-link.missing` を `text-decoration: line-through` にすると、Cosense の `[- strike]` 装飾と「壊れた装飾入れ子」と「未作成ページリンク」が全部同じ見た目になり混乱します。theme-default では **ドットアンダーライン** にして、ユーザーが装飾入れ子のミスを誤って strikethrough と読まないようにしています。新しいテーマでも同じ慣習を強く推奨します。

---

## 画像

`PageContent` / `Inline` は画像を `<img loading="lazy" decoding="async">` でそのまま出します。Cosense の画像は Gyazo・Scrapbox アップロードなど **任意のリモート URL** で、`cron` で無人ビルドするため、**ビルド時に全画像を取得して最適化する `astro:assets` は既定では使いません**（1 枚でも取得失敗するとビルドごと落ちるため）。

画像ホストが安定している（または自前ホスト）サイトで最適化したい場合は、テーマ側で `astro:assets` の `<Image>` を使えます。`cosense()` 統合が `image.remotePatterns`（https 全許可）を設定済みなので追加設定は不要です:

```astro
---
import { Image } from "astro:assets";
// block.url は Cosense 由来のリモート URL。inferSize はビルド時に寸法を取りに行く。
---
<Image src={block.url} alt={block.alt ?? ""} inferSize loading="lazy" widths={[480, 960]} sizes="(max-width: 720px) 100vw, 720px" />
```

> **script と CSP**: 統合が出力する CSP は `script-src 'self'` なので、テーマの script は Astro が処理する通常の `<script>` にしてください（統合が script のインライン化を止めるので、別ファイルとして出力されます）。`<script is:inline>`・`define:vars`・`onclick=` などのイベントハンドラ属性は、実行されません。ビルド時の値を渡したい場合は、`data-*` 属性に置いて script から読むか、`import.meta.env.BASE_URL` のように script 内で組み立てます。例外は JSON-LD（`type="application/ld+json"`）のようなデータブロックで、実行されないので `is:inline` のままで構いません。同梱テーマはこの約束を `test/no-inline-scripts.test.ts` で検査しています。

> **注意**: `<Image>` を使うと、ビルド機が画像 URL をビルド時に取得します。この URL は Cosense の編集者が書いたものです。https であれば任意のホストへアクセスすることになり、内部ネットワークのアドレスを書かれる可能性や、取得の失敗でビルドが落ちる可能性があります。
>
> 許可するホストを絞るには、`cosense({ imageRemotePatterns: [{ protocol: "https", hostname: "gyazo.com" }] })` のように統合のオプションで指定します。`[]` を渡すと、リモート画像をすべて拒否します。`astro.config` の `image.remotePatterns` では絞れません。Astro は統合の設定と astro.config の設定を連結するので、指定しても許可範囲が増えるだけです。

**注意**: `inferSize` と最適化はビルド時に各画像を取得します。削除済み・到達不能な画像があるとビルドが失敗します。無人 cron 運用では既定の `<img>`（安全）のままを推奨します。

---

## スタイル

`src/styles/global.css` を作って Layout から `import` するだけです。CSS フレームワークに依存せず素 CSS で書くのを推奨 (theme-default は素 CSS):

```astro
---
// src/components/Layout.astro
import "../styles/global.css";
---
```

`.astro` 内の `<style>` は scoped、ファイル単位で隔離されます。

GitHub Pages のサブパス公開に対応するには、テンプレート内のパス生成に **必ず `path(slug)` (= `import.meta.env.BASE_URL` 前置)** を使ってください。生のスラッシュ ` "/" ` 直書きは avoid:

```astro
<!-- ❌ サブパスで壊れる -->
<a href={`/${entry.data.slug}`}>...</a>

<!-- ✅ -->
<a href={path(entry.data.slug)}>...</a>
```

---

## 型シム

開発時 (`tsc --noEmit`) に virtual module の型が解決できるよう、`.d.ts` シムを置きます。Astro 利用者側ではこれらは Astro の typegen が上書きするので、シム自体は dist に含めず src のみで持ちます。

```ts
// src/astro-shims.d.ts
/// <reference types="astro/client" />

declare module "astro:content" {
  export type CollectionEntry<_T extends string = string> = {
    id: string;
    data: any; // Astro の typegen が consumer 側で正しい型に差し替える
  };
  export function getCollection<T extends string = string>(
    collection: T,
  ): Promise<CollectionEntry<T>[]>;
  export function getEntry<T extends string = string>(
    collection: T,
    id: string,
  ): Promise<CollectionEntry<T> | undefined>;
}
```

```ts
// src/virtual/site.d.ts
declare module "virtual:cosense-site-kit/site" {
  export interface CosenseSiteInfo {
    title: string;
    description?: string;
    baseUrl: string;
    lang: string;
    base: string;
  }
  const site: CosenseSiteInfo;
  export default site;
}
```

```ts
// src/virtual/options.d.ts (自テーマの options 用)
declare module "virtual:my-theme/options" {
  export interface MyThemeOptions {
    siteTitle?: string;
    nav: { label: string; page?: string; href?: string }[];
  }
  const options: MyThemeOptions;
  export default options;
}
```

`virtual:cosense-site-kit/structure` を直接使う場合は `theme-utils` が同梱しているシムを参照 (`packages/theme-utils/src/virtual/structure.d.ts`) してください。`loadStructure()` 経由なら不要。

---

## ビルド設定

### `package.json`

```json
{
  "name": "@your-scope/theme-foo",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    },
    "./components/*": "./src/components/*",
    "./templates/*": "./src/templates/*",
    "./styles/*": "./src/styles/*"
  },
  "files": ["dist", "src/components", "src/templates", "src/styles", "src/virtual"],
  "scripts": {
    "build": "tsup",
    "typecheck": "tsc --noEmit"
  },
  "peerDependencies": { "astro": "^5.0.0 || ^6.0.0 || ^7.0.0" },
  "dependencies": {
    "@cosense-site-kit/core": "latest",
    "@cosense-site-kit/theme-utils": "latest"
  }
}
```

**重要なポイント**:

- バージョンは書き写さず `npm install @cosense-site-kit/core @cosense-site-kit/theme-utils` で実際の最新版を `package.json` に入れる — 0.x では caret がマイナーを跨がないため、ここに古い版を書き写すとその組み合わせに固定されてしまう（`latest` はプレースホルダ）
- `files` に `src/components`, `src/templates`, `src/styles`, `src/virtual` を含める — テンプレート (`.astro` 生ファイル) は **dist にバンドルされず、`src/` から直接配布** されるため
- `exports` で `./components/*`, `./templates/*` をパス export — 他者が `import X from "@your-scope/theme-foo/components/X.astro"` できるようにするため
- `astro` は **peerDependency** にする (Astro バージョンの一意性を保証)

### `tsup.config.ts`

```ts
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  target: "node20",
  // .astro / virtual module は外部扱い (バンドル対象から除外)
  external: ["astro", "astro:content", "virtual:cosense-site-kit/site"],
});
```

### `tsconfig.json`

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src",
    "jsx": "preserve",
    "types": ["astro/client"]
  },
  "include": ["src/**/*.ts", "src/**/*.tsx", "src/**/*.d.ts"]
}
```

---

## 配布チェックリスト

公開する前に確認:

- [ ] `npm run build` で `dist/` が生成される (`index.js` + `index.d.ts` + sourcemap)
- [ ] `npm pack --dry-run` で同梱される予定のファイルを確認 — `dist/`, `src/components/`, `src/templates/`, `src/styles/`, `src/virtual/` が入っていること
- [ ] 別ディレクトリで `npx degit <自テーマ user/repo> test` → `cosense.config.ts` を編集 → `npm install` → `astro build` を一度通す
- [ ] `peerDependencies` の Astro バージョン範囲が現実的か (狭すぎず広すぎず)
- [ ] 日付行は `<PageMeta>`（または `pageMetaDates()`）経由か — `#no-date` を付けたページで日付が消えることを実際に確認する
- [ ] タグの照合に素の `tags.includes()` を使っていないか (`hasTag()` で正規化する)
- [ ] タグページを生の表記で組んでいないか (`/tags/[tag]` と sitemap は `groupByTag()`、タグへのリンクは `tagSlug()` を通す) — `#post` と `#Post` を混ぜたページで一覧が 1 つになることを確認する
- [ ] README にスクリーンショットと最小設定例 (`astro.config.ts` での書き方) を載せる
- [ ] `.site` YAML で必要なフィールド (`templates:` mapping 等) があればドキュメント化

---

## 配布と発見（テーマリポジトリ）

テーマは **「Use this template」リポジトリ**として配布します（npm パッケージにする必要はありません）。テーマのソースをリポジトリに同梱（vendored）し、フレームワーク（`@cosense-site-kit/*`）だけを npm 依存にします。命名は `cosense-theme-<name>` を推奨。利用者は GitHub の「Use this template」、または CLI で取得します:

```bash
npx degit <user/repo> my-site
```

**一から作るなら [cosense-theme-starter](https://github.com/shinyaoguri/cosense-theme-starter) から始められます**（「Use this template」の template リポジトリ。ライブデモは <https://shinyaoguri.github.io/cosense-theme-starter/>）。`theme/` に最小の骨組みだけを同梱した vendored テーマで、本文・日付・タグ・リンクは theme-utils（`PageContent` / `PageMeta` / `hasTag` / `path` / `navHref`）に任せています。`AGENTS.md` が「コンテンツも構造も Cosense、リポジトリは見せ方だけ」という置き場の対応表を AI エージェントに伝え、`npm run check` が `src/pages/`・Markdown・Cosense 以外のコレクション・サブパス公開で壊れるリンクを検出します。CI / デプロイ / Dependabot の配線も入っているので、自作テーマを配るときのリポジトリの形としてもそのまま使えます。starter も公式テーマではなく、サードパーティテーマの 1 つです。

starter と [cosense-theme-lab](https://github.com/shinyaoguri/cosense-theme-lab) は役割が違います。**starter は「最小の出発点」、lab は「構造が違う完成テーマの見本」**です。まず starter で骨組みを動かし、独立ルートの inject やデータブロックのパース、タグ駆動ディスパッチといった構造の作り込みが必要になったら lab を読む、という使い分けを想定しています。

テーマリポジトリの構成（starter が最小形、lab が作り込んだ参考実装）:

- `theme/` … テーマのソース（Integration + Layout / templates / styles / lib）。`astro.config.ts` は `import theme from "./theme"` でローカル参照
- `astro.config.ts` / `cosense.config.ts` / `src/content.config.ts`
- `.github/workflows/build.yml`（GitHub Pages 等へのデプロイ）
- `package.json` … `@cosense-site-kit/{astro,cli,core,theme-utils}`（＋テーマが使う `yaml`/`zod` 等）を npm 依存

規約:

- テーマの Integration は **default export**。`astro.config.ts` でローカルの `./theme` を import して使う。
- 本文描画は `@cosense-site-kit/theme-utils`（`PageContent` / `Inline`）に委譲する（自前で複製しない）。プラミングは `optionsVirtualModule`（`/integration`）/ `pagePaths` を使う。
- `@cosense-site-kit/core` / `theme-utils` は通常の dependencies、`astro` は peerDependency。

**公式テーマは `default` の 1 つだけ**です（[cosense-theme-default](https://github.com/shinyaoguri/cosense-theme-default)）。「Use this template」または `npx degit shinyaoguri/cosense-theme-default my-site` で取得します。**それ以外のテーマはすべてサードパーティ** — 登録の仕組みはなく、`npx degit <user/repo> my-site` でそのまま取得できます。

theme-default は npm 公開された「ライブラリ型」テーマでもあるので、**テンプレを同梱せず `@cosense-site-kit/theme-default` を import するだけ**でも使えます（`npm update` で改善に追従）。vendored / npm import の選び方は [テーマとテンプレート の「テーマのカスタマイズ：npm import と vendored」](guide/themes.md#テーマのカスタマイズnpm-import-と-vendored)を参照。自作テーマも、`package.json` の `files` に `src` を含めて npm 公開すれば同じく両モードに対応できます。

**発見**はゆるく運用します。公式リポジトリの README にコミュニティ製テーマへのリンクを並べる程度で十分です（GitHub で「Use this template」を有効化し、リポジトリトピックに `cosense-theme` を付けると見つけやすい）。

## 参考実装

迷ったら以下の実装を読むのが早いです:

| | 役割 | ポイント |
|---|---|---|
| [`packages/theme-default/`](../packages/theme-default/) | `page` / `profile` の2テンプレ + `/posts` archive + `/tags/[tag]` + Notion 風ホバー TOC | テーマの最小実用形 |
| [cosense-theme-starter](https://github.com/shinyaoguri/cosense-theme-starter)（サードパーティ製テーマの出発点） | `theme/` に**最小の骨組みだけ**を同梱した template リポジトリ。`AGENTS.md`（置き場の対応表）と `npm run check`（置き場・型・出力・サブパスのリンクの検査）つき。`/` と `/<slug>` に加えて `/tags/[tag]`・sitemap・RSS・404 を備える | 一から作るときの出発点。動く最小構成の実物 |
| [cosense-theme-lab](https://github.com/shinyaoguri/cosense-theme-lab)（サードパーティ製テーマの参考例） | `/research`・`/news` を inject する**構造が違うテーマ**。`code:members.yaml` / `code:publications.yaml` を lib でパースし、タグ駆動ディスパッチ (`#research`→research-post) を使う。テーマソースを同梱した配布の参考 | 独立ルート・データ block・vendored 配布の参考 |
| [`packages/theme-utils/`](../packages/theme-utils/) | 共有ヘルパ + 共有コンポーネント (`Inline.astro`, `PageContent.astro`, `Backlinks.astro`, `KaTeXLink.astro`) | 自前で同等の処理を書く前に参照 |
