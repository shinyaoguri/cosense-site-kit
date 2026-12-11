---
"@cosense-site-kit/cli": patch
---

`cosense-site notify` を追加した。サイトの自動ビルドで問題（doctor の警告、公開の停止、取り込み・生成・公開の失敗）が見つかると、サイトのリポジトリ自身に `site-health` ラベルの Issue を立てる。問題が変わったときだけコメントし、同じ問題が続く間は黙り、解消したら閉じる。Issues が無効なリポジトリや API の失敗では注釈を出すだけで、ビルドは赤くしない。

`cosense-site deploy init` が生成する workflow は、既定で doctor の報告（`doctor --report`）を artifact に上げ、`issues: write` だけを持つ `notify` ジョブでこのコマンドを実行する。`notify` ジョブは checkout も依存のインストールもせず、CLI だけを `npx` で取得する。`--no-notify` で外せる。既存の workflow で有効にする手順は `docs/guide/deploy.md` の「異常の通知」を参照。
