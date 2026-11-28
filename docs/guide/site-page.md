# `.site` ページ

Cosense にタイトル `.site` のページを作ります（Cosense は `_` を空白として扱うため、先頭は `.` が安全）。中に `code:site.yaml` を 1 つ置けば、そこがサイト構造の宣言点になります。それ以外の場所には自由にメモを書けます。ブラウザ（Cosense）だけで編集でき、次回のビルドに反映されます。

```
.site

このページはサイト構造の宣言用です。下の YAML を編集すると、次回のビルドに反映されます。

code:site.yaml
 home:
   page: "ABOUT ME"

 favicon: "サイトロゴ"

 nav:
   - { label: "About",    page: "ABOUT ME" }
   - { label: "Research", page: "Research" }
   - { label: "GitHub",   href: "https://github.com/you" }

 posts:
   tag: "post"
   limit: 10

 featured:
   - "代表的な作品"
   - "おすすめページ"

 redirects:
   legacy-about: about
   old-slug:    new-slug
```

## YAML スキーマ

| フィールド | 型 | 説明 |
|---|---|---|
| `home.page` | Cosense ページタイトル | ホーム本文として描画。未指定なら "Recent pages" 一覧にフォールバック |
| `favicon` | Cosense ページタイトル または `https://...` URL | favicon。ページタイトルを書くとそのページの先頭画像、URL を書くとその画像を使う。未指定なら **Cosense プロジェクトのアイコン** → ホームページ画像 → タイトル順で最初に画像を持つページ、の順で自動選択。画像はビルド時にサイトへ取り込まれる（PNG / JPEG / GIF / WebP / AVIF のみ。SVG は取り込まず元の URL を参照する）|
| `nav[]` | `{label, page}` または `{label, href}` | ヘッダーの項目。`page` は Cosense タイトル、`href` は任意の URL |
| `posts.tag` | string | このタグが付いたページが `/posts` とホームに表示される |
| `posts.limit` | number | ホームの「Recent posts」の表示件数上限 |
| `featured[]` | Cosense ページタイトル | ホームの注目ページブロック |
| `redirects` | `{oldSlug: newSlug}` | 明示的なリダイレクト。**出したいものだけ**書く。Astro の redirects 機構に流し込まれる。旧 slug（キー）に `.` / `..` / 空のセグメント・`\`・スキームは使えない（設定エラー）|
| `templates` | `{ページタイトル: テンプレート名}` | ページごとのテンプレートを一括指定（[テーマとテンプレート](themes.md#テンプレートの指定方法優先度順)）|
| `theme.skin` | string | 配色スキンの切り替え（[スキン](themes.md#スキンpreset)）|

未知のトップレベルキーは zod の `passthrough` で保持されるので、テーマやプラグインが独自セクション（例: `profile:`, `members:`）を YAML に足しても core の改修なしで読み取れます。

## リダイレクト（明示・任意）

URL を変えたい・旧 URL を生かしたいときは、`.site` の `redirects:` に **出したいリダイレクトだけ**を `旧slug: 新slug` で書きます。ブラウザ（Cosense）だけで管理でき、コード変更は不要です。

> **注意**: slug はタイトル由来なので、Cosense でページ名を変えると URL も変わります。旧 URL を残したい場合は、その旧 slug → 新 slug を `redirects:` に明示的に足してください（自動生成はしません）。slug がどう決まるかは [slug の正規化](writing.md#slug-の正規化) を参照。

`npm run doctor` の「Redirect destinations exist」が、行き先が実在ページかを検査します。

## `.site` が存在しないとき

何も壊れません。`/` には最近のページ一覧が出て、ナビなし・posts なしで動きます。`.site` ページは完全な **opt-in** です。
