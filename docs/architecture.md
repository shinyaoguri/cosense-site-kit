# アーキテクチャ

## データの流れ

```
Cosense public project
   │
   │  list + 差分 fetch（cache: .cosense-cache/）
   ▼
@cosense-site-kit/core
   • fetch / parse / normalize / validate
   • publish フィルタ（include/exclude tags）
   • slug + 内部リンク解決 + backlinks
   • .site の site.yaml を SiteStructure にパース
   │
   ▼
バージョン付き中間 JSON  ← 安定した公開コントラクト（schemaVersion: "1"）
   │
   ▼
@cosense-site-kit/astro      （Astro Content Loader + Integration）
   │
   ▼
@cosense-site-kit/theme-*    （ルートを inject する Astro Integration）
   │
   ▼
静的サイト → 配信先（GitHub Pages / Cloudflare Workers Static Assets）
   │
GitHub Actions cron（デフォルトで 1 日 2 回）が全体を再ビルド。
```

設計の核となるルール: **Cosense API の知識は `core/src/source/cosense/` と `core/src/parse/scrapbox.ts` だけに置く**。テーマ・Astro・CLI は中間モデルしか触りません。Cosense API が変わったとき、修正範囲はその 2 ファイルだけで済みます（[ADR 0001](decisions/0001-cosense-api-knowledge-confined-to-core.md)）。

## スキーマのバージョニング

中間モデルは `schemaVersion: "1"` を持っています。スキーマ実体は `packages/core/src/schema/v1/` にあり、`@cosense-site-kit/core/schema` から re-export されています（[ADR 0002](decisions/0002-versioned-intermediate-schema.md)）。

> **pre-1.0 の注意**: 安定版（1.0）までは、この中間スキーマも予告なく破壊的に変更することがあります（`schemaVersion` は据え置きのまま形を変える場合があります）。「v1 を凍結し、破壊的変更は v2 とマイグレーションヘルパを並べて行う／テーマは特定バージョンに pin して追従する」というのは **1.0 以降の約束**です。

その他の設計判断は [docs/decisions/](decisions/) を参照してください。
