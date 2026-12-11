# @cosense-site-kit/theme-utils

## 0.5.4

### Patch Changes

- 66450b3: 大文字小文字だけが違うタグ (`#post` と `#Post`) を 1 つのタグページにまとめる。これまでは `/tags/post` と `/tags/Post` に一覧が割れ、macOS など大文字小文字を区別しないファイルシステムでビルドすると出力が衝突して片方の一覧が消えていた。

  - theme-utils: タグページの slug を返す `tagSlug()` と、表記違いを束ねる `groupByTag()` を追加。`PageContent` 内のタグのリンクは `tagSlug()` を通す
  - theme-default: `/tags/[tag]`・sitemap・一覧カードのタグを上のヘルパー経由にした。見出しには最も多く使われている表記を出す

  **URL が変わる**: 大文字を含むタグのページは `/tags/Blog` → `/tags/blog` のように小文字の URL になる。旧 URL へのリダイレクトは出さない。

- Updated dependencies [2b10f20]
  - @cosense-site-kit/core@0.4.9

## 0.5.3

### Patch Changes

- 3eb17a9: タイトル・タグ由来の URL を、Astro の URL 正規化を通しても形が変わらないように正規化した（#187）。これまで `../../evil.com` というタイトルは内部リンクが外部ホストを指し、`a//b`・`x\y`・`100%達成` などのタイトルやタグ `..` が 1 つあるだけでビルド全体が落ちていた。slug では `\` `%` `?` `#` を `_` に置き換え、空・`.`・`..` のセグメントを除く（書き換えたときは警告を出す）。URL の 1 セグメントにできないタグは、`isPublicTag` がタグページを作らない平文扱いにする。判定は新しく公開した `isSafePathSegment` に寄せた。
- Updated dependencies [3080462]
- Updated dependencies [cab0bd6]
- Updated dependencies [3eb17a9]
  - @cosense-site-kit/core@0.4.7

## 0.5.2

### Patch Changes

- bf4e156: 実行時依存の katex を ^0.19.0 へ更新。0.19 の破壊的変更は `strict` オプションの扱い (欠けた文字メトリクスを strict 経由で報告する・コールバックの戻り値の解釈) に限られ、`renderMath` は `strict: "ignore"` を渡すので出力・公開 API に変更なし。
- a6c7efe: 実行時依存の下限を更新 (core: yaml ^2.9.1 / zod ^4.6.5、theme-utils: yaml ^2.9.1 / katex ^0.18.7)。いずれも minor/patch の範囲で、公開 API・出力に変更なし。
- Updated dependencies [a6c7efe]
  - @cosense-site-kit/core@0.4.4

## 0.5.1

### Patch Changes

- 2aade5f: `CHANGELOG.md` を npm の `files` に含めるようにした。これまで tarball に同梱されておらず、`npm view` やオフラインでは消費側がバージョン間の変更点を追えなかった。
- 2aade5f: 日付/メタ行の高レベルコンポーネント `<PageMeta>` を theme-utils に追加。ページのタグを受け取って `#no-date` を自分で解釈するので、テーマが `hidesDates()` を呼び忘れても制御タグが効く。判定だけ使いたい場合のために純粋関数 `pageMetaDates()` も export。theme-default の `page.astro` / `EntryCard.astro` を移行 (出力の変化なし)。
- Updated dependencies [2aade5f]
  - @cosense-site-kit/core@0.4.3

## 0.5.0

### Minor Changes

- 88977a6: Support Astro 7. `peerDependencies` now accept `^5.0.0 || ^6.0.0 || ^7.0.0`, and the in-repo dev/CI toolchain runs on Astro 7.1.x. Astro 5/6 consumers are unaffected — no source changes were needed for the major bump (build, tests, `astro check`, and `tsc --noEmit` all pass unchanged).

### Patch Changes

