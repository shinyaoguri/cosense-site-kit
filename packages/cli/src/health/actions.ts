// GitHub Actions surfaces for a health report: workflow-command annotations
// (shown on the run page and its summary) and the Job Summary. These need no
// workflow permissions, so they reach every site already on the npm release —
// including sites made from the template before Issue notifications existed
// (#222). Pure string builders + one append helper; callers pass env in.

import { appendFile } from "node:fs/promises";
import type { DoctorCheck } from "@cosense-site-kit/core";
import { escapeForLog } from "@cosense-site-kit/core";
import { checkTitle } from "./report";

export type Env = Record<string, string | undefined>;

export function inGithubActions(env: Env): boolean {
  return env.GITHUB_ACTIONS === "true";
}

/** URL of the current Actions run, when the standard variables are present. */
export function runUrlFrom(env: Env): string | undefined {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = env;
  if (!server || !repo || !id) return undefined;
  return `${server}/${repo}/actions/runs/${id}`;
}

// Workflow-command escaping (as in @actions/core): the message may not contain
// a raw newline or it would end the command; `%` must be escaped first since it
// is the escape character. Properties additionally escape `:` and `,`.
// escapeForLog runs first so control characters are already inert.
function escapeData(s: string): string {
  return escapeForLog(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
function escapeProperty(s: string): string {
  return escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
}

export function annotation(level: "warning" | "error", title: string, message: string): string {
  return `::${level} title=${escapeProperty(title)}::${escapeData(message)}`;
}

/**
 * One annotation per non-passing check (not per detail: GitHub keeps only the
 * first 10 of each level per step, and the summary carries the details).
 */
export function annotationsFor(checks: DoctorCheck[], fatalError?: string): string[] {
  const out: string[] = [];
  if (fatalError) out.push(annotation("error", "取り込みに失敗しました", fatalError));
  for (const c of checks) {
    if (c.status === "pass") continue;
    out.push(
      annotation(
        c.status === "fail" ? "error" : "warning",
        checkTitle(c.name),
        `${c.message} (詳細と直し方は実行結果の Summary を参照)`,
      ),
    );
  }
  return out;
}

/** Append Markdown to the Job Summary, if this run has one. Never throws. */
export async function appendStepSummary(env: Env, markdown: string): Promise<void> {
  const file = env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  try {
    await appendFile(file, `${markdown}\n`, "utf8");
  } catch {
    // A summary is a nicety; failing to write one must not fail the build.
  }
}
