// `cosense-site notify`: the thin I/O around health/notify.ts. Reads the report
// the build job left behind, looks at the repository's `site-health` Issues
// through the GitHub REST API and carries out the planned operations (#222).
//
// It runs in a job of its own that installs nothing but this CLI and holds only
// `issues: write`, so the site's dependency tree never sees that token.
//
// A notification must never turn a build red: API failures (Issues disabled,
// missing permission, GitHub down) become a workflow warning and exit 0.

import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { escapeForLog } from "@cosense-site-kit/core";
import { annotation, type Env, inGithubActions, runUrlFrom } from "../health/actions";
import {
  type CurrentIssues,
  decideNotification,
  HEALTH_LABEL,
  HEALTH_LABEL_COLOR,
  HEALTH_LABEL_DESCRIPTION,
  type IssueOp,
  type IssueState,
  type JobResult,
  lastMarker,
  parseHealthSummary,
  planIssueOps,
} from "../health/notify";
import { HEALTH_JSON, HEALTH_MD } from "../health/output";
import type { HealthSummary } from "../health/report";

export interface NotifyOptions {
  cwd: string;
  /** Directory holding health.json / health.md (doctor --report). */
  reportDir?: string;
  build: JobResult;
  deploy: JobResult;
  /** Defaults to process.env; injectable for tests. */
  env?: Env;
  /** Defaults to globalThis.fetch; injectable for tests. */
  fetch?: typeof fetch;
  /** Where progress and annotations go. Default: console.log. */
  print?: (line: string) => void;
}

const ENABLE_ISSUES =
  "Issues が無効なので通知を送れませんでした。リポジトリの Settings → General → Features で Issues を有効にすると、サイトの問題が Issue とメールで届きます。";
const NO_PERMISSION =
  "Issue を作成する権限がありません。ワークフローの notify ジョブに `permissions: issues: write` があるか確認してください。";