- 910b99f: Type-check `.astro` files with `astro check` (issue #74 Part 3). Both theme packages now run `astro check` before `tsc --noEmit` in `typecheck`, with a typecheck-only `src/content.config.ts` so templates are checked against the real page schema instead of `any`. Fixes surfaced by the new check: `<Code lang>` now receives a `CodeLanguage` (was `string`), and the template dispatcher narrows away the `undefined` from indexed access. No runtime behavior changes.
- 0f0d914: KaTeX を 0.18.1 へ更新。CSS はインストール済みパッケージから self-host しているためバージョン drift は起きない（数式のマークアップ・表示に変更なし）。

## 0.4.8

### Patch Changes

- 14972c8: fix: match tags and titles case-insensitively, like Cosense does

  Cosense collapses case-variant tags, links, and titles onto one entity, so
  authors have no way to tell `#Draft` from `#draft`. Several matchers compared
  raw strings, which broke that expectation — most seriously the publish filter,
  where a page tagged `#publish #Draft` slipped past `excludeTags: ["draft"]` and
  was published (the safety rule "exclude always wins" failed _open_).

  All author-supplied tag/title matching now normalizes through a single
  `normalizeKey` helper (shared with internal-link resolution): the publish
  filter, `#published/`/`#updated/`/`#slug/`/`#template/` tag prefixes, the
  `.site` `templates:` and `favicon:` title lookups, the `.site` config page
  detection, the doctor draft-leak and posts-tag checks, theme tag classification
  (`isHiddenTag`/`isPublicTag`/`hidesDates`), 2-hop related-page scoring, and the
  `/posts` feed membership across home/archive/RSS. Display strings keep their
  original case; only matching is normalized.

- 2de33fe: fix(core,theme-utils): harden date conversion against invalid input

  Two date conversions could throw `RangeError: Invalid time value` and crash the
  whole build:

  - **core**: `new Date(raw.created * 1000).toISOString()` in normalize. The wire
    schema's `z.number()` only rejects NaN, so garbage API data (e.g.
    `created: 1e20`) reached `toISOString()` and threw. Epoch→ISO now clamps to the
    valid JS Date range (and treats non-finite as the epoch), so one bad timestamp
    degrades gracefully instead of failing an unattended build.
  - **theme-utils**: `formatDate` called `toISOString()` with no NaN guard, unlike
    the sibling `rfc822` in feed.ts. It's a public helper, so a theme passing any
    string would crash the build. It now returns `undefined` for unparseable input
    (templates already guard with `&&`).

- a9e6b8a: fix(theme-utils): strip XML-1.0-invalid control chars in escapeXml

  `escapeXml` only escaped the five predefined entities, leaving C0 control
  characters (U+0000–U+0008, U+000B, U+000C, U+000E–U+001F) intact. A stray control
  char in a page title made the hand-rolled `feed.xml`/`sitemap.xml` non-well-formed
  so feed readers and crawlers rejected the whole document. Those chars are now
  stripped before escaping (TAB/LF/CR are kept).

- 8452a4e: fix(theme-utils): self-host KaTeX CSS so it can't drift from the installed katex

  `KaTeXLink.astro` linked a hardcoded CDN stylesheet (`katex@0.16.11` + SRI) while
  the SSR math markup is generated by the installed `katex@0.17.0`. KaTeX requires
  the CSS to match the markup version, so the mismatch could break rendering — and
  the SRI meant the CSS never self-corrected. Worse, the pinned version string was
  structurally guaranteed to drift on every dependabot bump.

  The component now imports `katex/dist/katex.min.css` from the installed package,
  so Astro bundles the exact-matching version (with fonts, and offline-capable)
  instead of hot-linking a CDN. Adds a test asserting the component self-hosts and
  carries no pinned CDN `katex@<version>` URL.

