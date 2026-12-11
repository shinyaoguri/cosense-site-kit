---
"@cosense-site-kit/core": patch
"@cosense-site-kit/cli": patch
---

doctor のリンク切れの警告を、Cosense にあるのに `#publish` が付いていないページへのリンクだけに絞りました。Cosense にまだ無いページへのリンクは、Cosense でよく使う書き方なので警告にせず、新しい check「Links to uncreated pages」に一覧するだけにします。これで、Cosense らしく書いたサイトで site-health の Issue が閉じなくなることがなくなります。
