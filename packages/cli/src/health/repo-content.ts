// "Site data lives in Cosense" (#236, ADR 0007): warn when a site repository
// holds content that belongs on Cosense — page bodies, content-collection
// data, data files, or a non-Cosense collection loader.
//
// This lives in the CLI, not in core's runDoctor: it scans the user's
// repository, which is not Cosense knowledge (ADR 0001), and core's doctor has
// no working directory. It only ever warns: vendored themes (ADR 0005) put
// legitimate files in the repository, so false positives are expected, and a
// fail would stop the template's Dependabot auto-merge.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { DoctorCheck } from "@cosense-site-kit/core";

export const REPO_CONTENT_CHECK = "Site data lives in Cosense";

export interface RepoContentInput {
  /** Repository files, relative to the site directory, `/`-separated. */
  files: string[];
  /** Text of src/content.config.*, when present. */
  contentConfig?: string;
}

const PAGE_BODY = /^src\/pages\/.+\.(md|mdx|markdown|mdoc|html?)$/i;
const CONTENT_DIR = /^src\/content\//;
const DATA_FILE = /^src\/.+\.(json|ya?ml|csv|toml)$/i;
// glob() / file() loaders read collections from files in the repository.
const LOCAL_LOADER = /["']astro\/loaders["']/;

export const CONTENT_CONFIG_FILES = [
  "src/content.config.ts",
  "src/content.config.mts",
  "src/content.config.js",
  "src/content.config.mjs",
];

/** Pure: classify repository files. Never returns "fail". */
export function checkRepoContent(input: RepoContentInput): DoctorCheck {
  const details: string[] = [];
  for (const file of [...input.files].sort()) {
    if (PAGE_BODY.test(file)) details.push(`${file} (page body)`);
    else if (CONTENT_DIR.test(file)) details.push(`${file} (content collection data)`);
    else if (DATA_FILE.test(file)) details.push(`${file} (data file)`);
  }
  if (input.contentConfig !== undefined && LOCAL_LOADER.test(input.contentConfig)) {
    details.push("src/content.config (collection loaded from repository files via astro/loaders)");
  }
  if (details.length === 0) {
    return { name: REPO_CONTENT_CHECK, status: "pass", message: "no site data in the repository" };
  }
  return {
    name: REPO_CONTENT_CHECK,
    status: "warn",
    message: `${details.length} item(s) in the repository look like site data that belongs on Cosense`,
    details,
  };
}

const execFileAsync = promisify(execFile);

/**
 * List the files git would commit under `cwd` (tracked, plus untracked ones
 * that aren't ignored), so generated output such as public/cosense-icons/ is
 * never reported. Returns null outside a git work tree or without git.
 */
async function listRepoFiles(cwd: string): Promise<string[] | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd, maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout.split("\0").filter((f) => f.length > 0);
  } catch {
    return null;
  }
}

async function readContentConfig(cwd: string): Promise<string | undefined> {
  for (const file of CONTENT_CONFIG_FILES) {
    try {
      return await readFile(join(cwd, file), "utf8");
    } catch {
      // try the next extension
    }
  }
  return undefined;
}

/** Run the check against the site directory `cwd`. Never throws. */
export async function inspectRepoContent(cwd: string): Promise<DoctorCheck> {
  const files = await listRepoFiles(cwd);
  if (files === null) {
    return {
      name: REPO_CONTENT_CHECK,
      status: "pass",
      message: "skipped: not a git repository",
    };
  }
  return checkRepoContent({ files, contentConfig: await readContentConfig(cwd) });
}
