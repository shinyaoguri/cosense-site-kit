---
"@cosense-site-kit/core": patch
---

パーサが未対応の記法（未知のノード型）を返したとき、本文を黙って消さず raw テキストのまま残し、`doctor` の Pipeline warnings に `unsupported notation` として出すようにしました。`SiteSource.normalize` は省略可能な `onWarn` を受け取ります。