export async function runNotify(opts: NotifyOptions): Promise<number> {
  const env = opts.env ?? process.env;
  const print = opts.print ?? ((line: string) => console.log(line));
  const warn = (message: string) =>
    print(
      inGithubActions(env)
        ? annotation("warning", "サイトの異常の通知", message)
        : `⚠ ${escapeForLog(message)}`,
    );

  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error(
      "notify needs GITHUB_TOKEN and GITHUB_REPOSITORY (owner/name); it is meant to run in GitHub Actions.",
    );
  }

  const report = opts.reportDir ? await readReport(resolve(opts.cwd, opts.reportDir)) : {};
  const decision = decideNotification({
    build: opts.build,
    deploy: opts.deploy,
    health: report.health,
  });
  if (decision.action === "none") {
    print(`notify: nothing to do (${decision.reason})`);
    return 0;
  }

  const gh = github({
    token,
    repo,
    apiUrl: env.GITHUB_API_URL ?? "https://api.github.com",
    fetch: opts.fetch ?? globalThis.fetch,
  });
  try {
    const meta = (await gh.request("GET", "")) as { has_issues?: boolean };
    if (meta.has_issues === false) {
      warn(ENABLE_ISSUES);
      return 0;
    }
    const issues = await currentIssues(gh);
    const ops = planIssueOps({
      decision,
      issues,
      healthMarkdown: report.markdown,
      runUrl: runUrlFrom(env),
    });
    if (ops.length === 0) {
      print(`notify: ${decision.action === "alert" ? "already reported" : "no open issue"}`);
      return 0;
    }
    for (const op of ops) await apply(gh, op, print);
    return 0;
  } catch (err) {
    if (err instanceof GithubError && err.status === 410) warn(ENABLE_ISSUES);
    else if (err instanceof GithubError && (err.status === 403 || err.status === 404)) {
      warn(`${NO_PERMISSION} (${err.message})`);
    } else warn(`通知に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    return 0;
  }
}

async function readReport(dir: string): Promise<{ health?: HealthSummary; markdown?: string }> {
  const read = (name: string) => readFile(join(dir, name), "utf8").catch(() => undefined);
  const [json, markdown] = await Promise.all([read(HEALTH_JSON), read(HEALTH_MD)]);
  const health = json === undefined ? undefined : parseHealthSummary(json);
  // A markdown without a valid summary is not trusted on its own.
  return health ? { health, markdown } : {};
}

// ---------------------------------------------------------------------------
// GitHub REST

export class GithubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Github {
  request(method: string, path: string, body?: unknown): Promise<unknown>;
}

interface IssueJson {
  number: number;
  body?: string | null;
  user?: { login?: string } | null;
  pull_request?: unknown;
}

function github(o: { token: string; repo: string; apiUrl: string; fetch: typeof fetch }): Github {
  return {
    async request(method, path, body) {
      const res = await o.fetch(`${o.apiUrl}/repos/${o.repo}${path}`, {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${o.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let message = text;
        try {
          message = (JSON.parse(text) as { message?: string }).message ?? text;
        } catch {}
        throw new GithubError(res.status, `${method} ${path || "/"}: ${res.status} ${message}`);
      }
      return res.status === 204 ? undefined : res.json();
    },
  };
}

async function currentIssues(gh: Github): Promise<CurrentIssues> {
  const list = async (state: "open" | "closed", direction: "asc" | "desc") => {
    const items = (await gh.request(
      "GET",
      `/issues?labels=${HEALTH_LABEL}&state=${state}&sort=created&direction=${direction}&per_page=10`,
    )) as IssueJson[];
    // The issues endpoint also lists pull requests.
    return items.find((i) => !i.pull_request);
  };
  const open = await list("open", "asc");
  if (open) return { open: await issueState(gh, open), lastClosed: null };
  const closed = await list("closed", "desc");
  return { open: null, lastClosed: closed ? await issueState(gh, closed) : null };
}

const MAX_COMMENT_PAGES = 10;

// Only the account that opened the Issue (the workflow's bot) can move the
// fingerprint: on a public repository anyone may comment, and a pasted marker
// must not silence or re-trigger notifications.
async function issueState(gh: Github, issue: IssueJson): Promise<IssueState> {
  const author = issue.user?.login;
  const texts = [issue.body ?? ""];
  for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
    const comments = (await gh.request(
      "GET",
      `/issues/${issue.number}/comments?per_page=100&page=${page}`,
    )) as IssueJson[];
    for (const c of comments) if (c.user?.login === author) texts.push(c.body ?? "");
    if (comments.length < 100) break;
  }
  return { number: issue.number, lastFingerprint: lastMarker(texts) };
}

async function apply(gh: Github, op: IssueOp, print: (line: string) => void): Promise<void> {
  switch (op.type) {
    case "create": {
      await ensureLabel(gh);
      const created = (await gh.request("POST", "/issues", {
        title: op.title,
        body: op.body,
        labels: [HEALTH_LABEL],
      })) as { number: number };
      print(`notify: opened issue #${created.number}`);
      return;
    }
    case "comment":
      await gh.request("POST", `/issues/${op.issue}/comments`, { body: op.body });
      print(`notify: commented on issue #${op.issue}`);
      return;
    case "close":
      await gh.request("PATCH", `/issues/${op.issue}`, {
        state: "closed",
        state_reason: "completed",
      });
      print(`notify: closed issue #${op.issue}`);
      return;
  }
}

async function ensureLabel(gh: Github): Promise<void> {
  try {
    await gh.request("POST", "/labels", {
      name: HEALTH_LABEL,
      color: HEALTH_LABEL_COLOR,
      description: HEALTH_LABEL_DESCRIPTION,
    });
  } catch (err) {
    // 422: it already exists — the usual case after the first Issue.
    if (!(err instanceof GithubError && err.status === 422)) throw err;
  }
}
