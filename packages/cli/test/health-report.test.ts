import type { DoctorCheck } from "@cosense-site-kit/core";
import { describe, expect, it } from "vitest";
import { checkRepoContent } from "../src/health/repo-content";
import {
  type HealthReportInput,
  healthFingerprint,
  renderHealthMarkdown,
  summarizeHealth,
} from "../src/health/report";

const pass = (name: string): DoctorCheck => ({ name, status: "pass", message: "ok" });

function report(checks: DoctorCheck[], fatalError?: string): HealthReportInput {
  return { ok: !checks.some((c) => c.status === "fail") && !fatalError, checks, fatalError };
}

const brokenLinks = (details: string[], count = details.length): DoctorCheck => ({
  name: "Internal page links resolve",
  status: "warn",
  message: `${count} link target(s) point to unpublished pages`,
  details,
});

describe("summarizeHealth", () => {
  it("classifies ok / warn / fail / crashed", () => {
    expect(summarizeHealth(report([pass("A")]), "p").status).toBe("ok");
    expect(summarizeHealth(report([pass("A"), brokenLinks(['"x"'])]), "p").status).toBe("warn");
    const fail: DoctorCheck = { name: "No draft leak", status: "fail", message: "1", details: [] };
    expect(summarizeHealth(report([brokenLinks(['"x"']), fail]), "p").status).toBe("fail");
    expect(summarizeHealth(report([], "network down"), "p").status).toBe("crashed");
  });

  it("counts checks per status", () => {
    const s = summarizeHealth(report([pass("A"), pass("B"), brokenLinks(['"x"'])]), "p");
    expect(s.counts).toEqual({ pass: 2, warn: 1, fail: 0 });
    expect(s.project).toBe("p");
    expect(s.fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("healthFingerprint", () => {
  it("is stable across detail order and count-bearing messages", () => {
    const a = report([brokenLinks(['"x"', '"y"'], 2)]);
    const b = report([pass("Z"), brokenLinks(['"y"', '"x"'], 99)]);
    expect(healthFingerprint(a)).toBe(healthFingerprint(b));
  });

  it("changes when a new problem appears", () => {
    const a = report([brokenLinks(['"x"'])]);
    const b = report([brokenLinks(['"x"', '"y"'])]);
    expect(healthFingerprint(a)).not.toBe(healthFingerprint(b));
  });

  it("changes when a check's status changes", () => {
    const warn = brokenLinks(['"x"']);
    const fail: DoctorCheck = { ...warn, status: "fail" };
    expect(healthFingerprint(report([warn]))).not.toBe(healthFingerprint(report([fail])));
  });

  it("ignores passing checks entirely (all-ok reports share one fingerprint)", () => {
    expect(healthFingerprint(report([pass("A")]))).toBe(healthFingerprint(report([pass("B")])));
  });
});

describe("renderHealthMarkdown", () => {
  it("explains a warning in Japanese with what to do next", () => {
    const md = renderHealthMarkdown(report([brokenLinks(['"missing" referenced by 1 page(s)'])]), {
      project: "my-proj",
    });
    expect(md).toContain("警告");
    expect(md).toContain("リンク");
    expect(md).toContain("直し方");
    expect(md).toContain('"missing" referenced by 1 page(s)');
    expect(md).toContain("my-proj");
  });

  it("explains repository-side site data as Cosense's job, and as non-blocking", () => {
    const md = renderHealthMarkdown(
      report([checkRepoContent({ files: ["src/pages/about.md"], contentConfig: undefined })]),
      { project: "p" },
    );
    expect(md).toContain("サイトのデータがリポジトリに置かれている");
    expect(md).toContain("src/pages/about.md (page body)");
    expect(md).toContain("#publish");
    expect(md).toContain("公開は止まりません");
    // The generic warn headline must not blame Cosense ingestion for this one.
    expect(md).not.toContain("取り込めていない");
  });

  it("says the site stayed on its previous version when publishing was stopped", () => {
    const fail: DoctorCheck = { name: "No draft leak", status: "fail", message: "1 page(s)" };
    expect(renderHealthMarkdown(report([fail]), { project: "p" })).toContain("前回");
    expect(renderHealthMarkdown(report([], "boom"), { project: "p" })).toContain("前回");
  });

  it("omits passing checks and reports a clean run briefly", () => {
    const md = renderHealthMarkdown(report([pass("Internal page links resolve")]), {
      project: "p",
    });
    expect(md).toContain("問題は見つかりませんでした");
    expect(md).not.toContain("直し方");
  });

  it("flags unsupported notation as a framework-side issue, not the user's", () => {
    const check: DoctorCheck = {
      name: "Pipeline warnings",
      status: "warn",
      message: "1 warning(s) during build",
      details: ['page "A": unsupported notation (inline: fancyThing)'],
    };
    const md = renderHealthMarkdown(report([check]), { project: "p" });
    expect(md).toContain("cosense-site-kit");
    expect(md).toContain("未対応");
  });

  it("still renders an unknown check by its own name and message", () => {
    const check: DoctorCheck = {
      name: "Brand new check",
      status: "warn",
      message: "something odd",
    };
    const md = renderHealthMarkdown(report([check]), { project: "p" });
    expect(md).toContain("Brand new check");
    expect(md).toContain("something odd");
  });

  it("links the run when a run URL is given", () => {
    const md = renderHealthMarkdown(report([brokenLinks(['"x"'])]), {
      project: "p",
      runUrl: "https://github.com/o/r/actions/runs/1",
    });
    expect(md).toContain("https://github.com/o/r/actions/runs/1");
  });

  describe("neutralizes Cosense-derived text", () => {
    it("keeps @mentions in messages from pinging anyone", () => {
      const check: DoctorCheck = {
        name: "Home reference resolves",
        status: "fail",
        message: 'home.page "@octocat" is not a published page',
      };
      const md = renderHealthMarkdown(report([check]), { project: "@someone" });
      expect(md).not.toMatch(/(^|[^\w`])@octocat/);
      expect(md).not.toMatch(/(^|[^\w`])@someone/);
    });

    it("cannot break out of the details code fence", () => {
      // Only a backtick run at the start of a line can close a fence, so the
      // hostile detail starts with one.
      const md = renderHealthMarkdown(report([brokenLinks(["```\n# injected"])]), {
        project: "p",
      });
      // Exactly one opening and one closing fence for the single detail block.
      expect(md.match(/^```/gm)).toHaveLength(2);
      expect(md).not.toMatch(/^# injected/m);
    });

    it("keeps a message from starting a Markdown heading or raw HTML", () => {
      const check: DoctorCheck = {
        name: "Home reference resolves",
        status: "fail",
        message: "<img src=x onerror=alert(1)>\n# heading",
      };
      const md = renderHealthMarkdown(report([check]), { project: "p" });
      expect(md).not.toContain("<img");
      expect(md).not.toMatch(/^# heading/m);
    });
  });

  it("caps long detail lists and says how many were left out", () => {
    const details = Array.from({ length: 25 }, (_, i) => `"page-${i}"`);
    const md = renderHealthMarkdown(report([brokenLinks(details)]), { project: "p" });
    expect(md).toContain('"page-19"');
    expect(md).not.toContain('"page-20"');
    expect(md).toContain("ほか 5 件");
  });

  it("does not print an empty fence when a check has no details", () => {
    const check: DoctorCheck = { name: "Posts tag has content", status: "warn", message: "none" };
    expect(renderHealthMarkdown(report([check]), { project: "p" })).not.toContain("```");
  });
});
