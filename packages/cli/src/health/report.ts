// Turn a doctor report into something the site's owner can act on: a coarse
// status, a fingerprint for de-duplicating repeat notifications, and a Japanese
// Markdown explanation (Job Summary today, an Issue body later — #222).
//
// The audience is someone who made their site from the starter template and may
// never read a build log, so each finding says what happened, who can fix it
// (you on Cosense, or the framework) and how. Everything here is pure; I/O lives
// in the commands.

import { createHash } from "node:crypto";
import type { DoctorCheck, runDoctor } from "@cosense-site-kit/core";
import { escapeForLog } from "@cosense-site-kit/core";
import { REPO_CONTENT_CHECK } from "./repo-content";

/** The doctor report shape (core exports the producer, not the type). */
export type HealthReportInput = Awaited<ReturnType<typeof runDoctor>>;

export type HealthStatus = "ok" | "warn" | "fail" | "crashed";

export interface HealthSummary {
  /** Bump when the shape changes; the notify step reads this file (#222). */
  version: 1;
  status: HealthStatus;
  /** Identifies the set of problems, so an unchanged report can stay quiet. */
  fingerprint: string;
  counts: { pass: number; warn: number; fail: number };
  project: string;
}

/** Shown as the project when the config itself failed to load. */
export const UNKNOWN_PROJECT = "（設定を読み込めませんでした）";

/** A report for a command that failed before doctor could run any check. */
export function crashReport(err: unknown): HealthReportInput {
  return { ok: false, checks: [], fatalError: err instanceof Error ? err.message : String(err) };
}

export function summarizeHealth(report: HealthReportInput, project: string): HealthSummary {
  const counts = { pass: 0, warn: 0, fail: 0 };
  for (const c of report.checks) counts[c.status]++;
  return {
    version: 1,
    status: statusOf(report),
    fingerprint: healthFingerprint(report),
    counts,
    project,
  };
}

function statusOf(report: HealthReportInput): HealthStatus {
  if (report.fatalError) return "crashed";
  if (report.checks.some((c) => c.status === "fail")) return "fail";
  if (report.checks.some((c) => c.status === "warn")) return "warn";
  return "ok";
}

/**
 * Hash of the problems only: non-passing checks by name, status and (sorted)
 * details. Messages are left out because they carry counts ("3 broken links")
 * that would make every run look new; details name the actual items.
 */
