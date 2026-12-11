import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runNotify } from "../src/commands/notify";
import {
  type CurrentIssues,
  type Decision,
  decideNotification,
  HEALTH_LABEL,
  ISSUE_TITLE,
  type JobResult,
  lastMarker,
  marker,
  parseHealthSummary,
  parseJobResult,
  planIssueOps,
  RECOVERED,
  renderAlertBody,
} from "../src/health/notify";
import type { HealthStatus, HealthSummary } from "../src/health/report";

function health(status: HealthStatus, fingerprint = "0123456789abcdef"): HealthSummary {
  return {
    version: 1,
    status,
    fingerprint,
    counts: { pass: 1, warn: 0, fail: 0 },
    project: "p",
  };
}

const NO_ISSUES: CurrentIssues = { open: null, lastClosed: null };

describe("decideNotification", () => {
  const cases: [JobResult, JobResult, HealthStatus | undefined, string][] = [
    // [build, deploy, health, expected]
    ["success", "success", "ok", "resolve"],
    ["success", "success", undefined, "resolve"],
    ["success", "success", "warn", "alert:warn"],
    ["success", "success", "fail", "alert:doctor-failed"],
    ["failure", "skipped", "fail", "alert:doctor-failed"],
    ["failure", "skipped", "crashed", "alert:doctor-failed"],
    ["failure", "skipped", undefined, "alert:build-failed"],
    ["failure", "skipped", "ok", "alert:site-build-failed"],
    ["failure", "skipped", "warn", "alert:site-build-failed"],
    ["success", "failure", "ok", "alert:deploy-failed"],
    ["success", "failure", undefined, "alert:deploy-failed"],
    ["cancelled", "skipped", undefined, "none"],
    ["cancelled", "skipped", "warn", "none"],
    ["skipped", "skipped", undefined, "none"],
    ["success", "cancelled", "warn", "none"],
    ["success", "skipped", "ok", "none"],
  ];
  for (const [build, deploy, status, expected] of cases) {
    it(`build=${build} deploy=${deploy} health=${status ?? "none"} → ${expected}`, () => {
      const d = decideNotification({ build, deploy, health: status ? health(status) : undefined });
      const got = d.action === "alert" ? `alert:${d.kind}` : d.action;
      expect(got).toBe(expected);
    });
  }

  it("fingerprints alerts by kind and findings", () => {
    const fp = (d: Decision) => (d.action === "alert" ? d.fingerprint : null);
    const at = (deploy: JobResult, f: string) =>
      decideNotification({ build: "success", deploy, health: health("warn", f) });
    const warnA = at("success", "aaaaaaaaaaaaaaaa");
    expect(fp(warnA)).toBe("warn-aaaaaaaaaaaaaaaa");
    expect(fp(warnA)).not.toBe(fp(at("success", "bbbbbbbbbbbbbbbb")));
    expect(fp(warnA)).not.toBe(fp(at("failure", "aaaaaaaaaaaaaaaa")));
    expect(fp(decideNotification({ build: "failure", deploy: "skipped" }))).toBe(
      "build-failed-none",
    );
  });
});

describe("parseJobResult", () => {
  it("accepts the four needs.<job>.result values and rejects anything else", () => {
    expect(parseJobResult("success")).toBe("success");
    expect(parseJobResult("skipped")).toBe("skipped");
    expect(() => parseJobResult("")).toThrow(/Invalid job result/);
    expect(() => parseJobResult("Success")).toThrow(/Invalid job result/);
  });
});

