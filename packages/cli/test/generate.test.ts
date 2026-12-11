import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runDeployInit, workerName } from "../src/commands/deploy";
import { ACTION_VERSIONS, generateGithubActionsWorkflow } from "../src/generators/github-actions";
import { generateWranglerJsonc } from "../src/generators/wrangler";

/**
 * `jobs:` を「ジョブ名 -> そのジョブのブロック」に割る。生成物の形が分かっている
 * ので、YAML パーサを足さずインデントだけで切る。
 */
function splitJobs(yml: string): Map<string, string> {
  const jobs = new Map<string, string>();
  const start = yml.search(/^jobs:$/m);
  if (start < 0) throw new Error("workflow has no jobs: block");

  let name: string | null = null;
  let buf: string[] = [];
  for (const line of yml.slice(start).split("\n").slice(1)) {
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (header) {
      if (name) jobs.set(name, buf.join("\n"));
      name = header[1] as string;
      buf = [];
    } else if (name) {
      buf.push(line);
    }
  }
  if (name) jobs.set(name, buf.join("\n"));
  return jobs;
}

/**
 * そのジョブに実際に効く permissions。GitHub はジョブ側の宣言があればワークフロー
 * レベルを継承せず完全に置き換えるので、宣言が無いときだけ上位を見る。
 */
function permissionsFor(yml: string, job: string): string {
  const own = /^ {4}permissions:\n((?: {6}\S.*\n)+)/m.exec(job);
  if (own) return own[1] as string;
  return /^permissions:\n((?: {2}\S.*\n)+)/m.exec(yml)?.[1] ?? "";
}

const INSTALL = "- run: if [ -f package-lock.json ]; then npm ci; else npm install; fi";

