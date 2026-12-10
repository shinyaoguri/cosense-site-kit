import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

// main's ruleset (.github/rulesets/main-protection.json) requires the checks
// below before anything merges (#238). Two ways to break that silently:
// renaming the ci.yml job (the required context then never reports, and every
// PR is stuck), and losing the dispatch that runs ci.yml on the "chore: version
// packages" PR — that PR is opened with GITHUB_TOKEN, which never triggers
// pull_request workflows, so without the dispatch no release could be merged.

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const readText = (relative: string): string => readFileSync(join(repoRoot, relative), "utf8");

type Step = { run?: string; uses?: string; env?: Record<string, string> };
type Job = { needs?: string | string[]; permissions?: Record<string, string>; steps: Step[] };
type Workflow = { on: Record<string, unknown>; jobs: Record<string, Job> };

const ruleset = JSON.parse(readText(".github/rulesets/main-protection.json")) as {
  enforcement: string;
  conditions: { ref_name: { include: string[] } };
  rules: { type: string; parameters?: { required_status_checks?: { context: string }[] } }[];
};
const ci = parseYaml(readText(".github/workflows/ci.yml")) as Workflow;
const release = parseYaml(readText(".github/workflows/release.yml")) as Workflow;

const requiredContexts = ruleset.rules
  .filter((r) => r.type === "required_status_checks")
  .flatMap((r) => r.parameters?.required_status_checks ?? [])
  .map((c) => c.context);

describe("main's ruleset", () => {
  it("is active on the default branch and requires at least one check", () => {
    expect(ruleset.enforcement).toBe("active");
    expect(ruleset.conditions.ref_name.include).toContain("~DEFAULT_BRANCH");
    expect(requiredContexts.length).toBeGreaterThan(0);
  });

  it("requires only checks that ci.yml actually runs", () => {
    for (const context of requiredContexts) {
      expect(Object.keys(ci.jobs), `required check "${context}" is not a ci.yml job`).toContain(
        context,
      );
    }
  });
});

describe("the Version Packages PR gets the required checks", () => {
  it("ci.yml can be started by workflow_dispatch", () => {
    expect(Object.keys(ci.on)).toContain("workflow_dispatch");
  });

  const dispatchers = Object.entries(release.jobs).filter(([, job]) =>
    job.steps.some((s) => /\bgh workflow run ci\.yml\b/.test(s.run ?? "")),
  );

  const dispatcher = (): Job => {
    const entry = dispatchers[0];
    if (!entry) throw new Error("no release.yml job runs `gh workflow run ci.yml`");
    return entry[1];
  };

  it("release.yml dispatches ci.yml after the release job", () => {
    expect(dispatchers.map(([name]) => name)).toHaveLength(1);
    const job = dispatcher();
    expect([job.needs].flat()).toContain("release");
  });

  it("dispatches on the PR number the changesets step reports", () => {
    const job = dispatcher();
    const env = job.steps.flatMap((s) => Object.values(s.env ?? {})).join(" ");
    expect(env).toContain("needs.release.outputs.pr-number");
    const releaseJob = release.jobs.release as Job & { outputs?: Record<string, string> };
    expect(releaseJob.outputs?.["pr-number"]).toMatch(/steps\.changesets\.outputs\.pr-number/);
  });

  it("the dispatching job can start a workflow and nothing more", () => {
    const job = dispatcher();
    const { actions, ...rest } = job.permissions ?? {};
    expect(actions).toBe("write");
    for (const [scope, level] of Object.entries(rest)) {
      expect(level, `${scope} must be read-only`).toBe("read");
    }
    // No checkout, install or third-party action next to a write token.
    expect(job.steps.every((s) => s.uses === undefined)).toBe(true);
  });
});
