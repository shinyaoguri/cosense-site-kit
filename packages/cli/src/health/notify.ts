// Decide what the notify step does with a site's own `site-health` Issue
// (#222, layer B): open one, add a comment when the problem changed, stay
// quiet, or close it on recovery. Everything here is pure — the command feeds
// in the job results, the doctor report and the current Issue state, and
// carries out the returned operations against the GitHub REST API.
//
// The logic lives in the npm package on purpose: the workflow only calls
// `npx -p @cosense-site-kit/cli@0 cosense-site notify`, so fixes here reach
// existing sites on their next run without anyone editing their YAML.

import type { HealthStatus, HealthSummary } from "./report";

export const HEALTH_LABEL = "site-health";
export const HEALTH_LABEL_COLOR = "d93f0b";
export const HEALTH_LABEL_DESCRIPTION =
  "サイトの自動ビルドで見つかった問題 (cosense-site-kit が自動で管理)";
export const ISSUE_TITLE = "サイトの自動ビルドで問題が見つかりました";

/** `needs.<job>.result` in GitHub Actions. */
export type JobResult = "success" | "failure" | "cancelled" | "skipped";

const JOB_RESULTS: readonly string[] = ["success", "failure", "cancelled", "skipped"];

export function parseJobResult(value: string): JobResult {
  if (!JOB_RESULTS.includes(value)) {
    throw new Error(
      `Invalid job result "${value}". Expected one of: ${JOB_RESULTS.join(", ")} (needs.<job>.result).`,
    );
  }
  return value as JobResult;
}

export type AlertKind =
  /** Build and deploy went through, but doctor found warnings. */
  | "warn"
  /** doctor stopped the publish (fail) or the pipeline crashed inside doctor. */
  | "doctor-failed"
  /** The build job failed with no doctor report: fetch or setup failed first. */
  | "build-failed"
  /** The build job failed after doctor passed: astro build or the upload. */
  | "site-build-failed"
  /** The build was fine but publishing it failed. */
  | "deploy-failed";

export type Decision =
  | { action: "none"; reason: string }
  | { action: "resolve" }
  | { action: "alert"; kind: AlertKind; fingerprint: string };

export interface DecideInput {
  build: JobResult;
  deploy: JobResult;
  /** health.json from `doctor --report`, when the build got that far. */
  health?: HealthSummary;
}

/**
 * The decision table. A cancelled or skipped job says nothing about the site
 * (someone stopped the run, or an earlier job failed and is reported itself),
 * so it never opens, comments on or closes anything.
 */
export function decideNotification({ build, deploy, health }: DecideInput): Decision {
  if (build === "cancelled" || build === "skipped") {
    return { action: "none", reason: `build job was ${build}` };
  }
  if (build === "failure") {
    if (!health) return alert("build-failed", health);
    if (health.status === "fail" || health.status === "crashed") {
      return alert("doctor-failed", health);
    }
    return alert("site-build-failed", health);
  }
  // build succeeded
  if (deploy === "failure") return alert("deploy-failed", health);
  if (deploy !== "success") return { action: "none", reason: `deploy job was ${deploy}` };
  if (!health || health.status === "ok") return { action: "resolve" };
  if (health.status === "warn") return alert("warn", health);
  // fail/crashed with a green build only happens when the gate was bypassed
  // (e.g. continue-on-error on doctor); still worth telling the owner.
  return alert("doctor-failed", health);
}

function alert(kind: AlertKind, health: HealthSummary | undefined): Decision {
  // The kind is part of the fingerprint: the same doctor findings turning from
  // "published with warnings" into "deploy failed" is news.
  return { action: "alert", kind, fingerprint: `${kind}-${health?.fingerprint ?? "none"}` };
}

// ---------------------------------------------------------------------------
// Markers: the last fingerprint we reported is kept in the Issue itself, as an
// HTML comment (invisible when rendered), so no state lives outside the repo.

const MARKER_PREFIX = "<!-- cosense-site-health:";
const MARKER_RE = /<!-- cosense-site-health:([a-z0-9-]+) -->/g;
/** Written on recovery, so a recurrence of the same problem is reported again. */
export const RECOVERED = "recovered";