describe("generateGithubActionsWorkflow", () => {
  it("emits a cloudflare-workers workflow with the configured schedule", () => {
    const yml = generateGithubActionsWorkflow({
      target: "cloudflare-workers",
      schedule: "5 0,12 * * *",
    });
    expect(yml).toContain('cron: "5 0,12 * * *"');
    expect(yml).toContain("npx --yes wrangler@4 deploy");
    expect(yml).toContain("npx cosense-site fetch");
    expect(yml).toContain("npx astro build");
  });

  it("a subdirectory site (npm consumer) fetches via the npm bin, not local dist", () => {
    // Regression: workingDirectory alone must NOT imply this repo's source-build
    // monorepo. A normal consumer whose site lives in a subdir installs the
    // framework from npm, so the workflow must never reference packages/cli/dist.
    for (const target of ["cloudflare-workers", "github-pages"] as const) {
      const yml = generateGithubActionsWorkflow({ target, workingDirectory: "site" });
      expect(yml).toContain("npx cosense-site fetch");
      expect(yml).not.toContain("packages/cli/dist");
      expect(yml).not.toContain("Build framework packages");
    }
  });

  it("uses direct node for the local cli but npx for astro in framework-dev mode", () => {
    const yml = generateGithubActionsWorkflow({
      target: "github-pages",
      workingDirectory: "site",
      frameworkDev: true,
    });
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions ${{ }} expression, not a JS template string
    expect(yml).toContain("node ${{ github.workspace }}/packages/cli/dist/index.js fetch");
    expect(yml).toContain("npx astro build");
    expect(yml).not.toContain("npx cosense-site");
    // The astro bin entry moved between Astro 5 and 6, so we must not hardcode it.
    expect(yml).not.toContain("node_modules/astro/astro.js");
  });

  it("installs at the workspace root only in framework-dev mode", () => {
    // Source build needs the whole workspace, so pin install to github.workspace.
    for (const target of ["cloudflare-workers", "github-pages"] as const) {
      const yml = generateGithubActionsWorkflow({
        target,
        workingDirectory: "site",
        frameworkDev: true,
      });
      expect(yml).toMatch(
        /- run: if \[ -f package-lock\.json \]; then npm ci; else npm install; fi\n\s+working-directory: \$\{\{ github\.workspace \}\}/,
      );
    }
  });

  it("installs in the working-directory for a subdirectory npm consumer", () => {
    // A subdir consumer's package.json (with @cosense-site-kit/* deps) lives in
    // the site dir; the job-level default working-directory already points there,
    // so no github.workspace override is emitted (which would install a
    // scriptless repo root and fail).
    const yml = generateGithubActionsWorkflow({ target: "github-pages", workingDirectory: "site" });
    expect(yml).toContain(INSTALL);
    expect(yml).not.toMatch(/npm install; fi\n\s+working-directory:/);
  });

  it("emits a github-pages workflow with build/deploy jobs and env binding", () => {
    const yml = generateGithubActionsWorkflow({ target: "github-pages" });
    expect(yml).toContain("actions/configure-pages@v6");
    expect(yml).toContain("actions/upload-pages-artifact@v5");
    expect(yml).toContain("actions/deploy-pages@v5");
    expect(yml).toContain("pages: write");
    expect(yml).toContain("id-token: write");
    expect(yml).toContain("name: github-pages");
    expect(yml).toContain("concurrency:");
  });

  it("scopes Pages permissions to jobs (build read-only, deploy gets pages/OIDC)", () => {
    const yml = generateGithubActionsWorkflow({ target: "github-pages" });
    // No workflow-level permissions block granting pages:write to every job.
    const beforeJobs = yml.slice(0, yml.indexOf("jobs:"));
    expect(beforeJobs).not.toContain("permissions:");
    // The build job is read-only; pages:write / id-token live under deploy.
    const build = yml.slice(yml.indexOf("build:"), yml.indexOf("deploy:"));
    expect(build).toContain("permissions:");
    expect(build).toContain("contents: read");
    expect(build).not.toContain("pages: write");
    const deploy = yml.slice(yml.indexOf("deploy:"));
    expect(deploy).toContain("pages: write");
    expect(deploy).toContain("id-token: write");
  });

  it("wires configure-pages base_path/origin into the Pages build (auto base)", () => {
    for (const wd of [undefined, "site"]) {
      const yml = generateGithubActionsWorkflow({ target: "github-pages", workingDirectory: wd });
      expect(yml).toContain("id: pages");
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions expression
      expect(yml).toContain("PAGES_BASE_PATH: ${{ steps.pages.outputs.base_path }}");
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions expression
      expect(yml).toContain("PAGES_ORIGIN: ${{ steps.pages.outputs.origin }}");
    }
  });

  it("does not inject Pages env into the Cloudflare workflow", () => {
    const yml = generateGithubActionsWorkflow({ target: "cloudflare-workers" });
    expect(yml).not.toContain("PAGES_BASE_PATH");
    expect(yml).not.toContain("steps.pages.outputs");
  });

  it("worker name falls back when the site title sanitizes to nothing", () => {
    expect(workerName("My Site", "my-proj")).toBe("my-site");
    // A fully Japanese title sanitizes to "" — wrangler rejects an empty name.
    expect(workerName("私のサイト", "my-proj")).toBe("my-proj");
    expect(workerName("私のサイト", "")).toBe("cosense-site");
  });

  it("never leaves a trailing hyphen in the worker name (invalid for wrangler)", () => {
    expect(workerName("Hello!", "p")).toBe("hello");
    // A hyphen landing exactly on the 63-char cut must be trimmed too.
    expect(workerName(`${"a".repeat(62)}!!`, "p")).toBe("a".repeat(62));
  });

  it("rejects a malformed --schedule instead of emitting a silent-no-fire cron", () => {
    expect(() =>
      generateGithubActionsWorkflow({ target: "github-pages", schedule: "bad" }),
    ).toThrow(/Invalid --schedule/);
  });

  it("rejects a working-directory that would break YAML", () => {
    expect(() =>
      generateGithubActionsWorkflow({ target: "github-pages", workingDirectory: "a b:c" }),
    ).toThrow(/Invalid --working-directory/);
  });

  it("grants pages access to whichever job runs configure-pages", () => {
    // #151: configure-pages runs in the *build* job and reads
    // GET /repos/{owner}/{repo}/pages, which needs the Pages permission — but
    // #87 scoped every pages grant to the deploy job, so the build job was left
    // with contents:read and the action 403s ("Resource not accessible by
    // integration"). Asserted as an invariant over whichever job holds the step,
    // rather than as "the build job contains pages: read", so moving the step
    // between jobs can't slip past this.
    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
    const workflows: [string, string][] = [
      ["generated (repo root)", generateGithubActionsWorkflow({ target: "github-pages" })],
      [
        "generated (subdirectory site)",
        generateGithubActionsWorkflow({ target: "github-pages", workingDirectory: "site" }),
      ],
      // The dogfood workflow is hand-maintained but mirrors the generator, so it
      // regresses the same way — and it is the copy this repo actually deploys.
      ["dogfood build.yml", readFileSync(join(repoRoot, ".github/workflows/build.yml"), "utf8")],
    ];

    for (const [label, yml] of workflows) {
      for (const [job, block] of splitJobs(yml)) {
        if (!block.includes("actions/configure-pages@")) continue;
        expect(
          permissionsFor(yml, block),
          `${label}: job "${job}" runs configure-pages without a pages permission`,
        ).toMatch(/^\s+pages:\s*(read|write)\s*$/m);
      }
    }
  });

  it("keeps generated action versions in sync with the dogfood build.yml", () => {
    // dependabot bumps .github/workflows/build.yml but not this generator's
    // constants; assert they match so a bump there fails CI until ACTION_VERSIONS
    // follows.
    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
    const buildYml = readFileSync(join(repoRoot, ".github/workflows/build.yml"), "utf8");
    const dogfood = new Map<string, string>();
    for (const m of buildYml.matchAll(/uses:\s*(actions\/[\w-]+)@(v\d+)/g)) {
      dogfood.set(m[1] as string, m[2] as string);
    }
    expect(dogfood.size).toBeGreaterThan(0);
    for (const pinned of Object.values(ACTION_VERSIONS)) {
      const [name, version] = pinned.split("@");
      const dogfoodVersion = dogfood.get(name as string);
      // Only actions the dogfood workflow also uses (it's Pages, so no wrangler).
      if (dogfoodVersion) expect(`${name}@${dogfoodVersion}`).toBe(`${name}@${version}`);
    }
  });

  it("uses a per-run cache key so the cache is re-saved after every run", () => {
    // actions/cache never saves on an exact key hit, so a fixed key (e.g.
    // github.ref) would freeze the cache at its first-run contents and the
    // differential fetch would re-download everything on every later run.
    for (const target of ["cloudflare-workers", "github-pages"] as const) {
      const yml = generateGithubActionsWorkflow({ target });
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions ${{ }} expression, not a JS template string
      expect(yml).toContain("key: cosense-cache-${{ github.run_id }}");
      expect(yml).toMatch(/restore-keys: \|\n\s+cosense-cache-/);
    }
  });

  it("serializes deploys so cron and manual dispatch never race", () => {
    for (const target of ["cloudflare-workers", "github-pages"] as const) {
      const yml = generateGithubActionsWorkflow({ target });
      expect(yml).toContain("concurrency:");
      expect(yml).toContain("cancel-in-progress: false");
    }
  });

  it("scopes commands to a subdirectory when workingDirectory is set", () => {
    const yml = generateGithubActionsWorkflow({
      target: "github-pages",
      workingDirectory: "site",
    });
    expect(yml).toContain("working-directory: site");
    expect(yml).toContain("path: site/.cosense-cache");
    expect(yml).toContain("path: ./site/dist");
  });

  it("builds workspace packages only in framework-dev mode", () => {
    const yml = generateGithubActionsWorkflow({
      target: "github-pages",
      workingDirectory: "site",
      frameworkDev: true,
    });
    expect(yml).toContain("Build framework packages");
    expect(yml).toContain("npm run build");
  });

  it("omits the workspace build step for an npm consumer (with or without a subdir)", () => {
    for (const workingDirectory of [undefined, "site"]) {
      const yml = generateGithubActionsWorkflow({ target: "github-pages", workingDirectory });
      expect(yml).not.toContain("Build framework packages");
    }
  });

  it("defaults to a twice-daily off-the-hour schedule", () => {
    const yml = generateGithubActionsWorkflow({ target: "cloudflare-workers" });
    expect(yml).toContain('cron: "17 1,13 * * *"');
  });

  it("inserts a doctor gate between fetch and build by default", () => {
    for (const target of ["cloudflare-workers", "github-pages"] as const) {
      const yml = generateGithubActionsWorkflow({ target });
      expect(yml).toContain("npx cosense-site doctor");
      // Ordering: fetch → doctor → build.
      expect(yml.indexOf("cosense-site fetch")).toBeLessThan(yml.indexOf("cosense-site doctor"));
      expect(yml.indexOf("cosense-site doctor")).toBeLessThan(yml.indexOf("astro build"));
    }
  });

  it("omits the doctor gate when doctor is false", () => {
    for (const target of ["cloudflare-workers", "github-pages"] as const) {
      const yml = generateGithubActionsWorkflow({ target, doctor: false });
      expect(yml).not.toContain("doctor");
    }
  });

  it("runs doctor via the local dist entry in framework-dev mode", () => {
    const yml = generateGithubActionsWorkflow({
      target: "github-pages",
      workingDirectory: "site",
      frameworkDev: true,
    });
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions ${{ }} expression
    expect(yml).toContain("node ${{ github.workspace }}/packages/cli/dist/index.js doctor");
    expect(yml).not.toContain("npx cosense-site");
  });
});