- c3fcd52: fix(theme-default,theme-utils): stable heading anchors + English TOC label

  The TOC assigned heading ids client-side as a running counter (`heading-3`), so
  anchors didn't exist before JS ran and shifted to a different heading whenever one
  was added or removed — breaking previously shared `#…` links. Headings now get a
  stable, text-derived id server-side (slugified, unicode-friendly, deduped with
  `-2` suffixes) in PageContent, and the TOC reads it. The TOC's `aria-label` was
  also hardcoded Japanese ("目次") while the rest of the UI is English; it's now
  "Table of contents".

- e7c30d0: fix(core,theme-utils): unify URL validation and close a redirect open-redirect

  URL safety was validated in three places that had drifted, and the redirect
  check was bypassable:

  - **Open redirect via `.site` redirects (#63)**: `SAFE_REDIRECT` was a
    leading-anchor denylist, so a leading tab/space (`"\t//evil"`) slipped a
    protocol-relative or scheme value through — browsers strip those before
    parsing, resolving it externally. Redirect destinations are now trimmed and
    checked against an allowlist that rejects control chars, protocol-relative
    `//host`, and any scheme.
  - **Divergent SAFE_HREF (#68)**: core allowed `tel:` and rejected `//host`;
    theme-utils' separate copy dropped `tel:` (so a valid `.site` nav `tel:` link
    silently became `#`) and allowed `//host`. Both now use one `safeHref` /
    `isSafeHref` exported from core.
  - **Unenforced inline href invariant (#68c)**: `link`/`image` `href` in the
    schema were bare strings relying on a parser guarantee. They now carry the
    `SAFE_HREF` regex, so a future parser/source regression that let `javascript:`
    through is caught at the model boundary instead of reaching `<a href>`.

- Updated dependencies [3e1f929]
- Updated dependencies [14972c8]
- Updated dependencies [3b3a561]
- Updated dependencies [2de33fe]
- Updated dependencies [ed190c2]
- Updated dependencies [e9ac3c9]
- Updated dependencies [0c67e12]
- Updated dependencies [e0b1b5a]
- Updated dependencies [53a1ae2]
- Updated dependencies [e7c30d0]
- Updated dependencies [280561b]
  - @cosense-site-kit/core@0.4.2

## 0.4.7

### Patch Changes

- Updated dependencies [25b6dad]
  - @cosense-site-kit/core@0.4.0

## 0.4.6

### Patch Changes

- 46fa60b: Remove regular-expression denial-of-service (ReDoS) hot spots flagged by code scanning: the tag-only-line check in `normalize` (an exponential `/^(#\S+\s*)+$/`), the slash trim in `normalizeBase` (a quadratic `/^\/+|\/+$/`), and the markdown-link scan in `renderInlineLinks` (a quadratic `/\[([^\]]+)\]\(([^)\s]+)\)/g`, which runs on remote Cosense content). All three are rewritten to linear scans with unchanged behavior.
- Updated dependencies [46fa60b]
  - @cosense-site-kit/core@0.3.5

## 0.4.5

### Patch Changes

- daeac04: Fix the Spotify embed card height: `height: auto` on the iframe overrode its `height` attribute and collapsed it to the default ~150px, so the card no longer matched the player (empty gap, or compact content in an oversized box). The fixed-height container now gets the player height (152 compact / 352 full) inline and the iframe fills it exactly. Also fixes a stray JSX comment that leaked into the embed `<div>` markup.
- b9dda01: Render `[[name.icon]]` (strongIcon) larger than `[name.icon]`, matching Cosense. The intermediate icon node now carries a `strong` flag, and theme-default sizes strong icons at ~2.5× the normal inline icon. Previously both forms rendered at the same size.
- Updated dependencies [b9dda01]
- Updated dependencies [dd80acb]
  - @cosense-site-kit/core@0.3.4

## 0.4.4

### Patch Changes

- 002efed: Embed Spotify artist links: the resolver's resource-type list was missing `artist`, so `open.spotify.com/artist/…` (and `/intl-xx/artist/…`) fell back to a plain link instead of the collection-height player.

## 0.4.3

### Patch Changes

- b64b6d0: Embed fixes: Spotify share links that carry a locale prefix (`open.spotify.com/intl-ja/track/…`) now embed instead of falling back to a plain link. Google Map notation (`[N…,E…,Z… place]`) on its own line now renders as an embedded iframe map (keyless `output=embed`); inline map notation mixed with text stays a link as before.
- Updated dependencies [b64b6d0]
  - @cosense-site-kit/core@0.3.3

## 0.4.2

### Patch Changes

- 8e90094: Two notation-fidelity fixes found via the kitchen-sink page: a linked image on its own line (`[url image-url]`) now keeps its link — the standalone-image path dropped it, so the rendered image wasn't clickable (the intermediate image block gained an optional `href`, and PageContent wraps the `<img>` in an `<a>`; the lightbox already ignores linked images). Helpfeel lines (`? hint`) now render with their `?` marker preserved instead of looking like ordinary inline code.
- Updated dependencies [8e90094]
  - @cosense-site-kit/core@0.3.2

## 0.4.1

### Patch Changes

- bd053d2: Validate URL schemes in `.site` declarations: `nav[].href` must be http(s)/mailto/tel, a site-relative path, or a fragment (a `javascript:` href passes Astro's attribute escaping untouched), and `redirects` destinations must be slugs or site-relative paths — no open redirects to external sites. `navHref` in theme-utils additionally guards protocol-relative `//host` paths and runs hrefs through `safeHref` as defense in depth.
- Updated dependencies [0982ff4]
- Updated dependencies [a1b77b0]
- Updated dependencies [f976209]
- Updated dependencies [7d7ac4d]
- Updated dependencies [47ab6b2]
- Updated dependencies [bd053d2]
  - @cosense-site-kit/core@0.3.1

## 0.4.0

### Minor Changes

- 4d143ce: Add helpers for cross-document View Transition morphs:

  - `vtName(slug)` — derives a stable, page-unique `view-transition-name` from a slug (non-ident characters collapsed; non-ASCII slugs pass through).
  - `PageContent` gains optional `morphName` / `morphImageUrl` props to apply a `view-transition-name` to the first matching image block, pairing it with a list card thumbnail for a shared-element morph.

## 0.3.0

### Minor Changes

- 8b1d6a9: feat: hide a page's dates with `#no-date`

  Adds a `#no-date` control tag. A page carrying it renders without its publish and
  update dates — for pages like About where a date isn't meaningful. The dates
  still exist in the data (list ordering, RSS `pubDate`, sitemap `lastmod`); only
  the display is suppressed, both on the page header and in the home/archive list
  cards.

  - `@cosense-site-kit/theme-utils` exports `NO_DATE_TAG` and `hidesDates(tags)`,
    and treats `no-date` as a hidden control tag (no chip, not a browsable
    category) — same family as `#publish`/`#draft`.
  - `@cosense-site-kit/theme-default`'s `page` template and the list meta rows
    honour it.

## 0.2.5

### Patch Changes

- Updated dependencies [67e3916]
  - @cosense-site-kit/core@0.3.0

## 0.2.4

### Patch Changes

- 3522a79: fix(theme-utils): drop unsafe schemes from collection citation URLs

  A citation item's `url` flowed straight into an `<a href>` without the
  scheme allow-list that inline markdown links already pass through, so a
  `javascript:`/`data:` URL would render as a live link. `parseCollection` now
  sanitizes citation URLs at parse time via a shared `safeHref` helper (also
  exported), and the template renders plain text when the URL is dropped.

- Updated dependencies [3522a79]
- Updated dependencies [3522a79]
  - @cosense-site-kit/core@0.2.4

## 0.2.3

### Patch Changes

- f2652b0: Add a generic, data-driven `collection` page template.

  theme-default registers a new `collection` template (opt in with
  `#template/collection`, or a `.site` `templates:` mapping). It renders the first
  YAML code block on a page as a set of list sections — suitable for a CV,
  publication list, works/portfolio index, link list, and so on. Each item renders
  from whichever fields it carries (`label`/`period`/`term`/`date`/`year`, `title`,
  `authors`/`source`, `description`, `url`); a section automatically grows "All + tag"
  filter chips when its items carry `tags` (or any boolean-true field). Section
  headings come from the YAML keys, in document order.

  theme-utils gains the pure, tested helpers `parseCollection` and
  `renderInlineLinks` (and a `yaml` dependency).

## 0.2.2

### Patch Changes

- c8274b5: `PageContent` highlights code blocks at build time with Astro's bundled Shiki (dual light/dark theme) instead of emitting a plain `<pre><code>`. Unknown languages fall back to `plaintext` so the build never fails on an exotic extension, and the inferred language is kept on the `<pre>` as `data-language`. Every theme now gets syntax-highlighted code; per-skin colors and line numbers stay the theme's CSS to style.
- 9c703fb: Add shared SEO builders and fix list/quote/image rendering:

  - New dependency-free builders any theme can use to serve discovery endpoints: `buildSitemap`, `buildRssFeed`, `buildRobotsTxt`, and the `escapeXml` helper they share.
  - New `buildListTree` plus a recursive `ListTree.astro` component: consecutive list blocks are folded into one properly nested `<ul>`/`<ol>` (with `<ol>` for ordered lists) instead of a separate single-item `<ul>` per line.
  - `PageContent` now groups consecutive quote lines into one `<blockquote>` and renders inline images as `<img>` (via `Inline`), matching core's richer parser output.

- 3a255f8: Table cells now keep their inline markup. The intermediate `table` block's `rows` changed from `string[][]` (each cell a flattened string) to `InlineNode[][][]` (each cell an `InlineNode[]`), so links, decorations, code and icons inside a `table:` cell survive instead of being collapsed to text — and a page link inside a cell now counts in the link graph. `PageContent` renders each cell through `Inline`.

  Note: this is a breaking change to the v1 intermediate schema's `table.rows` shape. It is intentional pre-1.0 (no external consumers); a theme that read `table.rows` as strings must read cells as `InlineNode[]`.

- 3669423: Embed YouTube videos. A bare (unlabeled) YouTube URL on its own line — `watch?v=`, `youtu.be/`, `/shorts/`, `/embed/` — now becomes an `embed` block (mirroring Cosense's auto-embed), instead of a plain link. Labeled links (`[url text]`) and inline URLs stay links.

  - core's parser classifies the embed kind (`embedKind`); the `embed` block was already in the schema, so no schema change.
  - theme-utils gains `youtubeEmbedSrc(url)` (extracts the video id, returns a `youtube-nocookie.com` embed URL) and `PageContent` renders a lazy-loaded, privacy-friendly responsive `<iframe>`; URLs it can't parse fall back to a link.
  - theme-default styles the player as a responsive 16:9 box.

  The classifier is structured to extend to more providers (Vimeo, Spotify, …) by adding a host check.

- Updated dependencies [9c703fb]
- Updated dependencies [3a255f8]
- Updated dependencies [3669423]
  - @cosense-site-kit/core@0.2.2

## 0.2.1

### Patch Changes

- 4e845c6: Add `formatDate(iso)` (YYYY-MM-DD, UTC) to the public API. theme-default's home/archive/page templates now import it, so theme-utils must be republished alongside theme-default@0.2.1 — otherwise the published theme-default builds against a theme-utils that doesn't export `formatDate`. Versioned as a patch so it stays within the `^0.2.0` range every consumer (and theme-default) already declares.

## 0.2.0

### Minor Changes

- b367a49: Share the theme integration plumbing in theme-utils so every theme — theme-default and third-party alike — sits on the same base instead of copy-pasting it. Adds `pagePaths()` (the `/[...slug]` getStaticPaths boilerplate) and `optionsVirtualModule(id, options)` (the `virtual:<theme>/options` Vite plugin). theme-default now uses both.

### Patch Changes

- Updated dependencies [a282ee9]
  - @cosense-site-kit/core@0.2.0
