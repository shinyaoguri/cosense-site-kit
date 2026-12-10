// "Site data lives in Cosense" (#236, ADR 0007): warn when a site repository
// holds content that belongs on Cosense — page bodies, content-collection
// data, data files, or a collection that isn't loaded from Cosense.
//
// This lives in the CLI, not in core's runDoctor: it scans the user's
// repository, which is not Cosense knowledge (ADR 0001), and core's doctor has
// no working directory. It warns by default: vendored themes (ADR 0005) put
// legitimate files in the repository, so false positives are expected, and a
// fail would stop the template's Dependabot auto-merge. A template that wants
// the rule enforced opts in with `doctor --strict-repo-content` (#240), which
// is how cosense-theme-starter's own check.mjs rule was folded in here.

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

// src/ is Astro's source root; theme/ is where a vendored theme lives in sites
// made from cosense-theme-starter / cosense-theme-lab. Both should hold code only.
const PAGE_BODY = /^src\/pages\/.+\.(md|mdx|markdown|mdoc|html?)$/i;
const CONTENT_DIR = /^src\/content\//;
const MARKDOWN = /^(src|theme)\/.+\.(md|mdx|markdown|mdoc)$/i;
const DATA_FILE = /^(src|theme)\/.+\.(json|ya?ml|csv|toml)$/i;
// glob() / file() loaders read collections from files in the repository.
const LOCAL_LOADER = /["']astro\/loaders["']/;
// A collection with an inline loader doesn't import astro/loaders, so also
// compare the number of collections with the number of cosenseLoader() calls.
const DEFINE_COLLECTION = /\bdefineCollection\s*\(/g;
const COSENSE_LOADER = /\bcosenseLoader\s*\(/g;

export const CONTENT_CONFIG_FILES = [
  "src/content.config.ts",
  "src/content.config.mts",
  "src/content.config.js",
  "src/content.config.mjs",
];

export interface RepoContentOptions {
  /** Report findings as "fail" instead of "warn" (`doctor --strict-repo-content`). */
  strict?: boolean;
}

/** Pure: classify repository files. Returns "fail" only when `strict`. */
export function checkRepoContent(
  input: RepoContentInput,
  options: RepoContentOptions = {},
): DoctorCheck {
  const details: string[] = [];
  for (const file of [...input.files].sort()) {
    if (PAGE_BODY.test(file)) details.push(`${file} (page body)`);
    else if (CONTENT_DIR.test(file)) details.push(`${file} (content collection data)`);
    else if (MARKDOWN.test(file)) details.push(`${file} (page body)`);
    else if (DATA_FILE.test(file)) details.push(`${file} (data file)`);
  }
  if (input.contentConfig !== undefined) {
    details.push(...inspectContentConfig(input.contentConfig));
  }
  if (details.length === 0) {
    return { name: REPO_CONTENT_CHECK, status: "pass", message: "no site data in the repository" };
  }
  return {
    name: REPO_CONTENT_CHECK,
    status: options.strict ? "fail" : "warn",
    message: `${details.length} item(s) in the repository look like site data that belongs on Cosense`,
    details,
  };
}

function inspectContentConfig(source: string): string[] {
  const found: string[] = [];
  if (LOCAL_LOADER.test(source)) {
    found.push("src/content.config (collection loaded from repository files via astro/loaders)");
  }
  const collections = source.match(DEFINE_COLLECTION)?.length ?? 0;
  const cosense = source.match(COSENSE_LOADER)?.length ?? 0;
  if (collections > cosense) {
    found.push(
      `src/content.config (${collections - cosense} collection(s) not loaded by cosenseLoader)`,
    );
  }
  return found;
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
export async function inspectRepoContent(
  cwd: string,
  options: RepoContentOptions = {},
): Promise<DoctorCheck> {
  const files = await listRepoFiles(cwd);
  if (files === null) {
    return {
      name: REPO_CONTENT_CHECK,
      status: "pass",
      message: "skipped: not a git repository",
    };
  }
  return checkRepoContent({ files, contentConfig: await readContentConfig(cwd) }, options);
}