describe("generated workflow supply-chain hardening (#185)", () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
  const variants = (target: "cloudflare-workers" | "github-pages") => [
    generateGithubActionsWorkflow({ target }),
    generateGithubActionsWorkflow({ target, workingDirectory: "site" }),
  ];

  it("installs from the lockfile when one is committed, else tracks the latest", () => {
    // The starter template gitignores package-lock.json on purpose (cron builds
    // follow the newest matching framework), so a bare `npm ci` would fail there.
    for (const target of ["cloudflare-workers", "github-pages"] as const) {
      for (const yml of variants(target)) {
        expect(yml).toContain(INSTALL);
        expect(yml).not.toMatch(/- run: npm install\s*$/m);
      }
    }
  });

  it("never leaves the GITHUB_TOKEN in .git/config after checkout", () => {
    const workflows = [
      ...variants("cloudflare-workers"),
      ...variants("github-pages"),
      readFileSync(join(repoRoot, ".github/workflows/build.yml"), "utf8"),
    ];
    for (const yml of workflows) {
      const checkouts = [...yml.matchAll(/uses: actions\/checkout@\S+\n((?: {8,}.*\n?)*)/g)];
      expect(checkouts.length).toBeGreaterThan(0);
      for (const [, withBlock] of checkouts) {
        expect(withBlock).toMatch(/persist-credentials: false/);
      }
    }
  });

  it("keeps the Cloudflare token out of the job that installs dependencies", () => {
    // A dependency's install script could swap node_modules/.bin/wrangler and
    // read the token if both shared a job, so the deploy job gets only the built
    // artifact and runs wrangler straight from npm.
    for (const yml of variants("cloudflare-workers")) {
      const jobs = [...splitJobs(yml)];
      const withSecrets = jobs.filter(([, block]) => block.includes("secrets."));
      expect(withSecrets.map(([name]) => name)).toEqual(["deploy"]);
      const deploy = withSecrets[0]?.[1] ?? "";
      expect(deploy).not.toContain("actions/checkout");
      expect(deploy).not.toMatch(/npm (ci|install)/);
      expect(deploy).toContain("npx --yes wrangler@4 deploy");
      // No third-party action receives the token (or anything else).
      for (const m of yml.matchAll(/uses:\s*(\S+)/g)) {
        expect(m[1]).toMatch(/^actions\//);
      }
    }
  });

  it("ships wrangler.jsonc next to dist so the deploy job can read its config", () => {
    const yml = generateGithubActionsWorkflow({
      target: "cloudflare-workers",
      workingDirectory: "site",
    });
    expect(yml).toMatch(/path: \|\n\s+site\/wrangler\.jsonc\n\s+site\/dist\n/);
    const root = generateGithubActionsWorkflow({ target: "cloudflare-workers" });
    expect(root).toMatch(/path: \|\n\s+wrangler\.jsonc\n\s+dist\n/);
  });
});

