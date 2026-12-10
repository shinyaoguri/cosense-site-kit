import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkRepoContent,
  inspectRepoContent,
  REPO_CONTENT_CHECK,
} from "../src/health/repo-content";

// What a site made from the starter template commits (plus a vendored theme).
const STARTER = [
  ".github/workflows/build.yml",
  "README.md",
  "astro.config.ts",
  "cosense.config.ts",
  "package.json",
  "tsconfig.json",
  "src/content.config.ts",
];
const VENDORED_THEME = [
  "src/templates/_dispatcher.astro",
  "src/templates/page.astro",
  "src/layouts/Base.astro",
  "src/lib/nav.ts",
  "src/styles/theme.css",
  "src/pages/[...slug].astro",
  "src/pages/rss.xml.ts",
];
const COSENSE_ONLY_CONFIG = `import { defineCollection } from "astro:content";
import { cosenseLoader, cosenseSchema } from "@cosense-site-kit/astro";
const pages = defineCollection({ loader: cosenseLoader({ configFile: "./cosense.config.ts" }), schema: cosenseSchema });
export const collections = { pages };
`;

describe("checkRepoContent", () => {
  it("passes a starter site with a vendored theme", () => {
    const c = checkRepoContent({
      files: [...STARTER, ...VENDORED_THEME],
      contentConfig: COSENSE_ONLY_CONFIG,
    });
    expect(c).toMatchObject({ name: REPO_CONTENT_CHECK, status: "pass" });
  });

  it("passes an empty listing", () => {
    expect(checkRepoContent({ files: [] }).status).toBe("pass");
  });

  it("warns on page bodies under src/pages", () => {
    const c = checkRepoContent({
      files: [...STARTER, "src/pages/about.md", "src/pages/blog/post.MDX", "src/pages/x.html"],
    });
    expect(c.status).toBe("warn");
    expect(c.details).toEqual([
      "src/pages/about.md (page body)",
      "src/pages/blog/post.MDX (page body)",
      "src/pages/x.html (page body)",
    ]);
  });

  it("warns on anything in src/content", () => {
    const c = checkRepoContent({ files: ["src/content/blog/a.md", "src/content/authors.yaml"] });
    expect(c.status).toBe("warn");
    expect(c.details).toEqual([
      "src/content/authors.yaml (content collection data)",
      "src/content/blog/a.md (content collection data)",
    ]);
  });

  it("warns on data files elsewhere under src", () => {
    const c = checkRepoContent({ files: ["src/data/links.json", "src/lib/members.yml"] });
    expect(c.status).toBe("warn");
    expect(c.details).toEqual([
      "src/data/links.json (data file)",
      "src/lib/members.yml (data file)",
    ]);
  });

  it("ignores markdown and data outside src", () => {
    const c = checkRepoContent({
      files: ["README.md", "docs/notes.md", "package.json", "data.json"],
    });
    expect(c.status).toBe("pass");
  });

  it("warns when content.config loads a collection from repository files", () => {
    const config = `${COSENSE_ONLY_CONFIG}import { glob } from 'astro/loaders';\n`;
    const c = checkRepoContent({ files: STARTER, contentConfig: config });
    expect(c.status).toBe("warn");
    expect(c.details).toHaveLength(1);
    expect(c.details?.[0]).toMatch(/astro\/loaders/);
  });

  it("never fails", () => {
    const files = Array.from({ length: 50 }, (_, i) => `src/pages/p${i}.md`);
    expect(checkRepoContent({ files }).status).toBe("warn");
  });

  // Folded in from cosense-theme-starter's scripts/check.mjs (#240).
  describe("vendored theme/ directory and markdown outside src/pages", () => {
    const THEME_DIR = [
      "theme/index.ts",
      "theme/templates/_dispatcher.astro",
      "theme/components/Layout.astro",
      "theme/lib/footer.ts",
      "theme/styles/global.css",
      "theme/virtual/options.d.ts",
    ];

    it("passes a theme/ directory holding only code", () => {
      const c = checkRepoContent({
        files: [...STARTER, ...THEME_DIR],
        contentConfig: COSENSE_ONLY_CONFIG,
      });
      expect(c.status).toBe("pass");
    });

    it("warns on markdown anywhere under src or theme", () => {
      const c = checkRepoContent({
        files: ["src/posts/hello.md", "theme/templates/about.mdx", "theme/README.markdown"],
      });
      expect(c.status).toBe("warn");
      expect(c.details).toEqual([
        "src/posts/hello.md (page body)",
        "theme/README.markdown (page body)",
        "theme/templates/about.mdx (page body)",
      ]);
    });

    it("warns on data files under theme", () => {
      const c = checkRepoContent({ files: ["theme/lib/members.json", "theme/data/links.yaml"] });
      expect(c.status).toBe("warn");
      expect(c.details).toEqual([
        "theme/data/links.yaml (data file)",
        "theme/lib/members.json (data file)",
      ]);
    });

    it("does not treat a top-level theme file outside the directory as site data", () => {
      expect(checkRepoContent({ files: ["theme.json", "themes/notes.md"] }).status).toBe("pass");
    });
  });

  describe("collections not loaded by cosenseLoader", () => {
    it("warns when content.config defines more collections than cosenseLoader calls", () => {
      const config = `${COSENSE_ONLY_CONFIG}
const notes = defineCollection({ loader: async () => [{ id: "a", body: "hi" }] });
`;
      const c = checkRepoContent({ files: STARTER, contentConfig: config });
      expect(c.status).toBe("warn");
      expect(c.details).toEqual([
        "src/content.config (1 collection(s) not loaded by cosenseLoader)",
      ]);
    });

    it("passes two collections that both use cosenseLoader", () => {
      const config = `${COSENSE_ONLY_CONFIG}
const archive = defineCollection({ loader: cosenseLoader({ configFile: "./archive.config.ts" }), schema: cosenseSchema });
`;
      expect(checkRepoContent({ files: STARTER, contentConfig: config }).status).toBe("pass");
    });

    it("reports both a local loader and an extra collection", () => {
      const config = `${COSENSE_ONLY_CONFIG}import { glob } from "astro/loaders";
const blog = defineCollection({ loader: glob({ pattern: "**/*.md", base: "./blog" }) });
`;
      const c = checkRepoContent({ files: STARTER, contentConfig: config });
      expect(c.details).toHaveLength(2);
    });
  });

  describe("strict", () => {
    it("fails instead of warning", () => {
      const c = checkRepoContent({ files: ["theme/about.md"] }, { strict: true });
      expect(c).toMatchObject({ name: REPO_CONTENT_CHECK, status: "fail" });
      expect(c.details).toEqual(["theme/about.md (page body)"]);
    });

    it("still passes a clean repository", () => {
      const c = checkRepoContent(
        { files: STARTER, contentConfig: COSENSE_ONLY_CONFIG },
        { strict: true },
      );
      expect(c.status).toBe("pass");
    });
  });
});

