import { describe, expect, it } from "vitest";
import type { CosenseSiteConfig } from "../src";
import { defineCosenseSite, runDoctor } from "../src";
import { normalizePage } from "../src/source/cosense/normalize";
import type { SiteSource, SourcePageRaw } from "../src/source/types";

function rawPage(o: { id: string; title: string; text: string; links?: string[] }): SourcePageRaw {
  return {
    id: o.id,
    title: o.title,
    updated: 1_700_000_000,
    created: 1_600_000_000,
    text: o.text,
    links: o.links ?? [],
    image: null,
    descriptions: [],
    sourceUrl: `https://scrapbox.io/proj/${encodeURIComponent(o.title)}`,
  };
}

function stubSource(raws: SourcePageRaw[]): SiteSource {
  return {
    name: "stub",
    normalize: (raw) => normalizePage(raw, "p"),
    async list() {
      return raws.map((r) => ({
        id: r.id,
        title: r.title,
        updated: r.updated,
        sourceUrl: r.sourceUrl,
      }));
    },
    async fetch(ref) {
      const r = raws.find((x) => x.id === ref.id);
      if (!r) throw new Error(`missing ${ref.id}`);
      return r;
    },
  };
}

const baseConfig = (
  over: Partial<Parameters<typeof defineCosenseSite>[0]> = {},
): CosenseSiteConfig =>
  defineCosenseSite({
    site: { title: "T", baseUrl: "https://e.com" },
    source: { type: "cosense", project: "p" },
    ...over,
  });

function find(report: Awaited<ReturnType<typeof runDoctor>>, name: string) {
  const c = report.checks.find((c) => c.name === name);
  if (!c) throw new Error(`check "${name}" not found`);
  return c;
}

