---
"@cosense-site-kit/core": patch
---

記法パーサ `@progfay/scrapbox-parser` を 10.1.1 に固定しました。2026-12-21 に公開された 10.1.2 は中身（`dist/`）が入っておらず、lockfile の無いサイトのビルドが `ERR_MODULE_NOT_FOUND` で失敗していました。今後のパーサの更新は、cosense-site-kit の CI を通ったものだけが届きます。
