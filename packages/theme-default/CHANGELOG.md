# @cosense-site-kit/theme-default

## 0.8.3

### Patch Changes

- 66450b3: 大文字小文字だけが違うタグ (`#post` と `#Post`) を 1 つのタグページにまとめる。これまでは `/tags/post` と `/tags/Post` に一覧が割れ、macOS など大文字小文字を区別しないファイルシステムでビルドすると出力が衝突して片方の一覧が消えていた。

  - theme-utils: タグページの slug を返す `tagSlug()` と、表記違いを束ねる `groupByTag()` を追加。`PageContent` 内のタグのリンクは `tagSlug()` を通す
  - theme-default: `/tags/[tag]`・sitemap・一覧カードのタグを上のヘルパー経由にした。見出しには最も多く使われている表記を出す

  **URL が変わる**: 大文字を含むタグのページは `/tags/Blog` → `/tags/blog` のように小文字の URL になる。旧 URL へのリダイレクトは出さない。

- Updated dependencies [2b10f20]
- Updated dependencies [66450b3]
  - @cosense-site-kit/core@0.4.9
  - @cosense-site-kit/theme-utils@0.5.4

## 0.8.2

### Patch Changes

- a4fdfb4: `dist/_headers` の CSP に `script-src 'self' 'wasm-unsafe-eval'` を加えました。Cosense の本文などから HTML に script が紛れ込んでも、実行されなくなります。

  - この制限を保つため、統合は Astro による小さな script のインライン化を止め、script をすべて別ファイルとして出力します。theme-default の LinkPreview も、`is:inline` をやめて通常の script にしました。
  - **更新すると止まりうるもの**（Cloudflare Workers で配信しているサイトのみ）:
    - テーマに足した Google Analytics などの外部 script
    - Cloudflare Web Analytics の自動挿入
    - 自作テーマの `is:inline` script やイベントハンドラ属性

    外部 script は `cosense({ csp: { scriptSrc: ["https://static.cloudflareinsights.com"] } })` のように許可元を足せば実行されます。script の制限そのものは `csp: false` で外せます。

- Updated dependencies [3080462]
- Updated dependencies [cab0bd6]
- Updated dependencies [3eb17a9]
  - @cosense-site-kit/core@0.4.7
  - @cosense-site-kit/theme-utils@0.5.3

## 0.8.1

### Patch Changes

- 2aade5f: `CHANGELOG.md` を npm の `files` に含めるようにした。これまで tarball に同梱されておらず、`npm view` やオフラインでは消費側がバージョン間の変更点を追えなかった。
- 2aade5f: 日付/メタ行の高レベルコンポーネント `<PageMeta>` を theme-utils に追加。ページのタグを受け取って `#no-date` を自分で解釈するので、テーマが `hidesDates()` を呼び忘れても制御タグが効く。判定だけ使いたい場合のために純粋関数 `pageMetaDates()` も export。theme-default の `page.astro` / `EntryCard.astro` を移行 (出力の変化なし)。
- Updated dependencies [2aade5f]
- Updated dependencies [2aade5f]
  - @cosense-site-kit/core@0.4.3
  - @cosense-site-kit/theme-utils@0.5.1

## 0.8.0

### Minor Changes

- 88977a6: Support Astro 7. `peerDependencies` now accept `^5.0.0 || ^6.0.0 || ^7.0.0`, and the in-repo dev/CI toolchain runs on Astro 7.1.x. Astro 5/6 consumers are unaffected — no source changes were needed for the major bump (build, tests, `astro check`, and `tsc --noEmit` all pass unchanged).

### Patch Changes