describe("runDeployInit target validation", () => {
  async function withConfig(fn: (dir: string) => Promise<void>): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), "cosense-deploy-"));
    await writeFile(
      join(dir, "cosense.config.mjs"),
      `export default { site: { title: "T", baseUrl: "https://e.com" }, source: { type: "cosense", project: "p" } };\n`,
    );
    try {
      await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("rejects a typo'd target instead of writing a broken workflow", async () => {
    await withConfig(async (dir) => {
      await expect(
        runDeployInit({
          cwd: dir,
          configFile: "cosense.config.mjs",
          target: "github-page" as never,
        }),
      ).rejects.toThrow(/Invalid deploy target/);
    });
  });
});

describe("generateWranglerJsonc", () => {
  it("produces a Workers Static Assets config", () => {
    const out = generateWranglerJsonc({ name: "my-site" });
    const parsed = JSON.parse(out);
    expect(parsed.name).toBe("my-site");
    expect(parsed.assets.directory).toBe("./dist");
    expect(parsed.assets.not_found_handling).toBe("404-page");
    expect(parsed.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("generated site-health notification (#222)", () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
  const targets = ["cloudflare-workers", "github-pages"] as const;
  // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions ${{ }} expression
  const REPORT = '--report "${{ runner.temp }}/site-health"';

  /** One `- name: <name>` step of a job, up to the next step or blank line. */
  function step(block: string, name: string): string {
    const m = new RegExp(`^ {6}- name: ${name}\\n(?: {8,}.*\\n)*`, "m").exec(block);
    if (!m) throw new Error(`no step "${name}"`);
    return m[0];
  }

  it("adds a notify job after build and deploy by default", () => {
    for (const target of targets) {
      const yml = generateGithubActionsWorkflow({ target });
      const notify = splitJobs(yml).get("notify");
      expect(notify, target).toBeDefined();
      expect(notify).toContain("needs: [build, deploy]");
      // A failed build is the main thing to report, so not `if: success()`.
      expect(notify).toMatch(/^ {4}if: \$\{\{ !cancelled\(\) \}\}$/m);
      expect(notify).toContain("npx --yes -p @cosense-site-kit/cli@0 cosense-site notify");
      expect(notify).toContain('--build-result "$BUILD_RESULT"');
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions ${{ }} expression
      expect(notify).toContain("BUILD_RESULT: ${{ needs.build.result }}");
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions ${{ }} expression
      expect(notify).toContain("DEPLOY_RESULT: ${{ needs.deploy.result }}");
    }
  });

  it("isolates the notify job: issues:write only, nothing installed but the CLI", () => {
    for (const target of targets) {
      for (const yml of [
        generateGithubActionsWorkflow({ target }),
        generateGithubActionsWorkflow({ target, workingDirectory: "site", frameworkDev: true }),
      ]) {
        const notify = splitJobs(yml).get("notify") ?? "";
        expect(permissionsFor(yml, notify).trim()).toBe("issues: write");
        expect(notify).not.toContain("actions/checkout");
        expect(notify).not.toMatch(/npm (ci|install)/);
        expect(notify).not.toContain("secrets.");
        // No other job is handed issues access.
        for (const [name, block] of splitJobs(yml)) {
          if (name !== "notify") expect(permissionsFor(yml, block)).not.toContain("issues");
        }
      }
    }
  });

  it("never lets a notification fail the run", () => {
    for (const target of targets) {
      const notify = splitJobs(generateGithubActionsWorkflow({ target })).get("notify") ?? "";
      expect(step(notify, "Download health report")).toContain("continue-on-error: true");
      expect(step(notify, "Notify via the site-health Issue")).toContain("continue-on-error: true");
    }
  });

  it("hands doctor's report to the notify job, even when doctor stops the build", () => {
    for (const target of targets) {
      const yml = generateGithubActionsWorkflow({ target });
      const build = splitJobs(yml).get("build") ?? "";
      expect(build).toContain(`npx cosense-site doctor ${REPORT}`);
      const upload = step(build, "Upload health report");
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions ${{ }} expression
      expect(upload).toContain("if: ${{ !cancelled() }}");
      expect(upload).toContain("if-no-files-found: ignore");
      expect(upload).toContain("name: site-health");
      // Uploaded before the site build, so a failing astro build still ships it.
      expect(build.indexOf("Upload health report")).toBeLessThan(build.indexOf("astro build"));
      const notify = splitJobs(yml).get("notify") ?? "";
      expect(step(notify, "Download health report")).toContain("name: site-health");
      expect(notify).toContain('--report "$RUNNER_TEMP/site-health"');
    }
  });

  it("drops the report plumbing but keeps notify when doctor is off", () => {
    for (const target of targets) {
      const yml = generateGithubActionsWorkflow({ target, doctor: false });
      expect(yml).not.toContain("site-health\n");
      expect(yml).not.toContain("--report");
      expect(yml).not.toContain("Download health report");
      expect(splitJobs(yml).get("notify")).toContain("cosense-site notify");
    }
  });

  it("omits notification entirely when notify is false", () => {
    for (const target of targets) {
      const yml = generateGithubActionsWorkflow({ target, notify: false });
      expect(splitJobs(yml).has("notify")).toBe(false);
      expect(yml).not.toContain("issues:");
      expect(yml).not.toContain("--report");
      expect(yml).not.toContain("Upload health report");
      expect(yml).toContain("npx cosense-site doctor\n");
    }
  });

  it("keeps the dogfood build.yml's notification in sync with the generator", () => {
    // The dogfood workflow is hand-maintained (its build job differs: source
    // build, npm cache, fixed base), but the notification plumbing must be the
    // generator's, byte for byte.
    const dogfood = readFileSync(join(repoRoot, ".github/workflows/build.yml"), "utf8");
    const generated = generateGithubActionsWorkflow({
      target: "github-pages",
      workingDirectory: "site",
      frameworkDev: true,
    });
    const [dJobs, gJobs] = [splitJobs(dogfood), splitJobs(generated)];
    expect(dJobs.get("notify")).toBe(gJobs.get("notify"));
    const [dBuild, gBuild] = [dJobs.get("build") ?? "", gJobs.get("build") ?? ""];
    expect(step(dBuild, "Upload health report")).toBe(step(gBuild, "Upload health report"));
    const doctorLine = /^ {6}- run: .* doctor .*$/m;
    expect(doctorLine.exec(dBuild)?.[0]).toBe(doctorLine.exec(gBuild)?.[0]);
  });
});
