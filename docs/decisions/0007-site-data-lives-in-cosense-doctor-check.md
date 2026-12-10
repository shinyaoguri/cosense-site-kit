# 0007. サイトのデータをリポジトリに置いたら `doctor` が警告する

## 状態

採用

## 文脈

cosense-site-kit の原則は「サイトのデータ（ページ本文・サイト構造）は Cosense 側に持つ」こと。
README の「あとは Cosense 側で書くだけ」や、[THEMES.md](../THEMES.md) の「Cosense 側で書ける設定は
Cosense 側を優先」がこれを表している。ところが、利用者のサイトリポジトリにページ本文やデータを置いても、
kit としては何も検知していなかった（#236）。

唯一の先行例は、自作テーマ用テンプレート [cosense-theme-starter](https://github.com/shinyaoguri/cosense-theme-starter)
の `scripts/check.mjs`（`npm run check`）だった。`src/pages/` の有無、`src/` と `theme/` の Markdown、
Cosense 以外のコレクションを `fail` で検査していた。ただしこれもテンプレートからのコピーなので、
下に挙げる「テンプレートの CI に書く」案と同じ弱点を持つ。

検査をどこに置くかには次の候補があった。

- **テンプレート（cosense-theme-default）の CI に書く** — 「Use this template」で作ったリポジトリは
  作成時点のコピーなので、テンプレートを直しても既存の利用者には届かない。`cosense-site init` で
  作ったサイトにも届かない
- **`core` の `runDoctor` に入れる** — `core` の doctor はパイプラインの結果（中間モデル）を見るもので、
  作業ディレクトリを持たない。リポジトリのファイル走査は Cosense の知識でもない（[ADR 0001](0001-cosense-api-knowledge-confined-to-core.md)）
- **CLI の別サブコマンド（例: `cosense-site lint`）にする** — 既存リポジトリの CI はそのコマンドを
  呼んでいないので、workflow を書き換えるまで届かない

## 決定

`@cosense-site-kit/cli` の `doctor` コマンドが、core の検査に続けて `Site data lives in Cosense` を
1 項目足す。テンプレートの CI は既に `cosense-site doctor` を実行しているので、Dependabot による
CLI の更新だけで既存サイトにも届く。

- **重さは `warn` のみ**。`fail` は exit 1 になり、テンプレートの Dependabot PR の自動マージや
  生成 workflow の公開前ゲートを止めてしまう。また vendored テーマ（[ADR 0005](0005-theme-distribution-npm-import-and-vendored.md)）
  のように、利用者が正規にファイルを置く使い方があるので、誤検知を前提にする
- **走査対象は `git ls-files --cached --others --exclude-standard`**（作業ディレクトリ配下）。
  コミットされうるファイルだけを見るので、`public/cosense-icons/` のような gitignore 済みの生成物を
  拾わない。git 管理外では検査をスキップして `pass` にする
- **検出するもの**: `src/pages/` の下のページ本文（md / mdx / markdown / mdoc / html）、`src/content/`
  の下のファイル、`src/` の下のデータファイル（json / yaml / yml / csv / toml）、`astro/loaders` を
  使う `src/content.config.*`。`.astro` / `.ts` / `.css` などのコードは対象外
- **検出しないもの**:
  - `public/` — favicon・画像・`robots.txt` など正当なファイルが多く、誤検知が増える
  - `cosense.config.ts` の `source.project` の直書き — データではなく設定。`cosense-site init` 自身が
    直書きで生成する。テンプレートにデモ作者の値が残る問題（cosense-theme-default#37）は
    テンプレート固有なので、テンプレート側で扱う
- **除外の仕組みは設けない**。`warn` は何も止めないので、まずは「意図して置いたなら無視してよい」と
  案内するだけにし、`cosense.config` の設定キーを増やさない

### 追補: cosense-theme-starter の検査との一本化（#240）

starter の `check.mjs` と同じ原則を二重に、しかも重さを違えて検査していたので、kit 側を正本にした。

- **starter にしか無かった検出を取り込む**:
  - `src/` 全体と `theme/`（vendored テーマの置き場）の Markdown
  - `theme/` のデータファイル
  - `cosenseLoader` で読み込まないコレクション（`defineCollection` の数が `cosenseLoader` の数より多い。
    インラインの loader は `astro/loaders` を import しないため、import の検出だけでは拾えない）

  公開中の vendored テーマ（cosense-theme-lab・cosense-theme-starter と、そこから作ったサイト）の `theme/` は
  `.astro` / `.ts` / `.css` だけで構成されているので、誤検知は増えない
- **取り込まないもの**: starter の「`src/pages/` ディレクトリがあれば失敗」。`.astro` のルートを
  `src/pages/` に置く vendored テーマ（ADR 0005）は正当なので、kit の検査にはしない。
  starter 固有の規約として残すかは starter 側で決める
- **`fail` への昇格は CLI フラグ `--strict-repo-content` で行う**。starter は、自作テーマを書く AI
  エージェントにこの原則を守らせるため、CI を止めたい。既定は `warn` のまま変えず、止めたいテンプレートや
  サイトが CI で明示的に選ぶ。サイトの設定ではなく CI の呼び出し方の選択なので、`cosense.config` に
  設定キーは足さない（上の「設定キーを増やさない」と両立する）

## 影響

- 利用者がリポジトリにページを書くと、PR の CI（実行ページの注釈と Job Summary）に日本語の直し方付きで
  警告が出る。公開は止まらない
- 意図して置いたファイルがあるサイトでは、`doctor` を走らせるたびに同じ警告が出続ける。
  `health.json` の `fingerprint` は問題が変わらなければ同じなので、通知（#222）の重複は抑えられる
- 次のどれかが起きたら判断を見直す: 意図したファイルへの警告を消したいという要望が続く（→ 設定キーで
  除外できるようにする）、誤検知が多い（→ ルールを狭める）、逆にリポジトリへのデータ持ち込みで
  壊れたサイトが出る（→ 一部を `fail` に上げる）