- 910b99f: Type-check `.astro` files with `astro check` (issue #74 Part 3). Both theme packages now run `astro check` before `tsc --noEmit` in `typecheck`, with a typecheck-only `src/content.config.ts` so templates are checked against the real page schema instead of `any`. Fixes surfaced by the new check: `<Code lang>` now receives a `CodeLanguage` (was `string`), and the template dispatcher narrows away the `undefined` from indexed access. No runtime behavior changes.
- Updated dependencies [88977a6]
- Updated dependencies [910b99f]
- Updated dependencies [0f0d914]
  - @cosense-site-kit/theme-utils@0.5.0

## 0.7.5

### Patch Changes

- b7c7247: fix(theme-default): keyboard/focus a11y for search, lightbox, copy, filters + IME-safe Esc

  - **IME-safe Escape**: the header and lightbox keydown handlers now ignore
    Escape fired during IME composition (`isComposing` / `keyCode === 229`), so
    cancelling a Japanese conversion no longer closes the search overlay and
    discards the query.
  - **Search overlay**: the box is now `role="dialog" aria-modal="true"`, focus is
    trapped inside while open, and closing returns focus to the search trigger
    instead of dropping it to `<body>`.
  - **Lightbox**: content images are now keyboard-operable (focusable,
    `role="button"`, Enter/Space to open — WCAG 2.1.1), the dialog has a visible
    close button that receives focus on open, focus is trapped, and closing
    restores the previously focused element.
  - **Code copy button**: reveals on `:focus-visible`, so Tab no longer lands on
    an invisible control.
  - **Collection filter chips**: expose `aria-pressed` and keep it in sync, so the
    active filter is announced to screen readers.

  Adds a shared `focus-trap` helper used by the search overlay and lightbox.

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

- 59d8926: fix(theme-default): meet WCAG AA contrast on text tokens

  `--color-text-muted` (2.81:1 light / 4.21:1 dark) and `--color-text-faint`
  (1.64:1 / 2.07:1) fell below WCAG 2.x AA (4.5:1) yet were used for real content
  — list-card dates, page/summary text, the TOC, the 404 code, tag "+N" badges —
  so dates and summaries were effectively unreadable for low-vision users and in
  bright sunlight.

  `--color-text-muted` is darkened to clear 4.5:1 on both the base and card
  backgrounds in light (#72716c) and dark (#8f8e8a). `--color-text-faint` is
  reclassified as decorative-only (underlines, TOC bars) and its former text uses
  are repointed to `--color-text-muted`. Adds a contrast regression test that
  parses the light tokens from global.css, merges presetDark, and asserts every
  text token clears 4.5:1 against both backgrounds — so future skins are checked
  automatically.

- aa433d5: refactor(theme-default): extract a shared EntryCard, fixing the missing date on tag pages

  The page-list card markup was copy-pasted across the home, /posts and /tags/<tag>
  templates and had already drifted: the tag list had silently lost its date row,
  so the same page looked different on /posts and /tags/<tag>. The card is now a
  single `EntryCard.astro` used by all three (with a `showDate` prop for explicit
  opt-out), so they can't drift again and tag pages show dates like the others.

- 9135237: fix(theme-default): don't show a link preview after the pointer has left

  The hover preview fetched `link-previews.json` on first use but never re-checked,
  after the await, whether the pointer/focus was still on the link. On a slow
  connection a brief hover could pop a card seconds later with nothing hovered, and
  it lingered until the next scroll/Esc. `show()` now tracks the current link and
  bails after the fetch if focus/hover has moved on.

- a4fbc3f: fix(theme-default): guard template/skin registry lookups against prototype keys

  The per-page template registry and the skin preset registry were plain-object
  lookups with a `?? Page` / truthy fallback. Because `??` only catches
  undefined/null, an inherited key like `#template/constructor` resolved to
  `Object.prototype.constructor` (a function) instead of falling back — Astro then
  tried to render a non-component and threw `NoMatchingRenderer`, crashing the
  entire `astro build`. A single `#template/constructor` tag in Cosense could halt
  every unattended cron build until the tag was removed, breaking the documented
  "a bad tag never 500s" guarantee. The skin path had the same hole, silently
  applying an empty-token skin instead of warning and falling back.

  Both lookups now guard with `Object.hasOwn`, so only own registry keys resolve
  and unknown/inherited names fall back as promised. (core's `.site templates:`
  mapping is already prototype-safe via its `Object.entries` matcher.)

- c3fcd52: fix(theme-default,theme-utils): stable heading anchors + English TOC label

  The TOC assigned heading ids client-side as a running counter (`heading-3`), so
  anchors didn't exist before JS ran and shifted to a different heading whenever one
  was added or removed — breaking previously shared `#…` links. Headings now get a
  stable, text-derived id server-side (slugified, unicode-friendly, deduped with
  `-2` suffixes) in PageContent, and the TOC reads it. The TOC's `aria-label` was
  also hardcoded Japanese ("目次") while the rest of the UI is English; it's now
  "Table of contents".

- Updated dependencies [3e1f929]
- Updated dependencies [14972c8]
- Updated dependencies [3b3a561]
- Updated dependencies [2de33fe]
- Updated dependencies [ed190c2]
- Updated dependencies [e9ac3c9]
- Updated dependencies [0c67e12]
- Updated dependencies [a9e6b8a]
- Updated dependencies [8452a4e]
- Updated dependencies [e0b1b5a]
- Updated dependencies [53a1ae2]
- Updated dependencies [c3fcd52]
- Updated dependencies [e7c30d0]
- Updated dependencies [280561b]
  - @cosense-site-kit/core@0.4.2
  - @cosense-site-kit/theme-utils@0.4.8

## 0.7.4

### Patch Changes

- Updated dependencies [25b6dad]
  - @cosense-site-kit/core@0.4.0
  - @cosense-site-kit/theme-utils@0.4.7

## 0.7.3

### Patch Changes

- daeac04: Fix the Spotify embed card height: `height: auto` on the iframe overrode its `height` attribute and collapsed it to the default ~150px, so the card no longer matched the player (empty gap, or compact content in an oversized box). The fixed-height container now gets the player height (152 compact / 352 full) inline and the iframe fills it exactly. Also fixes a stray JSX comment that leaked into the embed `<div>` markup.
- b9dda01: Render `[[name.icon]]` (strongIcon) larger than `[name.icon]`, matching Cosense. The intermediate icon node now carries a `strong` flag, and theme-default sizes strong icons at ~2.5× the normal inline icon. Previously both forms rendered at the same size.
- Updated dependencies [daeac04]
- Updated dependencies [b9dda01]
- Updated dependencies [dd80acb]
  - @cosense-site-kit/theme-utils@0.4.5
  - @cosense-site-kit/core@0.3.4

## 0.7.2

### Patch Changes

- 83a00bc: Fix `[name.icon]` icons breaking the line mid-sentence: the body-image rule's `display: block` was never overridden for icons, so they rendered on their own line instead of inline with the text like on Cosense.
- Updated dependencies [8e90094]
  - @cosense-site-kit/core@0.3.2
  - @cosense-site-kit/theme-utils@0.4.2

## 0.7.1

### Patch Changes

- b23f95e: Fix XSS: escape `<` in the JSON-LD `<script>` payload so a page title containing `</script>` cannot break out of the script element
- 8d4bc29: Theme fixes: the hover TOC panel now uses theme tokens for its background (it was hardcoded white, unreadable on the dark skin) and opens on keyboard focus (`:focus-within`), tag pages sort newest-first like home and /posts, `/posts` is included in sitemap.xml when a posts tag is configured, and the virtual options type shim gained the missing `search` field.
- Updated dependencies [0982ff4]
- Updated dependencies [a1b77b0]
- Updated dependencies [f976209]
- Updated dependencies [7d7ac4d]
- Updated dependencies [47ab6b2]
- Updated dependencies [bd053d2]
  - @cosense-site-kit/core@0.3.1
  - @cosense-site-kit/theme-utils@0.4.1

## 0.7.0

### Minor Changes

- 4d143ce: Richer default theme interactions and content image handling:

  - **View Transitions** — native cross-document page transitions (soft cross-fade), a persistent sticky header, a title morph between article pages, and a thumbnail → first-image morph from list cards into the page they open. Chromium-only with graceful fallback; respects `prefers-reduced-motion`.
  - **Image lightbox** — clicking a content image opens a full-screen zoom overlay (click or Escape to close). Progressive enhancement; inline icons and linked images are left alone.
  - **Content image sizing** — portrait/tall images are height-capped so they no longer dominate the page, while normal images still fill the content width.
  - Removed the duplicated tag-chip row from the post header (the page's `#tag`s already render inline in the body).

### Patch Changes

- Updated dependencies [4d143ce]
  - @cosense-site-kit/theme-utils@0.4.0

## 0.6.0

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

### Patch Changes

- Updated dependencies [8b1d6a9]
  - @cosense-site-kit/theme-utils@0.3.0

## 0.5.0

### Minor Changes

- 4f75adb: feat(theme-default): keep list cards a stable size when any field overflows

  Tunes the article-list cards (home "Recent", `/posts`, and tag pages) so no
  single oversized field changes a card's footprint:

  - **Summary** now uses up to two lines (was one) before an ellipsis — a longer
    excerpt is allowed, but it can't grow the card without bound.
  - **Title** still clips to a single line with an ellipsis.
  - **Tags** fit to the card width: a new `EntryTags` component renders every
    public tag on one line, and a small client script measures how many fit the
    card's current width, hides the overflow, and labels a `+N` badge with the
    remainder (recomputing on resize and after web fonts load). So the row shows as
    many tags as fit rather than a fixed count. With no JS the row simply clips to
    one line — the card keeps its height either way.

  `EntryTags` replaces the inline tag markup the three list templates duplicated.

## 0.4.1

### Patch Changes

- Updated dependencies [67e3916]
  - @cosense-site-kit/core@0.3.0
  - @cosense-site-kit/theme-utils@0.2.5

## 0.4.0

### Minor Changes

- ed59c88: feat(theme-default): show tags in list views and keep list rows a uniform height

  Article list entries (the home "Recent" section, `/posts`, and tag pages) now
  display each page's public tags as small chips, reusing the same clickable
  `/tags/<tag>` chips as the page header. Control and metadata tags (`#publish`,
  `#published/…`, `#template/…`) stay hidden via `isPublicTag`.

  List rows are also normalised to a single height: the title and the first-line
  summary are each clamped to one line with an ellipsis, and the date sits with
  the tags on a single clipped meta row. A long first line or a page with many
  tags no longer makes its row taller than its neighbours. The global `.summary`
  (site description, profile hero) is intentionally left untruncated.

## 0.3.0

### Minor Changes

- a99e532: feat(theme-default): add a custom 404 page

  The theme now injects a `/404` route, so Astro emits a top-level `dist/404.html`
  that GitHub Pages and Cloudflare Workers Static Assets serve for unknown paths
  (previously visitors hit the host's generic 404). It's a minimal page — a large
  `404`, a short message, and a base-aware link back home — reusing the shared
  header (with its search box). The page carries no `data-pagefind-body`, so it
  stays out of the search index, and it is not listed in the sitemap.

  The Cloudflare deploy generator (`cosense-site deploy init`) now writes
  `assets.not_found_handling: "404-page"` into `wrangler.jsonc` so Workers actually
  serves the page with a real 404 status. Existing Cloudflare sites should re-run
  `cosense-site deploy init --target cloudflare-workers --force` to pick this up;
  GitHub Pages needs no config change.

## 0.2.5

### Patch Changes

- 3522a79: fix(theme-default): tighten pagefind dev-server path containment

  The dev middleware that serves `pagefind/*` checked `file.startsWith(outDir)`,
  which also admits a sibling directory like `<outDir>2`, and let a malformed
  percent-encoding throw out of `decodeURIComponent`. It now decodes defensively
  and requires the resolved path to be the output directory or a separator-bounded
  descendant. Dev-server only; production output is unaffected.

- Updated dependencies [3522a79]
- Updated dependencies [3522a79]
- Updated dependencies [3522a79]
  - @cosense-site-kit/theme-utils@0.2.4
  - @cosense-site-kit/core@0.2.4

## 0.2.4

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

- Updated dependencies [f2652b0]
  - @cosense-site-kit/theme-utils@0.2.3

## 0.2.3

### Patch Changes

- c8274b5: Code blocks now show syntax highlighting (via theme-utils' build-time Shiki) and line numbers. Adds CSS that switches the Shiki palette to the dark set under the dark skin and numbers each line via a CSS counter. The existing language label and copy button still work.
- 9c703fb: Add SEO / social output and discovery endpoints:

  - New routes: `/sitemap.xml` (all pages + home + tag indexes, with `lastmod`), `/robots.txt` (points at the sitemap), and `/feed.xml` (RSS 2.0 of the posts).
  - `Layout` now emits OpenGraph and Twitter Card meta, a canonical link, JSON-LD, and an RSS `<link rel="alternate">` when the site declares a posts tag. Content pages use `og:type=article` and their page image (falling back to the favicon).
  - Inline images get a style so they flow within the text line rather than inheriting the block-image margins.

- 3669423: Embed YouTube videos. A bare (unlabeled) YouTube URL on its own line — `watch?v=`, `youtu.be/`, `/shorts/`, `/embed/` — now becomes an `embed` block (mirroring Cosense's auto-embed), instead of a plain link. Labeled links (`[url text]`) and inline URLs stay links.

  - core's parser classifies the embed kind (`embedKind`); the `embed` block was already in the schema, so no schema change.
  - theme-utils gains `youtubeEmbedSrc(url)` (extracts the video id, returns a `youtube-nocookie.com` embed URL) and `PageContent` renders a lazy-loaded, privacy-friendly responsive `<iframe>`; URLs it can't parse fall back to a link.
  - theme-default styles the player as a responsive 16:9 box.

  The classifier is structured to extend to more providers (Vimeo, Spotify, …) by adding a host check.

- Updated dependencies [c8274b5]
- Updated dependencies [9c703fb]
- Updated dependencies [9c703fb]
- Updated dependencies [3a255f8]
- Updated dependencies [3669423]
  - @cosense-site-kit/theme-utils@0.2.2
  - @cosense-site-kit/core@0.2.2

## 0.2.2

### Patch Changes

- bc233b0: Render the site favicon. The Layout now emits `<link rel="icon" href={site.icon}>` from `virtual:cosense-site-kit/site` — the icon of the project's first (or home) page, matching Cosense's favicon behavior.
- Updated dependencies [bc233b0]
  - @cosense-site-kit/core@0.2.1

## 0.2.1

### Patch Changes

- 94cf9f5: Fix the published package missing `src/presets/`. `components/Layout.astro` imports `resolveActiveSkin` from `../presets`, but the `files` allowlist enumerated `src/` subdirectories and omitted `presets/`, so `.astro` (shipped raw) couldn't resolve it and any npm consumer building with the theme failed with `Could not resolve "../presets"`. The in-repo docs site uses workspace deps where `presets/` is present locally, so it never surfaced. Now ships the whole `src/` (matching `theme-utils`) so a new source dir can't be left out of the tarball again.
- Updated dependencies [4e845c6]
  - @cosense-site-kit/theme-utils@0.2.1

## 0.2.0

### Minor Changes

- a282ee9: Let operators switch the theme-default skin from Cosense — no repo or code edit. theme-default now reads `theme.skin` from the `.site` YAML and applies the matching named skin (`light` / `dark`), so changing the look is just an edit in Cosense that the next build picks up. A `theme.skin` in `.site` takes precedence over a `preset` wired in `astro.config.ts` (the developer default). core's `SiteStructure` gains an optional `theme` section (`{ skin?: string }`, kept loose for future fields).
- cf7351a: Add preset (skin) support. `themeDefault({ preset })` recolors the theme via CSS design-token overrides with no new templates — skins are data, not packages, so they don't duplicate rendering. Ships `presetDark`. Token overrides inject as an inline `style` on `<html>` (so they beat the `:root` defaults regardless of stylesheet order), `colorScheme`/`data-theme` are set for native UI, and the font `<link>` is now preset-driven via `fontHref`. The sticky-header background is now the `--color-header-bg` token.

### Patch Changes

- 5fe1058: `create-cosense-site --theme` now accepts any published npm theme package, not just featured ids. A theme declares a `cosenseSiteKit` block in its package.json (`{ kind, schemaVersion, skins }`); create reads it via `npm view` and wires `astro.config.ts` + the dependency — no core-repo edit or central registry needed. Featured ids (e.g. `default`) remain as curated shortcuts. theme-default ships this metadata.
- b367a49: Share the theme integration plumbing in theme-utils so every theme — theme-default and third-party alike — sits on the same base instead of copy-pasting it. Adds `pagePaths()` (the `/[...slug]` getStaticPaths boilerplate) and `optionsVirtualModule(id, options)` (the `virtual:<theme>/options` Vite plugin). theme-default now uses both.
- Updated dependencies [a282ee9]
- Updated dependencies [b367a49]
  - @cosense-site-kit/core@0.2.0
  - @cosense-site-kit/theme-utils@0.2.0
