---
"@cosense-site-kit/cli": patch
---

`cosense-site doctor` の `Site data lives in Cosense` の検出範囲を広げた。cosense-theme-starter の `npm run check` が持っていた検査を取り込み、`src/` 全体と `theme/`（vendored テーマの置き場）の Markdown、`theme/` のデータファイル、`cosenseLoader` で読み込まないコレクションも `warn` にする。

`--strict-repo-content` を付けると、この検査だけが `warn` ではなく `fail`（exit code 1）になる。リポジトリにデータを置かない原則を CI で守らせたいテンプレート向け。既定は `warn` のまま。
