import { resolve } from "node:path";
import {
  buildIntermediate,
  escapeForLog,
  loadCosenseSiteConfig,
  writeIntermediate,
} from "@cosense-site-kit/core";
import pc from "picocolors";
import type { Env } from "../health/actions";
import { emitHealth } from "../health/output";
import { crashReport, type HealthReportInput, UNKNOWN_PROJECT } from "../health/report";

export interface FetchOptions {
  cwd: string;
  configFile?: string;
  cacheDir?: string;
  /** When set, also write the full IntermediateData JSON to this path. */
  exportPath?: string;
  force?: boolean;
  concurrency?: number;
  /** Make this run the new baseline even if pages or `.site` disappeared (#261). */
  acceptMissing?: boolean;
  /** Defaults to process.env; injectable for tests. */
  env?: Env;
}

export async function runFetch(opts: FetchOptions): Promise<void> {
  const env = opts.env ?? process.env;
  // The starter template's cron workflow runs fetch but not doctor, so fetch is
  // the only command that can tell those sites' owners anything (#222): their
  // warnings go to the Actions run page, and a crash explains itself there too.
  let project = UNKNOWN_PROJECT;
  const emit = (report: HealthReportInput) =>
    emitHealth({
      report,
      project,
      stage: "fetch",
      env,
      print: (line) => console.log(line),
      summaryWhenOk: false,
    });

  // A config that won't load (e.g. the template's COSENSE_PROJECT variable was
  // never set) is the most common first-run failure, so it is reported too.
  let config: Awaited<ReturnType<typeof loadCosenseSiteConfig>>;
  try {
    config = await loadCosenseSiteConfig(opts.configFile, opts.cwd);
  } catch (err) {
    await emit(crashReport(err));
    throw err;
  }
  project = config.source.project;
  const cacheDir = resolve(opts.cwd, opts.cacheDir ?? ".cosense-cache");

  console.log(pc.dim(`source : cosense:${config.source.project}`));
  console.log(pc.dim(`cache  : ${cacheDir}`));

  let data: Awaited<ReturnType<typeof buildIntermediate>>;
  try {
    data = await buildIntermediate({
      config,
      cacheDir,
      force: opts.force,
      concurrency: opts.concurrency,
      lossGuard: opts.acceptMissing ? "accept" : "record",
      onProgress: (e) => {
        switch (e.kind) {
          case "list":
            console.log(pc.cyan(`→ list   ${e.total} page(s)`));
            break;
          case "fetch":
            if (e.current % 10 === 0 || e.current === e.total) {
              console.log(pc.dim(`  fetch  ${e.current}/${e.total} ${escapeForLog(e.title)}`));
            }
            break;
          case "publish":
            console.log(pc.cyan(`→ publish kept=${e.kept} excluded=${e.excluded}`));
            break;
          case "site-config":
            if (!e.found) {
              console.log(
                pc.yellow(
                  `⚠ site-config page "${escapeForLog(String(config.siteConfig.page))}" not found — using defaults`,
                ),
              );
            }
            break;
          case "warn":
            console.log(pc.yellow(`⚠ ${escapeForLog(e.message)}`));
            break;
          case "normalize":
            // quiet: implied by fetch completion
            break;
        }
      },
    });
  } catch (err) {
    await emit({
      ok: false,
      checks: [],
      fatalError: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  console.log(pc.green(`✓ ${data.pages.length} page(s) ready`));
  for (const w of data.warnings) console.log(pc.yellow(`⚠ ${escapeForLog(w)}`));
  await emit(pipelineWarningsReport(data.warnings));

  if (opts.exportPath) {
    const out = resolve(opts.cwd, opts.exportPath);
    await writeIntermediate(data, out);
    console.log(pc.green(`✓ wrote intermediate JSON → ${out}`));
  }
}

// fetch has no doctor report of its own; its warnings are exactly doctor's
// "Pipeline warnings" check, so present them as that check.
export function pipelineWarningsReport(
  warnings: string[],
): Parameters<typeof emitHealth>[0]["report"] {
  return {
    ok: true,
    checks:
      warnings.length === 0
        ? []
        : [
            {
              name: "Pipeline warnings",
              status: "warn",
              message: `${warnings.length} warning(s) during build`,
              details: warnings,
            },
          ],
  };
}
