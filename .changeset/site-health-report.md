---
"@cosense-site-kit/cli": patch
---

GitHub Actions の中で `fetch` / `doctor` を実行すると、取り込みの警告・公開を止めた問題・取り込みの失敗を、実行ページの注釈と Job Summary に日本語の直し方付きで出すようにしました（ワークフローの変更は不要）。`doctor --report <dir>` で `health.json` / `health.md` を書き出せます。