describe("inspectRepoContent", () => {
  let dir: string;
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, stdio: "ignore", env: gitEnv });
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const put = async (path: string, body = "x") => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "repo-content-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("skips (pass) outside a git work tree", async () => {
    await put("src/pages/about.md");
    // GIT_CEILING_DIRECTORIES keeps git from finding a repository above tmpdir.
    const prev = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = dirname(dir);
    try {
      const c = await inspectRepoContent(dir);
      expect(c.status).toBe("pass");
      expect(c.message).toMatch(/not a git repository/);
    } finally {
      if (prev === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = prev;
    }
  });

  it("reports committed and untracked files but not ignored ones", async () => {
    git("init", "-q");
    await put(".gitignore", "public/cosense-icons/\nsrc/generated.json\n");
    await put("src/pages/about.md");
    await put("src/content.config.ts", COSENSE_ONLY_CONFIG);
    git("add", ".");
    git("commit", "-q", "-m", "init");
    await put("src/data/new.json"); // untracked, not ignored
    await put("src/generated.json"); // ignored
    await put("public/cosense-icons/a.json"); // ignored

    const c = await inspectRepoContent(dir);
    expect(c.status).toBe("warn");
    expect(c.details).toEqual(["src/data/new.json (data file)", "src/pages/about.md (page body)"]);
  });

  it("reads src/content.config.mjs", async () => {
    git("init", "-q");
    await put("src/content.config.mjs", 'import { file } from "astro/loaders";\n');
    const c = await inspectRepoContent(dir);
    expect(c.status).toBe("warn");
    expect(c.details?.[0]).toMatch(/astro\/loaders/);
  });

  it("lists paths relative to a site in a subdirectory", async () => {
    git("init", "-q");
    await put("site/src/pages/about.md");
    await put("docs/src/pages/other.md"); // outside the site dir
    const c = await inspectRepoContent(join(dir, "site"));
    expect(c.details).toEqual(["src/pages/about.md (page body)"]);
  });
});
