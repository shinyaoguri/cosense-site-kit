# コントリビューションガイド

cosense-site-kit **本体（フレームワーク）の開発手順・CI 構成・npm 公開フロー**をまとめます。
フレームワークの使い方は [README](README.md) と [docs/guide/](docs/guide/)、テーマ自作の詳細は [docs/THEMES.md](docs/THEMES.md) を参照してください。

## 前提

- **Node.js >= 24**（CI と同じメジャー。`package.json` の `engines` で強制）
- **npm**（このリポジトリは npm workspaces 構成です。pnpm / yarn は使いません）

## セットアップ

```bash
git clone https://github.com/shinyaoguri/cosense-site-kit.git
cd cosense-site-kit
npm install      # ルートで一括（全 workspace の依存を解決）
npm run build    # 各パッケージを tsup でビルド（dist 生成）
```

## リポジトリ構成（npm workspaces）

`package.json` の `workspaces: ["packages/*", "site"]`。

| パッケージ | 役割 |
|---|---|
| `packages/core` | fetch・parse・normalize・pipeline・スキーマ・設定ローダー。**Cosense API 依存はここに隔離**する |
| `packages/astro` | Astro 用 Content Loader + `cosense()` インテグレーション |
| `packages/theme-utils` | テーマ共通ヘルパー（`loadStructure` / `parseCollection` / `Inline`・`PageContent` 等） |
| `packages/theme-default` | デフォルトテーマ（テンプレート・スキン・Pagefind 検索） |
| `packages/cli` | `cosense-site`（init / fetch / validate / doctor / deploy） |
| `site` | **公式ドキュメントサイト本体**（dogfooding）。`@cosense-site-kit/*` を `"*"`＝ローカル workspace から解決し、Cosense プロジェクト `cosense-site-kit` を公開元にする |

## 日常の開発コマンド（リポジトリのルートで実行）

| コマンド | 内容 |
|---|---|
| `npm run build` | 全パッケージを tsup でビルド |
| `npm run dev` | 全パッケージを tsup `--watch` |
| `npm test` / `npm run test:watch` | vitest（純粋ユニット ＋ Astro Container API のレンダリングテスト） |
| `npm run test:upstream` | 実 Cosense API に当てる上流カナリア（ネットワークあり。`npm test` には含まれない） |
| `npm run typecheck` | 各パッケージで `tsc --noEmit` |
| `npm run lint` | `biome check .` |
| `npm run format` | `biome format --write .` |

> `.astro` ファイルは biome がマークアップ内のシンボル使用を追えないため、未使用 import/変数の偽陽性が出ます（既知のベースライン。`.ts` のエラーだけ気にすればOK）。

## ドキュメントサイト（`site/`）をローカルで確認

`site` は workspace メンバーなので、ローカルの `theme-default` 等の変更が**そのまま反映**されます（npm 公開は不要）。

```bash
npm run build                     # 先にパッケージをビルド（site は dist を参照する）
cd site
npm run fetch                     # Cosense からページ取得 → .cosense-cache/
npm run dev                       # http://localhost:4321/cosense-site-kit/
npm run build && npm run preview  # 本番出力（全文検索もここで動く）
```

## CI 構成（`.github/workflows/`）

### `ci.yml` と main のルールセット — 必須チェック