describe("runDoctor", () => {
  it("passes on a healthy publish set", async () => {
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "a", title: "Home", text: "Home\n#publish\nhello" }),
      rawPage({ id: "b", title: "About", text: "About\n#publish\nbody" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(report.ok).toBe(true);
    expect(find(report, "Publish rules produce pages").status).toBe("pass");
  });

  it("fails when publish rules produce zero pages", async () => {
    const config = baseConfig();
    const source = stubSource([rawPage({ id: "a", title: "A", text: "A\nno tags" })]);
    const report = await runDoctor({ config, source });
    expect(report.ok).toBe(false);
    expect(find(report, "Publish rules produce pages").status).toBe("fail");
  });

  it("fails when a nav reference does not resolve", async () => {
    const siteYaml = [
      ".site",
      "code:site.yaml",
      " nav:",
      "   - { label: 'About', page: 'About' }",
    ].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "a", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(report.ok).toBe(false);
    const check = find(report, "Nav references resolve");
    expect(check.status).toBe("fail");
    expect(check.details?.[0]).toContain("About");
  });

  it("fails when home.page does not resolve", async () => {
    const siteYaml = [".site", "code:site.yaml", " home:", "   page: Missing"].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "a", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(find(report, "Home reference resolves").status).toBe("fail");
    expect(report.ok).toBe(false);
  });

  it("warns when featured page is not published", async () => {
    const siteYaml = [
      ".site",
      "code:site.yaml",
      " featured:",
      "   - 'Hidden'",
      "   - 'Visible'",
    ].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "a", title: "Visible", text: "Visible\n#publish" }),
      rawPage({ id: "b", title: "Hidden", text: "Hidden\nno tags" }),
    ]);
    const report = await runDoctor({ config, source });
    const check = find(report, "Featured references resolve");
    expect(check.status).toBe("warn");
    expect(check.details?.[0]).toContain("Hidden");
  });

  it("warns when posts.tag has no matching pages", async () => {
    const siteYaml = [".site", "code:site.yaml", " posts:", "   tag: blog"].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "a", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(find(report, "Posts tag has content").status).toBe("warn");
  });

  it("counts case-variant posts.tag pages (posts.tag 'blog' matches #Blog)", async () => {
    const siteYaml = [".site", "code:site.yaml", " posts:", "   tag: blog"].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "a", title: "Post", text: "Post\n#publish #Blog" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(find(report, "Posts tag has content").status).toBe("pass");
  });

  it("warns about links to pages that exist on Cosense but are unpublished", async () => {
    const config = baseConfig();
    const source = stubSource([
      rawPage({
        id: "a",
        title: "Home",
        text: "Home\n#publish\nsee [Secret], [Ghost] and [Visible]",
      }),
      rawPage({ id: "b", title: "Visible", text: "Visible\n#publish" }),
      rawPage({ id: "c", title: "Secret", text: "Secret\nno publish tag" }),
    ]);
    const report = await runDoctor({ config, source });
    const check = find(report, "Internal page links resolve");
    expect(check.status).toBe("warn");
    expect(check.message).toMatch(/1 link target\(s\) point to unpublished pages/);
    expect(check.details).toEqual(['"Secret" referenced by 1 page(s) ("Home")']);
  });

  it("matches unpublished titles case-insensitively, like Cosense links", async () => {
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "a", title: "Home", text: "Home\n#publish\nsee [SECRET PAGE]" }),
      rawPage({ id: "c", title: "Secret Page", text: "Secret Page\ndraft" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(find(report, "Internal page links resolve").status).toBe("warn");
    expect(find(report, "Links to uncreated pages").details ?? []).toEqual([]);
  });

  it("finds unpublished-page links inside quote blocks", async () => {
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "a", title: "Home", text: "Home\n#publish\n> see [Secret]" }),
      rawPage({ id: "c", title: "Secret", text: "Secret" }),
    ]);
    const report = await runDoctor({ config, source });
    const check = find(report, "Internal page links resolve");
    expect(check.status).toBe("warn");
    expect(check.details?.join(" ")).toContain("Secret");
  });

  // Cosense lists pages by last edit, so editing any page reorders them. notify
  // hashes these details to tell a new problem from one it already reported, so
  // the same set of links must give the same details in any page order (#249).
  describe("link details do not depend on the page order", () => {
    const secrets = Array.from({ length: 12 }, (_, i) => `Secret ${String(i).padStart(2, "0")}`);
    const unpublished = secrets.map((title, i) => rawPage({ id: `s${i}`, title, text: title }));
    const linking = (id: string, title: string, targets: string[]) =>
      rawPage({
        id,
        title,
        text: [title, "#publish", ...targets.map((t) => `[${t}]`)].join("\n"),
      });
    const linkDetails = async (raws: SourcePageRaw[], name = "Internal page links resolve") =>
      find(await runDoctor({ config: baseConfig(), source: stubSource(raws) }), name).details;

    it("lists every link target, in the same order", async () => {
      const a = linking("a", "A", secrets.slice(0, 6));
      const b = linking("b", "B", secrets.slice(6));
      const details = await linkDetails([a, b, ...unpublished]);
      expect(details).toHaveLength(12);
      expect(await linkDetails([b, a, ...unpublished])).toEqual(details);
    });

    it("names the referencing pages in the same order", async () => {
      const a = linking("a", "A", ["Secret 00"]);
      const b = linking("b", "B", ["Secret 00"]);
      const expected = ['"Secret 00" referenced by 2 page(s) ("A", "B")'];
      expect(await linkDetails([a, b, ...unpublished])).toEqual(expected);
      expect(await linkDetails([b, a, ...unpublished])).toEqual(expected);
    });

    it("still changes when a link target past the first few is added", async () => {
      const before = await linkDetails([linking("a", "A", secrets.slice(0, 11)), ...unpublished]);
      const after = await linkDetails([linking("a", "A", secrets), ...unpublished]);
      expect(after).not.toEqual(before);
    });

    it("applies to links to uncreated pages too", async () => {
      const a = linking("a", "A", secrets.slice(0, 6));
      const b = linking("b", "B", secrets.slice(6));
      const details = await linkDetails([a, b], "Links to uncreated pages");
      expect(details).toHaveLength(12);
      expect(await linkDetails([b, a], "Links to uncreated pages")).toEqual(details);
    });
  });

  it("does not warn about links to pages that don't exist on Cosense (lists them as info)", async () => {
    // Linking a not-yet-written page is ordinary Cosense style, and the theme
    // renders it as plain text, so it is not something to alert the owner about.
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "a", title: "Home", text: "Home\n#publish\nsee [Ghost] and [Visible]" }),
      rawPage({ id: "b", title: "Visible", text: "Visible\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(find(report, "Internal page links resolve").status).toBe("pass");
    const info = find(report, "Links to uncreated pages");
    expect(info.status).toBe("pass");
    expect(info.message).toMatch(/1 link target\(s\)/);
    expect(info.details).toEqual(['"Ghost" referenced by 1 page(s) ("Home")']);
  });

  it("fails the site-config check when the .site YAML is broken (not a silent pass)", async () => {
    // Malformed YAML → the pipeline falls back to an empty structure. The gate
    // must fail rather than report "✓ parsed successfully".
    const siteYaml = [".site", "code:site.yaml", " nav: [unclosed"].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "h", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    const check = find(report, "Site-config page");
    expect(check.status).toBe("fail");
    expect(report.ok).toBe(false);
  });

  it("warns (not passes) when the .site page has no site.yaml block", async () => {
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: ".site\njust prose, no code block" }),
      rawPage({ id: "h", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    const check = find(report, "Site-config page");
    expect(check.status).toBe("warn");
    expect(check.message).toMatch(/no code:site\.yaml block/);
  });

  it("does not warn on a site-relative redirect destination (/posts)", async () => {
    // The schema allows site-relative paths; they don't map to a page slug, so
    // the redirect check must not flag them as missing.
    const siteYaml = [".site", "code:site.yaml", " redirects:", "   old-top: /posts"].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "h", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    expect(find(report, "Redirect destinations exist").status).toBe("pass");
  });

  it("warns when a redirect destination is missing", async () => {
    const siteYaml = [
      ".site",
      "code:site.yaml",
      " redirects:",
      "   legacy: missing-target",
      "   another: Home",
    ].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "h", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    const check = find(report, "Redirect destinations exist");
    expect(check.status).toBe("warn");
    expect(check.details?.[0]).toMatch(/legacy.*missing-target/);
  });

  it("reports site-config page disabled when set to null", async () => {
    const config = baseConfig({ siteConfig: { page: null } });
    const source = stubSource([rawPage({ id: "a", title: "A", text: "A\n#publish" })]);
    const report = await runDoctor({ config, source });
    expect(find(report, "Site-config page").message).toMatch(/disabled/);
  });

  it("summarizes template usage when multiple templates are in play", async () => {
    const siteYaml = [".site", "code:site.yaml", " templates:", '   "Welcome": landing'].join("\n");
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "w", title: "Welcome", text: "Welcome\n#publish" }),
      rawPage({ id: "a", title: "About", text: "About\n#publish\n#template/profile" }),
      rawPage({ id: "b", title: "Notes", text: "Notes\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    const usage = find(report, "Template usage");
    expect(usage.status).toBe("pass");
    expect(usage.details?.join(" ")).toContain("page");
    expect(usage.details?.join(" ")).toContain("profile");
    expect(usage.details?.join(" ")).toContain("landing");
  });

  it("warns when .site templates mapping references missing titles", async () => {
    const siteYaml = [".site", "code:site.yaml", " templates:", '   "Typoed Title": profile'].join(
      "\n",
    );
    const config = baseConfig();
    const source = stubSource([
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "h", title: "Home", text: "Home\n#publish" }),
    ]);
    const report = await runDoctor({ config, source });
    const c = find(report, "Template mapping titles");
    expect(c.status).toBe("warn");
    expect(c.details?.[0]).toContain("Typoed Title");
  });

  it("captures pipeline failures as fatalError", async () => {
    const config = baseConfig();
    const explodingSource: SiteSource = {
      name: "explode",
      normalize: (raw) => normalizePage(raw, "p"),
      async list() {
        throw new Error("Cosense API 503");
      },
      async fetch() {
        throw new Error("unused");
      },
    };
    const report = await runDoctor({ config, source: explodingSource });
    expect(report.ok).toBe(false);
    expect(report.fatalError).toMatch(/503/);
    expect(report.checks).toEqual([]);
  });
});