describe("planIssueOps", () => {
  const warn: Decision = { action: "alert", kind: "warn", fingerprint: "warn-0123456789abcdef" };
  const md = "## ⚠️ 警告があります\n\nCosense プロジェクト: p\n";

  it("opens an Issue when none exists", () => {
    const ops = planIssueOps({ decision: warn, issues: NO_ISSUES, healthMarkdown: md });
    expect(ops).toHaveLength(1);
    const op = ops[0];
    if (op?.type !== "create") throw new Error("expected create");
    expect(op.title).toBe(ISSUE_TITLE);
    expect(op.body).toContain("警告があります");
    expect(op.body).toContain("自動的に閉じられます");
    expect(lastMarker([op.body])).toBe(warn.fingerprint);
  });

  it("comments when the open Issue last reported a different problem", () => {
    const ops = planIssueOps({
      decision: warn,
      issues: { open: { number: 7, lastFingerprint: "warn-ffffffffffffffff" }, lastClosed: null },
      healthMarkdown: md,
    });
    expect(ops.map((o) => o.type)).toEqual(["comment"]);
    expect(ops[0]).toMatchObject({ issue: 7 });
  });

  it("stays quiet when the open Issue already reports this fingerprint", () => {
    const ops = planIssueOps({
      decision: warn,
      issues: { open: { number: 7, lastFingerprint: warn.fingerprint }, lastClosed: null },
      healthMarkdown: md,
    });
    expect(ops).toEqual([]);
  });

  it("does not reopen a problem someone closed by hand", () => {
    const ops = planIssueOps({
      decision: warn,
      issues: { open: null, lastClosed: { number: 3, lastFingerprint: warn.fingerprint } },
    });
    expect(ops).toEqual([]);
  });

  it("reports a recurrence after an automatic recovery", () => {
    const ops = planIssueOps({
      decision: warn,
      issues: { open: null, lastClosed: { number: 3, lastFingerprint: RECOVERED } },
    });
    expect(ops.map((o) => o.type)).toEqual(["create"]);
  });

  it("comments and closes the open Issue on recovery", () => {
    const ops = planIssueOps({
      decision: { action: "resolve" },
      issues: { open: { number: 9, lastFingerprint: "x" }, lastClosed: null },
      runUrl: "https://github.com/o/r/actions/runs/1",
    });
    expect(ops.map((o) => o.type)).toEqual(["comment", "close"]);
    const comment = ops[0];
    if (comment?.type !== "comment") throw new Error("expected a comment");
    expect(comment.body).toContain("復旧しました");
    expect(lastMarker([comment.body])).toBe(RECOVERED);
  });

  it("does nothing on recovery when no Issue is open", () => {
    expect(
      planIssueOps({
        decision: { action: "resolve" },
        issues: { open: null, lastClosed: { number: 1, lastFingerprint: "warn-x" } },
      }),
    ).toEqual([]);
  });

  it("does nothing for a 'none' decision, even with an open Issue", () => {
    expect(
      planIssueOps({
        decision: { action: "none", reason: "build job was cancelled" },
        issues: { open: { number: 1, lastFingerprint: "warn-x" }, lastClosed: null },
      }),
    ).toEqual([]);
  });
});

describe("lastMarker", () => {
  it("returns the last marker across texts, or null", () => {
    expect(lastMarker(["no marker"])).toBeNull();
    expect(lastMarker([`a ${marker("warn-1")}`, "b", `${marker("warn-2")} c`])).toBe("warn-2");
  });

  it("only accepts a plain fingerprint inside the comment", () => {
    expect(lastMarker(["<!-- cosense-site-health:A B -->"])).toBeNull();
    expect(lastMarker(["<!-- cosense-site-health:x<b> -->"])).toBeNull();
  });
});

