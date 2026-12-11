import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DoctorCheck } from "@cosense-site-kit/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pipelineWarningsReport } from "../src/commands/fetch";
import { annotation, annotationsFor, runUrlFrom } from "../src/health/actions";
import { emitHealth } from "../src/health/output";

const warn: DoctorCheck = {
  name: "Internal page links resolve",
  status: "warn",
  message: "1 link target(s) point to unpublished pages",
  details: ['"x"'],
};

describe("annotation", () => {
  it("keeps a hostile message on one workflow-command line", () => {
    const line = annotation("warning", "t", "a\nb\r::error::pwned %");
    expect(line.split("\n")).toHaveLength(1);
    expect(line).not.toMatch(/\n::error::/);
    expect(line).toContain("%25");
  });

  it("keeps terminal control sequences from page titles inert", () => {
    expect(annotation("warning", "t", 'page "\u001b[2Jx"')).not.toContain("\u001b");
  });

  it("escapes the property separators in the title", () => {
    expect(annotation("error", "a:b,c", "m")).toBe("::error title=a%3Ab%2Cc::m");
  });
});

describe("annotationsFor", () => {
  it("emits one line per non-passing check, at a level matching its status", () => {
    const fail: DoctorCheck = { name: "No draft leak", status: "fail", message: "1" };
    const pass: DoctorCheck = { name: "A", status: "pass", message: "ok" };
    const lines = annotationsFor([pass, warn, fail]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^::warning title=リンク先のページが公開されていない/);
    expect(lines[1]).toMatch(/^::error /);
  });

  it("reports a crash as an error", () => {
    expect(annotationsFor([], "boom")).toEqual([expect.stringMatching(/^::error .*boom$/)]);
  });
});

describe("runUrlFrom", () => {
  it("builds the run URL only when all parts are present", () => {
    expect(
      runUrlFrom({
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_REPOSITORY: "o/r",
        GITHUB_RUN_ID: "9",
      }),
    ).toBe("https://github.com/o/r/actions/runs/9");
    expect(runUrlFrom({ GITHUB_REPOSITORY: "o/r" })).toBeUndefined();
  });
});

describe("emitHealth", () => {
  let dir: string;
  let summaryFile: string;
  let printed: string[];
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "health-"));
    summaryFile = join(dir, "summary.md");
    await writeFile(summaryFile, "");
    printed = [];
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const actionsEnv = () => ({ GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summaryFile });
  const base = { project: "p", print: (l: string) => printed.push(l) };

  it("writes health.json and health.md for a notify step, even when crashed", async () => {
    const reportDir = join(dir, "out");
    await emitHealth({
      ...base,
      report: { ok: false, checks: [], fatalError: "boom" },
      stage: "doctor",
      reportDir,
      env: {},
      summaryWhenOk: true,
    });
    const json = JSON.parse(await readFile(join(reportDir, "health.json"), "utf8"));
    expect(json).toMatchObject({ version: 1, status: "crashed", project: "p" });
    expect(await readFile(join(reportDir, "health.md"), "utf8")).toContain("取り込みに失敗");
  });

  it("stays silent outside GitHub Actions", async () => {
    await emitHealth({
      ...base,
      report: { ok: true, checks: [warn] },
      stage: "doctor",
      env: { GITHUB_STEP_SUMMARY: summaryFile },
      summaryWhenOk: true,
    });
    expect(printed).toEqual([]);
    expect(await readFile(summaryFile, "utf8")).toBe("");
  });

  it("annotates and summarizes problems in GitHub Actions", async () => {
    await emitHealth({
      ...base,
      report: { ok: true, checks: [warn] },
      stage: "fetch",
      env: actionsEnv(),
      summaryWhenOk: false,
    });
    expect(printed).toHaveLength(1);
    expect(await readFile(summaryFile, "utf8")).toContain("リンク先のページが公開されていない");
  });

  it("skips the summary of a clean run unless asked (fetch vs doctor)", async () => {
    const clean = { ...base, report: { ok: true, checks: [] }, env: actionsEnv() };
    await emitHealth({ ...clean, stage: "fetch", summaryWhenOk: false });
    expect(await readFile(summaryFile, "utf8")).toBe("");
    await emitHealth({ ...clean, stage: "doctor", summaryWhenOk: true });
    expect(await readFile(summaryFile, "utf8")).toContain("問題は見つかりませんでした");
  });

  it("does not fail the command when the summary file cannot be written", async () => {
    await expect(
      emitHealth({
        ...base,
        report: { ok: true, checks: [warn] },
        stage: "doctor",
        env: { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: join(dir, "no/such/dir/x.md") },
        summaryWhenOk: true,
      }),
    ).resolves.toMatchObject({ status: "warn" });
  });
});

describe("pipelineWarningsReport (fetch)", () => {
  it("presents fetch warnings as doctor's Pipeline warnings check", () => {
    const r = pipelineWarningsReport(["a", "b"]);
    expect(r.checks).toEqual([
      expect.objectContaining({ name: "Pipeline warnings", status: "warn", details: ["a", "b"] }),
    ]);
  });

  it("has no checks when there were no warnings", () => {
    expect(pipelineWarningsReport([]).checks).toEqual([]);
  });

  it("says nothing was published yet in its warning headline", async () => {
    const { renderHealthMarkdown } = await import("../src/health/report");
    const md = renderHealthMarkdown(pipelineWarningsReport(["a"]), {
      project: "p",
      stage: "fetch",
    });
    expect(md).not.toContain("公開されました");
    expect(md).toContain("取り込み時の警告");
  });
});
