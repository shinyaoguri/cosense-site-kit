---
"@cosense-site-kit/theme-utils": patch
"@cosense-site-kit/theme-default": patch
---

大文字小文字だけが違うタグ (`#post` と `#Post`) を 1 つのタグページにまとめる。これまでは `/tags/post` と `/tags/Post` に一覧が割れ、macOS など大文字小文字を区別しないファイルシステムでビルドすると出力が衝突して片方の一覧が消えていた。

- theme-utils: タグページの slug を返す `tagSlug()` と、表記違いを束ねる `groupByTag()` を追加。`PageContent` 内のタグのリンクは `tagSlug()` を通す
- theme-default: `/tags/[tag]`・sitemap・一覧カードのタグを上のヘルパー経由にした。見出しには最も多く使われている表記を出す

**URL が変わる**: 大文字を含むタグのページは `/tags/Blog` → `/tags/blog` のように小文字の URL になる。旧 URL へのリダイレクトは出さない。
