// The one place a command hands its outcome to the health surfaces: report
// files for a later notify step (--report), plus annotations and the Job
// Summary when running in GitHub Actions. doctor and fetch both call this.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  annotationsFor,
  appendStepSummary,
  type Env,
  inGithubActions,
  runUrlFrom,
} from "./actions";
import {
  type HealthReportInput,
  type HealthSummary,
  renderHealthMarkdown,
  summarizeHealth,
} from "./report";

export const HEALTH_JSON = "health.json";
export const HEALTH_MD = "health.md";

export interface HealthOutputOptions {
  report: HealthReportInput;
  project: string;
  stage: "fetch" | "doctor";
  /** Directory to write health.json / health.md into (doctor --report). */
  reportDir?: string;
  env: Env;
  /** Where annotation lines go (stdout in the CLI). */
  print: (line: string) => void;
  /**
   * Whether a clean run still gets a Job Summary. doctor says "all good"
   * explicitly; fetch stays quiet unless something is wrong, so a run that
   * also has doctor doesn't show two "no problems" sections.
   */
  summaryWhenOk: boolean;
}

export async function emitHealth(opts: HealthOutputOptions): Promise<HealthSummary> {
  const summary = summarizeHealth(opts.report, opts.project);
  const markdown = renderHealthMarkdown(opts.report, {
    project: opts.project,
    runUrl: runUrlFrom(opts.env),
    stage: opts.stage,
  });

  if (opts.reportDir) {
    await mkdir(opts.reportDir, { recursive: true });
    await writeFile(join(opts.reportDir, HEALTH_JSON), `${JSON.stringify(summary, null, 2)}\n`);
    await writeFile(join(opts.reportDir, HEALTH_MD), markdown);
  }

  if (inGithubActions(opts.env)) {
    for (const line of annotationsFor(opts.report.checks, opts.report.fatalError)) {
      opts.print(line);
    }
    if (summary.status !== "ok" || opts.summaryWhenOk) {
      await appendStepSummary(opts.env, markdown);
    }
  }
  return summary;
}
