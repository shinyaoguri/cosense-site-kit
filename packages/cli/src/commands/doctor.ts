import { resolve } from "node:path";
import type { DoctorCheck } from "@cosense-site-kit/core";
import { escapeForLog, loadCosenseSiteConfig, runDoctor } from "@cosense-site-kit/core";
import pc from "picocolors";
import type { Env } from "../health/actions";
import { emitHealth } from "../health/output";
import { inspectRepoContent } from "../health/repo-content";
import { crashReport, type HealthReportInput, UNKNOWN_PROJECT } from "../health/report";

export interface DoctorOptions {
  cwd: string;
  configFile?: string;
  cacheDir?: string;
  force?: boolean;
  /** Write health.json / health.md here for a later notify step (#222). */
  reportDir?: string;
  /** Fail (exit 1) instead of warn when site data is found in the repository (#240). */
  strictRepoContent?: boolean;
  /** Defaults to process.env; injectable for tests. */
  env?: Env;
}

const SYMBOL = {
  pass: pc.green("✓"),
  warn: pc.yellow("⚠"),
  fail: pc.red("✗"),
};

export async function runDoctorCmd(opts: DoctorOptions): Promise<number> {
  const env = opts.env ?? process.env;
  const reportDir = opts.reportDir ? resolve(opts.cwd, opts.reportDir) : undefined;
  const emit = (report: HealthReportInput, project: string) =>
    emitHealth({
      report,
      project,
      stage: "doctor",
      reportDir,
      env,
      print: (line) => console.log(line),
      summaryWhenOk: true,
    });

  let config: Awaited<ReturnType<typeof loadCosenseSiteConfig>>;
  try {
    config = await loadCosenseSiteConfig(opts.configFile, opts.cwd);
  } catch (err) {
    await emit(crashReport(err), UNKNOWN_PROJECT);
    throw err;
  }
  console.log(pc.bold(`Doctor report for "${escapeForLog(config.source.project)}"`));
  console.log();

  const report = await runDoctor({
    config,
    cacheDir: opts.cacheDir,
    force: opts.force,
  });
  // Repository-side check (#236). It warns by default, leaving report.ok as
  // core set it; with --strict-repo-content (#240) a finding fails the run.
  const repoContent = await inspectRepoContent(opts.cwd, { strict: opts.strictRepoContent });
  report.checks.push(repoContent);
  if (repoContent.status === "fail") report.ok = false;

  // Before the console output and regardless of outcome: a crashed pipeline is
  // exactly the case the report files and the Job Summary exist for.
  await emit(report, config.source.project);

  if (report.fatalError) {
    console.log(
      `${SYMBOL.fail} ${pc.bold("Pipeline crashed")} — ${escapeForLog(report.fatalError)}`,
    );
    console.log();
    return 1;
  }

  let pass = 0;
  let warn = 0;
  let fail = 0;
  for (const check of report.checks) {
    printCheck(check);
    if (check.status === "pass") pass++;
    else if (check.status === "warn") warn++;
    else fail++;
  }

  console.log();
  console.log(
    pc.bold("Summary:"),
    `${pc.green(`${pass} ok`)}, ${pc.yellow(`${warn} warn`)}, ${pc.red(`${fail} fail`)}`,
  );
  return report.ok ? 0 : 1;
}

function printCheck(c: DoctorCheck): void {
  console.log(`  ${SYMBOL[c.status]} ${c.name}  ${pc.dim(escapeForLog(c.message))}`);
  if (c.details && c.details.length > 0) {
    for (const d of c.details.slice(0, 10)) {
      console.log(`      ${pc.dim("·")} ${escapeForLog(d)}`);
    }
    if (c.details.length > 10) {
      console.log(`      ${pc.dim(`… and ${c.details.length - 10} more`)}`);
    }
  }
}