- **トリガ**: PR、`main` への push、`workflow_dispatch`。`check` ジョブが build → test → lint → typecheck を流す。
- `main` は **ルールセット**（[`.github/rulesets/main-protection.json`](.github/rulesets/main-protection.json)）で守られており、`check` が通った PR を squash でしかマージできない（直接 push・force push・削除も不可）。`gh pr merge --auto` は `check` の完了を待つ。
- 「chore: version packages」PR は `GITHUB_TOKEN` で作られるため、`pull_request` のワークフローが起動しない。そこで `release.yml` の `dispatch-ci` ジョブが、その PR のブランチに対して `ci.yml` を `workflow_dispatch` で起動する。ただし `workflow_dispatch` の check run は PR に紐づかず、必須チェックとして数えられない。そのため `ci.yml` の `report-status` ジョブが `check` の結果を同名のコミットステータス（context `check`）として head のコミットに書き込み、これが必須チェックを満たす（[#238](https://github.com/shinyaoguri/cosense-site-kit/issues/238)）。書き込み権限（`statuses: write`）を持つのはこのジョブだけで、checkout も依存のインストールもしない。必須チェックの名前・dispatch・ステータスの書き込みが外れていないかは `test/required-checks.test.ts` が検査する。
- ルールセットの変更は定義ファイルを直してから GitHub へ反映する（作成は初回のみ。更新は既存の ID に PUT）:
  ```bash
  gh api repos/shinyaoguri/cosense-site-kit/rulesets --jq '.[] | "\(.id) \(.name)"'
  gh api -X PUT repos/shinyaoguri/cosense-site-kit/rulesets/<id> --input .github/rulesets/main-protection.json
  ```

### `build.yml` — ドキュメントサイトのデプロイ

- **トリガ**: 手動（`workflow_dispatch`）＋ cron（1日2回）。**push では走りません**。
- **流れ**: `npm ci` → `npm run build`（パッケージ）→ CLI で Cosense fetch → `astro build`（`site/`）→ `site/dist` を GitHub Pages へデプロイ。
- ローカル（workspace）のパッケージでビルドするため、**フレームワークの変更を docs に反映するのに npm 公開は不要**。`main` に入れた変更は、次の cron か手動実行でドキュメントへ反映されます。

### `release.yml` — npm への公開

- **トリガ**: `main` への push。
- [changesets/action](https://github.com/changesets/action) を使用。**npm trusted publishing（OIDC）でトークン不要**（`id-token: write` で OIDC を取得）。
- **ジョブ構成**: `verify`（読み取り権限のみ）が `npm ci` → build → test → lint → typecheck を流し、`packages/*/dist` を artifact で渡す。書き込み・OIDC 権限を持つ `release` は `npm ci --ignore-scripts` で changesets CLI だけ用意し、受け取った dist をそのまま公開する。**公開権限のあるジョブで依存のスクリプト・ビルド・テストを走らせない**ため（`test/dependency-consistency.test.ts` が検査）。アクションはすべて SHA 固定。
- **動作**:
  - changeset がある状態で push → 「**chore: version packages**」PR を自動で開く/更新（`changeset version`：バージョン上げ＋CHANGELOG 更新＋changeset 消費）。
  - その PR をマージ → changeset が無くなった次の実行で `changeset publish`（`verify` がビルドした dist を公開）→ npm 公開＋ git タグ。

### `release-reminder.yml` — リリース PR の滞留検知

- **トリガ**: 毎日の cron と `workflow_dispatch`。
- 「chore: version packages」PR は**人がマージするまで公開されません**。開いたまま放置されると、main では直っているのに利用側には npm 上の旧版しか見えず、原因に気付けません（[#140](https://github.com/shinyaoguri/cosense-site-kit/issues/140)）。
- そこで、この PR が **3 日以上 open** のままなら、`release-reminder` ラベル付きの Issue を 1 件開き、オーナーをアサインします（[#143](https://github.com/shinyaoguri/cosense-site-kit/issues/143)）。
- PR がマージされると、次の実行でその Issue を自動で閉じます。
- 判定と開閉の処理は `scripts/check-stale-release-pr.sh` にあります（テストは `test/release-reminder.test.ts`）。
- 公開は人の判断に残すため、自動マージはしません。

### `upstream-canary.yml` — 上流変更の検知

Cosense API や記法パーサ（`@progfay/scrapbox-parser`）の変更は、例外を投げずに**緑のまま生成結果だけを劣化させる**ことがあります（[#216](https://github.com/shinyaoguri/cosense-site-kit/issues/216)）。これを次の 4 つで拾います。

| いつ | 何が拾う | 落ち方 |
|---|---|---|
| パーサ更新の PR（dependabot） | `parse/scrapbox.ts` の switch の網羅性チェック（`satisfies never`） | パーサが新しいノード／ブロック型を足すと `npm run typecheck` が落ちる。変換を足して直す |
| ビルド時（利用者のサイトを含む） | 同じ箇所の実行時フォールバック | 未知のインラインは raw テキストのまま残し（未知ブロックは本文を持たないので捨てる）、`page "X": unsupported notation (…)` を pipeline warning に出す → `cosense-site doctor` に載る |
| 毎日の cron と `workflow_dispatch`（`canary` ジョブ） | `npm run test:upstream`（`packages/core/test/upstream/*.canary.ts`） | 実 API で dogfood プロジェクトの「Kitchen sink」ページを取得し、core が使う optional フィールドがまだ返るか、期待するノード種別がすべてパースされるかを確かめる。失敗すると `upstream-canary` ラベルの Issue を開く（open のものがあればコメントを足す） |
| 同上（`published` ジョブ） | npm に公開済みの `@cosense-site-kit/*` を、lockfile 無しで `site/` のコピーに入れて `fetch` と `astro build` を通す | 依存パッケージの壊れた版などで、lockfile の無い利用者のサイトが組み立てられなくなると落ちる（[#260](https://github.com/shinyaoguri/cosense-site-kit/issues/260)）。このリポジトリの CI は lockfile の版を使うので気付けない。main で直しても、リリースするまでは赤いまま。Issue の開き方は同じ |

- カナリアはスナップショット一致でなく「種別の集合が期待を含むか」で見るので、Kitchen sink ページを普通に編集しても鳴りません。**記法の見本をページから消したら `EXPECTED_KINDS` も合わせて**直してください（消したまま放置すると、その記法は検知の対象外になります）。
- **拾えないもの**: Cosense に新しい記法が増え、パーサも未対応の場合は plain text として返るので、AST からは区別できません。Cosense 側の描画との比較が要るため対象外です。

## dependabot PR の扱い

dependabot はマニフェストしか書き換えません。**バンプに手で追随すべきファイル**（公開パッケージの
`peerDependencies`、ツールの設定スキーマ、生成ワークフローのピン）は取り残されるので、
過去に何度も同じ形で PR が滞留しました（[#136](https://github.com/shinyaoguri/cosense-site-kit/issues/136)）。
追随漏れは文書ルールではなく**テストで落とす**方針です。

| 落ち方 | ガード |
|---|---|
| framework の major で `peerDependencies` が旧レンジのまま残る | `test/dependency-consistency.test.ts`（peer レンジが repo の astro major を含むか） |
| lint/format ツールの major・minor で config 移行が必要 | 同上（`biome.json` の `$schema` と `package.json` の宣言バージョンが **major.minor で** 一致するか。config の項目は minor 境界で増減するのでそこを見る。patch bump では鳴らない） |
| 生成ワークフローの action ピンが dogfood 版と乖離 | `packages/cli/test/generate.test.ts`（`ACTION_VERSIONS` と `build.yml`） |
| ビルドツールが未対応の major（例: tsup の d.ts 生成 × TypeScript 7） | `.github/dependabot.yml` の `ignore`（対応したら外す） |

security update だけは例外で、`npm_and_yarn group across N directories` として各 `package.json` を
個別に書き換えルートの単一 lockfile を更新しないため、`npm ci` が sync エラーで落ちます。この形の PR は
個別に直さず**まとめてクローズし、ローカルで `npm audit fix` を流した 1 本の PR に置き換えて**ください。

## リリース / npm 公開フロー（changesets）

公開は **`npm publish` を手で叩きません**。`changeset を書く → PR を main にマージ → 自動 PR をマージ` の3手で CI が公開します。

1. 変更をブランチで実装してコミット（`main` へは PR 経由でしか入れられない）。
2. **changeset を追加**:
   ```bash
   npx changeset
   ```
   対象パッケージ・bump 種別（major/minor/patch）・要約を選ぶと `.changeset/*.md` が生成されます（フォーマットは単純なので、ファイルを直接書いても構いません）。
3. changeset をコミットし、PR を `main` にマージ。
4. CI が「**chore: version packages**」PR を自動作成（バージョン上げ＋CHANGELOG）。この PR の `check` は `dispatch-ci` が起動する。
5. **その PR をマージ** → CI が npm へ公開（OIDC）＋ git タグ。
6. 消費側（例: `~/Repos/shinyaoguri.com`）は caret 指定なので、次の `npm install` / CI ビルドで新バージョンを自動取得します。

### changeset の扱い（手動・使い捨て）

changeset は**自動では付きません**。リリースしたい変更ごとに**開発者が手で1つ追加**するものです。CI は changeset を作るのではなく**消費する**側です。

- **ライフサイクル（使い捨て）**: 開発者が `.changeset/*.md` を作る → 次のリリースまで溜まる → 「Version Packages」PR の `changeset version` が**消費して削除**＋バージョン上げ。なので `npx changeset status`（＝今リリースすると何が上がるか）は、未リリースの changeset がある時だけ中身を表示します。複数の changeset は溜まって次のリリースで1回に統合されます。リリース前ならいつでも編集・削除可。
- **付ける**: 公開パッケージ（`core` / `astro` / `theme-utils` / `theme-default` / `cli`）への、利用者に影響する変更（fix / feature / breaking）。変更と**同じ PR/コミット**に入れます。
- **付けない**: ドキュメント（README・CONTRIBUTING・`docs/`）、`site/`（`private: true` なので changesets が無視）、テスト、CI 設定、観測可能な変化のない内部リファクタ。
- **ファイルは直接書いてもOK**（`npx changeset` の対話を使わず）:
  ```markdown
  ---
  "@cosense-site-kit/theme-default": patch
  ---

  ここがそのまま CHANGELOG の1行になる要約。
  ```
- **このリポジトリには「PR に changeset 必須」チェック（changeset-bot 等）はありません**。忘れても `main` にはマージできますが、**誰かが changeset を足すまで公開されません**。リリースしたい変更には忘れず付けてください。形式上どうしても空にしたいときは `npx changeset --empty`。

### bump 種別の指針（pre-1.0）

- 本プロジェクトは **pre-1.0**。消費側は `^0.2.x` のような caret で依存します。
- **`^0.2.x` は `0.3.0` を拾いません**（0.x の caret はマイナーで固定されるため）。新機能であっても、消費側へ自動で届けたいなら **patch** bump が安全です（例: collection テンプレ追加時も theme-utils / theme-default を patch にした）。
- 破壊的変更も pre-1.0 のため in-place で可（[docs/architecture.md「スキーマのバージョニング」](docs/architecture.md#スキーマのバージョニング) 参照）。`.changeset/config.json` の `updateInternalDependencies: "patch"` により、パッケージ間の依存レンジも自動で更新されます。

### 公開の前提（初回のみ／設定済み）

- 各公開パッケージは npmjs.com 側で **trusted publisher** が設定済みであること（リポジトリ `shinyaoguri/cosense-site-kit` ＋ ワークフロー `release.yml`）。未設定だと publish が認証エラーになります。
- npm provenance のため、各 `package.json` に `repository`（＋ `directory`）を設定済み。

## 設計上の約束（PR を出す前に）

- **Cosense API 知識は `core` に閉じ込める** — theme / astro / cli から直接 `fetch()` したり scrapbox-parser 型を import しない。
- **中間スキーマ（`packages/core/src/schema/v1/`）は公開 API**。変更方針は [docs/architecture.md「スキーマのバージョニング」](docs/architecture.md#スキーマのバージョニング) を参照。
- ロジックは純粋関数に切り出し `packages/*/test/` に vitest を追加する（`.astro` は薄く保つ）。