export function marker(fingerprint: string): string {
  return `${MARKER_PREFIX}${fingerprint} -->`;
}

/** The last marker across texts given oldest first, or null when none has one. */
export function lastMarker(texts: readonly string[]): string | null {
  let last: string | null = null;
  for (const text of texts) {
    for (const m of text.matchAll(MARKER_RE)) last = m[1] as string;
  }
  return last;
}

// ---------------------------------------------------------------------------
// Planning against the current Issue state

export interface IssueState {
  number: number;
  /** From `lastMarker` over the bot's own body and comments. */
  lastFingerprint: string | null;
}

export interface CurrentIssues {
  /** The open `site-health` Issue, if any (the oldest, when several). */
  open: IssueState | null;
  /** The most recently closed one, consulted only when none is open. */
  lastClosed: IssueState | null;
}

export type IssueOp =
  | { type: "create"; title: string; body: string }
  | { type: "comment"; issue: number; body: string }
  | { type: "close"; issue: number };

export interface PlanInput {
  decision: Decision;
  issues: CurrentIssues;
  /** health.md from `doctor --report`, when present. */
  healthMarkdown?: string;
  runUrl?: string;
}

export function planIssueOps({ decision, issues, healthMarkdown, runUrl }: PlanInput): IssueOp[] {
  if (decision.action === "none") return [];

  if (decision.action === "resolve") {
    if (!issues.open) return [];
    return [
      { type: "comment", issue: issues.open.number, body: renderResolvedComment(runUrl) },
      { type: "close", issue: issues.open.number },
    ];
  }

  const body = renderAlertBody(decision, healthMarkdown, runUrl);
  if (issues.open) {
    // Unchanged since the last report: a twice-daily cron would otherwise add
    // the same comment every run until someone fixes it.
    if (issues.open.lastFingerprint === decision.fingerprint) return [];
    return [{ type: "comment", issue: issues.open.number, body }];
  }
  // Someone closed the Issue without the problem going away (they accept the
  // warning, say). Reopening it every 12 hours would teach them to ignore it;
  // a different problem, or a recurrence after recovery, is reported anew.
  if (issues.lastClosed?.lastFingerprint === decision.fingerprint) return [];
  return [{ type: "create", title: ISSUE_TITLE, body: `${body}\n${ISSUE_FOOTER}` }];
}

// ---------------------------------------------------------------------------
// Text

/** GitHub rejects bodies over 65536 characters; leave room for the footer. */
const MAX_BODY = 60000;

const HEADLINE: Record<Exclude<AlertKind, "warn" | "doctor-failed">, string> = {
  "build-failed": "## ❌ ビルドに失敗しました: サイトは前回の内容のままです",
  "site-build-failed": "## ❌ サイトの生成に失敗しました: サイトは前回の内容のままです",
  "deploy-failed": "## ❌ 公開に失敗しました: サイトは前回の内容のままです",
};

const EXPLANATION: Record<Exclude<AlertKind, "warn" | "doctor-failed">, string> = {
  "build-failed":
    "Cosense からの取り込み（`cosense-site fetch`）か、その前の準備で止まりました。実行ログの Summary に原因と直し方が出ていることがあります。Cosense のプロジェクト名（リポジトリ変数 `COSENSE_PROJECT`）が正しいか、プロジェクトが公開設定かを確認してください。通信の一時的な失敗なら、次回の自動ビルドで直ります。",
  "site-build-failed":
    "Cosense からの取り込みと診断（doctor）は通りましたが、その後のサイトの生成（`astro build`）で止まりました。テーマやフレームワークの問題の可能性が高いので、実行ログを確認し、直らなければ [cosense-site-kit に報告](https://github.com/shinyaoguri/cosense-site-kit/issues)してください。",
  "deploy-failed":
    "サイトの生成までは通りましたが、公開（GitHub Pages / Cloudflare へのデプロイ）で止まりました。GitHub Pages なら Settings → Pages の Source が「GitHub Actions」になっているか、Cloudflare ならリポジトリの Secrets（`CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`）を確認してください。一時的な障害なら、次回の自動ビルドで直ります。",
};