export function healthFingerprint(report: HealthReportInput): string {
  const problems = report.checks
    .filter((c) => c.status !== "pass")
    .map((c) => [c.name, c.status, [...(c.details ?? [])].sort()] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const payload = JSON.stringify({ fatal: report.fatalError ?? null, problems });
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

// ---------------------------------------------------------------------------
// Markdown

const REPO = "https://github.com/shinyaoguri/cosense-site-kit";
const GUIDE = `${REPO}/blob/main/docs/guide`;
const WRITING = `${GUIDE}/writing.md`;
const SITE_PAGE = `${GUIDE}/site-page.md`;
const MAX_DETAILS = 20;

interface Guidance {
  /** Japanese label shown as the heading. */
  title: string;
  /** What to do, in Markdown (trusted: written here, never from Cosense). */
  fix: string;
}

// Keyed by DoctorCheck.name (packages/core/src/doctor). A check missing here
// still renders under its English name and message, so a new core check
// degrades to "less friendly", never to "dropped".
const GUIDANCE: Record<string, Guidance> = {
  "Pipeline warnings": {
    title: "取り込み時の警告",
    fix: `日付・URL・\`.site\` 設定の書き方などが原因のものは、Cosense 側のページを直すと次回のビルドで消えます（[書き方](${WRITING})）。`,
  },
  "Publish rules produce pages": {
    title: "公開されるページが 0 件",
    fix: `公開したいページに \`#publish\` タグが付いているか確認してください（[書き方](${WRITING})）。`,
  },
  "Site-config page": {
    title: "サイト設定ページ (.site)",
    fix: `Cosense の設定ページ（既定は \`.site\`）と、その中の \`code:site.yaml\` ブロックを確認してください（[設定ページ](${SITE_PAGE})）。`,
  },
  "Nav references resolve": {
    title: "ナビゲーションのリンク先が公開されていない",
    fix: `\`.site\` の \`nav\` に書いたページに \`#publish\` を付けるか、\`nav\` から外してください（[設定ページ](${SITE_PAGE})）。`,
  },
  "Home reference resolves": {
    title: "トップページに指定したページが公開されていない",
    fix: `\`.site\` の \`home.page\` に書いたページに \`#publish\` を付けるか、正しいタイトルに直してください（[設定ページ](${SITE_PAGE})）。`,
  },
  "Featured references resolve": {
    title: "おすすめ (featured) のページが公開されていない",
    fix: `\`.site\` の \`featured\` に書いたページに \`#publish\` を付けるか、一覧から外してください。外さない場合は表示から黙って省かれます。`,
  },
  "Posts tag has content": {
    title: "記事一覧のタグが付いた公開ページが無い",
    fix: `記事一覧に出したいページに、\`.site\` の \`posts.tag\` で指定したタグと \`#publish\` の両方を付けてください。`,
  },
  "No orphan posts": {
    title: "記事タグはあるが公開されていないページ",
    fix: "記事一覧に出したいなら `#publish` を付けてください。下書きのままにしたいなら対応は不要です。",
  },
  "Redirect destinations exist": {
    title: "リダイレクト先のページが無い",
    fix: `\`.site\` の \`redirects\` の行き先を、公開されているページに直してください（[設定ページ](${SITE_PAGE})）。`,
  },
  "Internal page links resolve": {
    title: "リンク先のページが公開されていない",
    fix: "Cosense にはあるのに `#publish` が付いていないページへのリンクです。サイトではリンクにならず、ただの文字になります。公開してよいページなら `#publish` を付け、非公開のままにするならリンクを外してください。Cosense にまだ無いページへのリンクは、Cosense でもよく使う書き方なので警告しません（`cosense-site doctor` の「Links to uncreated pages」で一覧できます）。",
  },
  "Template mapping titles": {
    title: "テンプレートの割り当て先のページが無い",
    fix: `\`.site\` の \`templates\` に書いたページのタイトルを、公開されているページに合わせてください（[設定ページ](${SITE_PAGE})）。`,
  },
  "No slug collisions": {
    title: "URL (slug) の重複",
    fix: "同じ URL になるページが複数あります。どちらかのタイトルか、`#slug/...` タグで URL を変えてください。",
  },
  "No draft leak": {
    title: "下書きが公開されそうになった",
    fix: "公開を止めるタグ（`#draft` など）が付いたページが公開対象に入っていました。設定かタグを確認してください。",
  },
  [REPO_CONTENT_CHECK]: {
    title: "サイトのデータがリポジトリに置かれている",
    fix: `cosense-site-kit では、サイトのページやデータは Cosense 側に書きます。ページは Cosense に書いて \`#publish\` を付け（[書き方](${WRITING})）、ナビゲーションやトップページは \`.site\` で指定してください（[設定ページ](${SITE_PAGE})）。テーマの改造などで意図して置いているファイルなら、無視して構いません（既定では警告だけで、公開は止まりません。\`cosense-site doctor --strict-repo-content\` で実行している CI では失敗として扱われます）。`,
  },
};

const FRAMEWORK_NOTE = `\`unsupported notation\` を含む警告は、フレームワークが未対応の記法です。あなたの書き方の問題ではありません。\`@cosense-site-kit/*\` の更新で直るのを待つか、[cosense-site-kit に報告](${REPO}/issues)してください。`;
const TRANSIENT_NOTE =
  "取得の失敗（`fetch failed` など）は一時的な通信エラーのことが多く、次回の自動ビルドで直ることがほとんどです。続くようなら確認してください。";
const CRASH_FIX =
  "Cosense のプロジェクト名（リポジトリ変数 `COSENSE_PROJECT`）が正しいか、プロジェクトが公開設定か、Cosense が一時的に止まっていないかを確認してください。一時的な障害なら、次回の自動ビルドで直ります。";

const HEADLINE: Record<HealthStatus, string> = {
  ok: "✅ 問題は見つかりませんでした",
  warn: "⚠️ 警告があります: サイトは公開されましたが、確認が必要な点があります",
  fail: "❌ 公開を止めました: サイトは前回の内容のままです",
  crashed: "❌ 取り込みに失敗しました: 公開は止まり、サイトは前回の内容のままです",
};

const FETCH_WARN_HEADLINE = "⚠️ 取り込み時の警告: 一部が正しく取り込めていない可能性があります";

const SYMBOL = { warn: "⚠️", fail: "❌" } as const;

/** Japanese label for a check, falling back to its English name. */
export function checkTitle(name: string): string {
  return GUIDANCE[name]?.title ?? name;
}

export interface RenderOptions {
  project: string;
  /**
   * Which command is reporting. `fetch` runs before anything is published, so
   * its warning headline can't claim the site was published. Default: doctor.
   */
  stage?: "fetch" | "doctor";
  /** Link to the Actions run, when known. */
  runUrl?: string;
}

export function renderHealthMarkdown(report: HealthReportInput, opts: RenderOptions): string {
  const status = statusOf(report);
  const out: string[] = [];
  const headline =
    opts.stage === "fetch" && status === "warn" ? FETCH_WARN_HEADLINE : HEADLINE[status];
  out.push(`## ${headline}`);
  out.push("");
  out.push(`Cosense プロジェクト: ${inline(opts.project)}`);

  if (report.fatalError) {
    out.push("");
    out.push(fence([report.fatalError]));
    out.push("");
    out.push(`**直し方**: ${CRASH_FIX}`);
  }

  for (const check of report.checks) {
    if (check.status === "pass") continue;
    out.push("", ...renderCheck(check));
  }

  if (opts.runUrl) {
    out.push("", `[ビルドの実行ログ](${opts.runUrl})`);
  }
  return `${out.join("\n")}\n`;
}

function renderCheck(check: DoctorCheck): string[] {
  if (check.status === "pass") return [];
  const g = GUIDANCE[check.name];
  const heading = g ? `${g.title} (${inline(check.name)})` : inline(check.name);
  const lines = [`### ${SYMBOL[check.status]} ${heading}`, "", `内容: ${inline(check.message)}`];
  const details = check.details ?? [];
  if (details.length > 0) {
    const shown = details.slice(0, MAX_DETAILS);
    lines.push("", fence(shown));
    if (details.length > shown.length) lines.push(`ほか ${details.length - shown.length} 件`);
  }
  const fixes = [g?.fix, ...notesFor(check)].filter((s): s is string => Boolean(s));
  if (fixes.length > 0) lines.push("", `**直し方**: ${fixes.join("\n\n")}`);
  return lines;
}

// Pipeline warnings mix causes: some are the author's to fix, some are the
// framework's (unsupported notation) and some are transient network errors.
// Matching core's message wording is a soft coupling; a miss only drops a note.
function notesFor(check: DoctorCheck): string[] {
  const details = check.details ?? [];
  const notes: string[] = [];
  if (details.some((d) => /unsupported notation/.test(d))) notes.push(FRAMEWORK_NOTE);
  if (details.some((d) => /fetch failed|could not fetch|vendor failed|disappeared/.test(d))) {
    notes.push(TRANSIENT_NOTE);
  }
  return notes;
}

// Untrusted text (page titles, messages that quote them, the project name)
// placed in running Markdown. escapeForLog keeps it on one line, so it can't
// start a heading or list; HTML is entity-escaped; link brackets are escaped;
// and @/# get a zero-width space so they can't mention a user or reference an
// issue when this becomes an Issue body.
function inline(text: string): string {
  return escapeForLog(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([[\]])/g, "\\$1")
    .replace(/([@#])/g, "$1​");
}

// Untrusted lines inside a code fence: no Markdown is processed there, so only
// a backtick run long enough to close the fence needs breaking up.
function fence(lines: string[]): string {
  const body = lines.map((l) => escapeForLog(l).replace(/`{3,}/g, (m) => m.split("").join("​")));
  return ["```text", ...body, "```"].join("\n");
}
