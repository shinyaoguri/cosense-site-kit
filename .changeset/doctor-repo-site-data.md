---
"@cosense-site-kit/cli": patch
---

`cosense-site doctor` に、サイトのリポジトリ側を見る検査 `Site data lives in Cosense` を追加。cosense-site-kit ではページやデータは Cosense 側に書くので、リポジトリに `src/pages/` の下のページ本文（`.md` など）、`src/content/` の下のファイル、`src/` の下のデータファイル（`.json` / `.yaml` など）、`astro/loaders` を使う `src/content.config.*` があると `warn` を出す。`git ls-files` に載るファイルだけを見るので、gitignore 済みの生成物は対象外。`warn` だけなので公開は止まらない。

GitHub Actions の Summary で doctor の警告の見出しを「一部が正しく取り込めていない可能性があります」から「確認が必要な点があります」に変えた。取り込みとは関係のない警告も出るようになったため。
