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
// The dispatched run must also report back as a commit status, since its check
// run is not attached to the PR.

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

  // A check run from workflow_dispatch has no pull request attached, so it
  // does not satisfy the PR's required check — only a commit status of the
  // same name does. Verified on #235 after #239 (see #238).
  const reporters = Object.entries(ci.jobs).filter(([, job]) =>
    job.steps.some((s) => /\/statuses\//.test(s.run ?? "")),
  );

  const reporter = (): Job & { if?: string } => {
    const entry = reporters[0];
    if (!entry) throw new Error("no ci.yml job writes a commit status");
    return entry[1];
  };

  it("ci.yml mirrors a dispatched run's result as a commit status for each required check", () => {
    expect(reporters.map(([name]) => name)).toHaveLength(1);
    const job = reporter();
    const script = job.steps.map((s) => s.run ?? "").join("\n");
    for (const context of requiredContexts) {
      expect([job.needs].flat()).toContain(context);
      expect(script).toMatch(new RegExp(`-f context=${context}\\b`));
    }
    // The status must land on the commit that was checked (the PR head).
    expect(script).toContain("/statuses/$SHA");
    const sha = job.steps.map((s) => s.env?.SHA).find(Boolean);
    expect(sha).toMatch(/^\$\{\{\s*github\.sha\s*\}\}$/);
  });

  it("reports only on workflow_dispatch, and also when the check failed", () => {
    const condition = reporter().if ?? "";
    expect(condition).toContain("github.event_name == 'workflow_dispatch'");
    // Without a status function the job is skipped whenever `check` fails, so
    // a broken release PR would show "missing" instead of "failed".
    expect(condition).toMatch(/!cancelled\(\)|always\(\)/);
  });

  it("only the reporting job writes, and it runs no third-party code", () => {
    const job = reporter();
    expect(job.permissions).toEqual({ statuses: "write" });
    expect(job.steps.every((s) => s.uses === undefined)).toBe(true);
    const workflowPermissions = (ci as Workflow & { permissions?: Record<string, string> })
      .permissions;
    expect(workflowPermissions).toEqual({ contents: "read" });
    for (const [name, other] of Object.entries(ci.jobs)) {
      if (other === job) continue;
      for (const [scope, level] of Object.entries(other.permissions ?? {})) {
        expect(level, `${name}: ${scope} must be read-only`).toBe("read");
      }
    }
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
