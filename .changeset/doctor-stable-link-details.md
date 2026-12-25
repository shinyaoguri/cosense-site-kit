---
"@cosense-site-kit/core": patch
---

リンク切れの内容が変わっていないのに、Cosense のページを編集しただけで site-health の Issue にコメントが付いたり、閉じた Issue と同じ内容の Issue が新しく立ったりする問題を直しました。doctor の「Internal page links resolve」と「Links to uncreated pages」は、リンク先を 8 件で切らずに全件、ページの並びに左右されない順で返します。

公開していないページへのリンクが警告されているサイトでは、更新後の最初のビルドで一度だけ、同じ内容の通知が改めて届くことがあります。