describe("renderAlertBody", () => {
  it("explains a fetch-stage failure with the run link when there is no report", () => {
    const body = renderAlertBody(
      { action: "alert", kind: "build-failed", fingerprint: "build-failed-none" },
      undefined,
      "https://github.com/o/r/actions/runs/5",
    );
    expect(body).toContain("ビルドに失敗しました");
    expect(body).toContain("COSENSE_PROJECT");
    expect(body).toContain("(https://github.com/o/r/actions/runs/5)");
  });

  it("appends doctor's findings under demoted headings when the site build failed", () => {
    const body = renderAlertBody(
      { action: "alert", kind: "site-build-failed", fingerprint: "site-build-failed-x" },
      "## ⚠️ 警告があります\n\n### ⚠️ リンク切れ\n",
      undefined,
    );
    expect(body).toMatch(/^## ❌ サイトの生成に失敗しました/);
    expect(body).toContain("\n### ⚠️ 警告があります");
    expect(body).toContain("\n#### ⚠️ リンク切れ");
  });

  it("leaves out a clean doctor report", () => {
    const body = renderAlertBody(
      { action: "alert", kind: "deploy-failed", fingerprint: "deploy-failed-x" },
      "## ✅ 問題は見つかりませんでした\n",
      undefined,
    );
    expect(body).toContain("公開に失敗しました");
    expect(body).not.toContain("問題は見つかりませんでした");
  });

  it("breaks @mentions even if health.md was tampered with", () => {
    const body = renderAlertBody(
      { action: "alert", kind: "warn", fingerprint: "warn-x" },
      "## ⚠️ hi @octocat and @\u200balready",
      undefined,
    );
    expect(body).not.toMatch(/@[a-z]/);
    expect(body).toContain("@\u200balready");
    expect(body).not.toContain("@\u200b\u200b");
  });

  it("keeps the marker when an oversized report is truncated", () => {
    const body = renderAlertBody(
      { action: "alert", kind: "warn", fingerprint: "warn-x" },
      `## ⚠️\n\n${"x".repeat(70000)}`,
      undefined,
    );
    expect(body.length).toBeLessThanOrEqual(60000);
    expect(body).toContain("長いため省略");
    expect(lastMarker([body])).toBe("warn-x");
  });
});

describe("parseHealthSummary", () => {
  it("round-trips a health.json written by doctor --report", () => {
    expect(parseHealthSummary(JSON.stringify(health("warn")))).toEqual(health("warn"));
  });

  it("rejects malformed or hostile files", () => {
    expect(parseHealthSummary("not json")).toBeUndefined();
    expect(parseHealthSummary("null")).toBeUndefined();
    expect(parseHealthSummary(JSON.stringify({ ...health("ok"), version: 2 }))).toBeUndefined();
    expect(
      parseHealthSummary(JSON.stringify({ ...health("ok"), status: "great" })),
    ).toBeUndefined();
    expect(
      parseHealthSummary(JSON.stringify({ ...health("ok"), fingerprint: "x --> <b>" })),
    ).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The command, against a fake GitHub REST API

interface Call {
  method: string;
  path: string;
  body?: Record<string, unknown>;
}

interface FakeIssue {
  number: number;
  state: "open" | "closed";
  body: string;
  user: { login: string };
  comments: { body: string; user: { login: string } }[];
}

const BOT = "github-actions[bot]";

function fakeGithub(opts: { hasIssues?: boolean; issues?: FakeIssue[]; fail?: number } = {}) {
  const calls: Call[] = [];
  const issues = opts.issues ?? [];
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/repos\/o\/r/, "");
    const method = init?.method ?? "GET";
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : undefined;
    calls.push({ method, path, body });
    if (opts.fail) return json({ message: "nope" }, opts.fail);

    if (method === "GET" && path === "") return json({ has_issues: opts.hasIssues ?? true });
    if (method === "GET" && path === "/issues") {
      const list = issues.filter((i) => i.state === url.searchParams.get("state"));
      if (url.searchParams.get("direction") === "desc") list.reverse();
      return json(list.map(({ comments: _, ...i }) => i));
    }
    const comments = /^\/issues\/(\d+)\/comments$/.exec(path);
    if (method === "GET" && comments) {
      const issue = issues.find((i) => i.number === Number(comments[1]));
      return json(url.searchParams.get("page") === "1" ? (issue?.comments ?? []) : []);
    }
    if (method === "POST" && path === "/labels") return json({ message: "exists" }, 422);
    if (method === "POST" && path === "/issues") return json({ number: 42 }, 201);
    if (method === "POST" && comments) return json({}, 201);
    if (method === "PATCH" && /^\/issues\/\d+$/.test(path)) return json({});
    return json({ message: "unexpected" }, 500);
  }) as typeof fetch;
  const writes = () => calls.filter((c) => c.method !== "GET");
  return { fetch: fetchImpl, calls, writes };
}

describe("runNotify", () => {
  let dir: string;
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_TOKEN: "t",
    GITHUB_REPOSITORY: "o/r",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "1",
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "cosense-notify-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeReport(summary: HealthSummary, md = "## ⚠️ 警告があります\n") {
    await writeFile(join(dir, "health.json"), JSON.stringify(summary));
    await writeFile(join(dir, "health.md"), md);
  }

  async function run(gh: ReturnType<typeof fakeGithub>, build: JobResult, deploy: JobResult) {
    const lines: string[] = [];
    const code = await runNotify({
      cwd: dir,
      reportDir: ".",
      build,
      deploy,
      env,
      fetch: gh.fetch,
      print: (l) => lines.push(l),
    });
    return { code, lines };
  }

  const summary = (gh: ReturnType<typeof fakeGithub>) =>
    gh.writes().map((c) => `${c.method} ${c.path}`);

  it("opens a labelled Issue on a warning", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub();
    const { code } = await run(gh, "success", "success");
    expect(code).toBe(0);
    expect(summary(gh)).toEqual(["POST /labels", "POST /issues"]);
    const created = gh.writes()[1]?.body;
    expect(created?.labels).toEqual([HEALTH_LABEL]);
    expect(created?.body).toContain(marker("warn-0123456789abcdef"));
    expect(created?.body).toContain("警告があります");
  });

  it("does not comment again for the same fingerprint", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub({
      issues: [
        {
          number: 5,
          state: "open",
          body: `x ${marker("warn-0123456789abcdef")}`,
          user: { login: BOT },
          comments: [],
        },
      ],
    });
    await run(gh, "success", "success");
    expect(gh.writes()).toEqual([]);
  });

  it("reads the latest fingerprint from the bot's own comments", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub({
      issues: [
        {
          number: 5,
          state: "open",
          body: marker("warn-ffffffffffffffff"),
          user: { login: BOT },
          comments: [{ body: marker("warn-0123456789abcdef"), user: { login: BOT } }],
        },
      ],
    });
    await run(gh, "success", "success");
    expect(gh.writes()).toEqual([]);
  });

  it("ignores markers pasted by someone other than the Issue's author", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub({
      issues: [
        {
          number: 5,
          state: "open",
          body: marker("warn-ffffffffffffffff"),
          user: { login: BOT },
          comments: [{ body: marker("warn-0123456789abcdef"), user: { login: "someone" } }],
        },
      ],
    });
    await run(gh, "success", "success");
    expect(summary(gh)).toEqual(["POST /issues/5/comments"]);
  });

  it("comments and closes on recovery", async () => {
    await writeReport(health("ok"), "## ✅ 問題は見つかりませんでした\n");
    const gh = fakeGithub({
      issues: [
        { number: 5, state: "open", body: marker("warn-x"), user: { login: BOT }, comments: [] },
      ],
    });
    await run(gh, "success", "success");
    expect(summary(gh)).toEqual(["POST /issues/5/comments", "PATCH /issues/5"]);
    expect(gh.writes()[1]?.body).toMatchObject({ state: "closed", state_reason: "completed" });
  });

  it("stays quiet when the same problem was closed by hand", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub({
      issues: [
        {
          number: 5,
          state: "closed",
          body: marker("warn-0123456789abcdef"),
          user: { login: BOT },
          comments: [],
        },
      ],
    });
    await run(gh, "success", "success");
    expect(gh.writes()).toEqual([]);
  });

  it("reports a failed fetch (no report) as a build failure", async () => {
    const gh = fakeGithub();
    await run(gh, "failure", "skipped");
    const created = gh.writes().find((c) => c.path === "/issues")?.body;
    expect(created?.body).toContain("ビルドに失敗しました");
    expect(created?.body).toContain(marker("build-failed-none"));
  });

  it("treats a tampered health.json as no report", async () => {
    await writeFile(join(dir, "health.json"), '{"version":1,"status":"warn","fingerprint":"-->"}');
    await writeFile(join(dir, "health.md"), "## injected");
    const gh = fakeGithub();
    await run(gh, "success", "success");
    // No valid report + a green run is a recovery, and nothing is open.
    expect(gh.writes()).toEqual([]);
  });

  it("does not touch GitHub for a cancelled build", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub();
    const { lines } = await run(gh, "cancelled", "skipped");
    expect(gh.calls).toEqual([]);
    expect(lines.join("\n")).toMatch(/nothing to do/);
  });

  it("warns and exits 0 when Issues are disabled", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub({ hasIssues: false });
    const { code, lines } = await run(gh, "success", "success");
    expect(code).toBe(0);
    expect(gh.writes()).toEqual([]);
    expect(lines).toEqual([expect.stringMatching(/^::warning title=.*::Issues が無効/)]);
  });

  it("warns and exits 0 when the token lacks issues:write", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub({ fail: 403 });
    const { code, lines } = await run(gh, "success", "success");
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/issues: write/);
  });

  it("warns and exits 0 on a server error", async () => {
    await writeReport(health("warn"));
    const gh = fakeGithub({ fail: 502 });
    const { code, lines } = await run(gh, "success", "success");
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/^::warning .*通知に失敗しました/);
  });

  it("refuses to run without GITHUB_TOKEN / GITHUB_REPOSITORY", async () => {
    await expect(
      runNotify({ cwd: dir, build: "success", deploy: "success", env: {}, print: () => {} }),
    ).rejects.toThrow(/GITHUB_TOKEN/);
  });
});
