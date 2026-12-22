---
"@cosense-site-kit/core": patch
"@cosense-site-kit/astro": patch
"@cosense-site-kit/cli": patch
---

公開ページや `.site` の設定が、Cosense での操作では説明できない形で消えたら、ビルドを失敗させるようにしました。欠けたサイトは公開されず、前回の公開内容が残ります。`.site` の YAML を書き間違えたときも止まります。意図した変更なら `cosense-site fetch --accept-missing` で続けられます。`astro build` は、取り込みに失敗したときに空のナビ・ホームで続行せず、失敗するようになりました。