const ISSUE_FOOTER = [
  "---",
  "",
  "この Issue は、サイトの自動ビルド（GitHub Actions）が [cosense-site-kit](https://github.com/shinyaoguri/cosense-site-kit) の `cosense-site notify` で自動的に立てたものです。",
  "",
  "- 問題が変わったときだけ、ここにコメントが追加されます（同じ問題が続く間は黙ります）",
  "- 問題が解消すると、次回のビルドで自動的に閉じられます",
  "- 承知の上で閉じることもできます。同じ問題のままなら再び立ちません。別の問題が見つかったときは新しく立ちます",
  "",
].join("\n");

export function renderAlertBody(
  decision: Extract<Decision, { action: "alert" }>,
  healthMarkdown: string | undefined,
  runUrl: string | undefined,
): string {
  const parts: string[] = [];
  const report = healthMarkdown ? defangMentions(healthMarkdown).trim() : undefined;
  if (decision.kind === "warn" || decision.kind === "doctor-failed") {
    // health.md carries its own headline, details, fixes and the run link.
    parts.push(report ?? HEADLINE["build-failed"]);
    if (!report && runUrl) parts.push(`[ビルドの実行ログ](${runUrl})`);
  } else {
    parts.push(HEADLINE[decision.kind], EXPLANATION[decision.kind]);
    if (runUrl) parts.push(`[ビルドの実行ログ](${runUrl})`);
    // Warnings found before the failure are still worth fixing; a clean
    // report adds nothing.
    if (report && !/^## ✅/.test(report)) {
      parts.push("### 診断（doctor）の結果", demoteHeadings(report));
    }
  }
  return truncate(`${parts.join("\n\n")}\n\n${marker(decision.fingerprint)}\n`);
}

export function renderResolvedComment(runUrl: string | undefined): string {
  const link = runUrl ? `（[実行ログ](${runUrl})）` : "";
  return `## ✅ 復旧しました\n\n最新の自動ビルドで問題は見つからず、サイトは公開されました${link}。この Issue を閉じます。\n\n${marker(RECOVERED)}\n`;
}

// health.md is written by the build job, which also runs the site's whole
// dependency tree; report.ts already breaks mentions in Cosense-derived text,
// but this job holds issues:write, so don't trust the file to have done so.
function defangMentions(md: string): string {
  return md.replace(/@(?!\u200b)/g, "@\u200b");
}

function demoteHeadings(md: string): string {
  return md.replace(/^(#{2,5}) /gm, "#$1 ");
}

function truncate(body: string): string {
  if (body.length <= MAX_BODY) return body;
  // Keep the marker: it's what stops the next run from posting this again.
  const tail = body.slice(body.lastIndexOf(MARKER_PREFIX));
  return `${body.slice(0, MAX_BODY - tail.length - 40)}\n\n…（長いため省略）\n\n${tail}`;
}

// ---------------------------------------------------------------------------
// health.json, read back from an artifact the build job produced

const STATUSES: readonly HealthStatus[] = ["ok", "warn", "fail", "crashed"];

/**
 * Validate health.json strictly: its fingerprint ends up inside an HTML
 * comment in the Issue, and the file comes from a job we don't fully trust.
 * Returns undefined for anything unexpected (treated as "no report").
 */
export function parseHealthSummary(text: string): HealthSummary | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null) return undefined;
  const d = data as Record<string, unknown>;
  if (d.version !== 1) return undefined;
  if (typeof d.status !== "string" || !STATUSES.includes(d.status as HealthStatus)) {
    return undefined;
  }
  if (typeof d.fingerprint !== "string" || !/^[0-9a-f]{16}$/.test(d.fingerprint)) {
    return undefined;
  }
  const counts = d.counts as Record<string, unknown> | undefined;
  const count = (k: string) => (typeof counts?.[k] === "number" ? (counts[k] as number) : 0);
  return {
    version: 1,
    status: d.status as HealthStatus,
    fingerprint: d.fingerprint,
    counts: { pass: count("pass"), warn: count("warn"), fail: count("fail") },
    project: typeof d.project === "string" ? d.project : "",
  };
}
