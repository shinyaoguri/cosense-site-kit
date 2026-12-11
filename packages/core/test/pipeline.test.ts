import { describe, expect, it } from "vitest";
import { buildIntermediate, type CosenseSiteConfig, defineCosenseSite } from "../src";
import { dedupeRefs } from "../src/pipeline";
import { applyPublishRules } from "../src/publish/filter";
import { resolveLinkData } from "../src/resolve/backlinks";
import { resolveInternalLinks } from "../src/resolve/links";
import { assignSlugs } from "../src/resolve/slug";
import { normalizePage } from "../src/source/cosense/normalize";
import type { SiteSource, SourcePageRaw } from "../src/source/types";

function rawPage(
  o: Partial<SourcePageRaw> & { id: string; title: string; text: string },
): SourcePageRaw {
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

function stubSource(raws: SourcePageRaw[], opts: { siteIcon?: string | null } = {}): SiteSource {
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
    ...("siteIcon" in opts
      ? {
          async siteIcon() {
            return opts.siteIcon ?? null;
          },
        }
      : {}),
  };
}

describe("applyPublishRules", () => {
  const config = defineCosenseSite({
    site: { title: "T", baseUrl: "https://e.com" },
    source: { type: "cosense", project: "p" },
  });

  it("includes pages with #publish and excludes pages with #draft", () => {
    const pages = [
      normalizePage(rawPage({ id: "a", title: "A", text: "A\n#publish" }), "p"),
      normalizePage(rawPage({ id: "b", title: "B", text: "B\n#draft" }), "p"),
      normalizePage(rawPage({ id: "c", title: "C", text: "C\nno tags" }), "p"),
    ];
    const { kept, excluded } = applyPublishRules(pages, config.publish);
    expect(kept.map((p) => p.title)).toEqual(["A"]);
    expect(excluded.map((e) => e.title)).toEqual(["B", "C"]);
  });

  it("excludeTags override includeTags", () => {
    const pages = [
      normalizePage(rawPage({ id: "a", title: "A", text: "A\n#publish #draft" }), "p"),
    ];
    const { kept, excluded } = applyPublishRules(pages, config.publish);
    expect(kept).toHaveLength(0);
    expect(excluded[0]?.reason).toMatch(/draft/);
  });

  // Cosense collapses `#Draft` and `#draft` onto one tag page, so a case-variant
  // excludeTag must still exclude — a case-sensitive check would fail open and
  // publish a page the author meant to keep private.
  it("excludes case-variant excludeTags (#Draft matches excludeTags 'draft')", () => {
    const pages = [
      normalizePage(rawPage({ id: "a", title: "A", text: "A\n#publish #Draft" }), "p"),
    ];
    const { kept, excluded } = applyPublishRules(pages, config.publish);
    expect(kept).toHaveLength(0);
    expect(excluded[0]?.reason).toMatch(/draft/i);
  });

  // On Cosense `[draft]` and `#draft` link to the same page, so an author who
  // writes the bracket form means "draft" just as much. Excluding fails closed.
  it("excludes pages that link an excludeTag in bracket form ([draft])", () => {
    const pages = [
      normalizePage(rawPage({ id: "a", title: "A", text: "A\n#publish [draft]" }), "p"),
      normalizePage(rawPage({ id: "b", title: "B", text: "B\n#publish", links: ["Private"] }), "p"),
    ];
    const { kept, excluded } = applyPublishRules(pages, config.publish);
    expect(kept).toHaveLength(0);
    expect(excluded.map((e) => e.title)).toEqual(["A", "B"]);
    expect(excluded[0]?.reason).toMatch(/\[draft\]/);
  });

  // The include side stays hashtag-only: treating `[publish]` as a publish
  // marker would turn an ordinary mention of the tag page into a fail-open.
  it("does not publish on a bracket-form includeTag ([publish])", () => {
    const pages = [normalizePage(rawPage({ id: "a", title: "A", text: "A\n[publish]" }), "p")];
    const { kept } = applyPublishRules(pages, config.publish);
    expect(kept).toHaveLength(0);
  });

  it("includes case-variant includeTags (#Publish matches includeTags 'publish')", () => {
    const pages = [normalizePage(rawPage({ id: "a", title: "A", text: "A\n#Publish" }), "p")];
    const { kept } = applyPublishRules(pages, config.publish);
    expect(kept.map((p) => p.title)).toEqual(["A"]);
  });
});

describe("slug + link + backlink resolution", () => {
  it("assigns unique slugs and resolves internal pageLinks", () => {
    const pages = [
      normalizePage(
        rawPage({ id: "1", title: "Welcome", text: "Welcome\n#publish\nsee [Other]" }),
        "p",
      ),
      normalizePage(rawPage({ id: "2", title: "Other", text: "Other\n#publish\nbody" }), "p"),
    ];
    const slugged = assignSlugs(pages, { slug: "metadata-or-encoded-title" });
    expect(new Set(slugged.map((p) => p.slug)).size).toBe(2);

    const resolved = resolveInternalLinks(slugged);
    const welcome = resolved.find((p) => p.title === "Welcome");
    if (!welcome) throw new Error("missing");
    const links = welcome.blocks
      .flatMap((b) =>
        b.type === "paragraph" || b.type === "heading" || b.type === "list" ? b.children : [],
      )
      .filter((c) => c.type === "pageLink");
    expect(links).toHaveLength(1);
    const link = links[0];
    if (!link || link.type !== "pageLink") throw new Error("no link");
    expect(link.exists).toBe(true);
    expect(link.slug).toBeDefined();
  });

  it("uses #slug/xxx tag when strategy is metadata-or-encoded-title", () => {
    const pages = [
      normalizePage(
        rawPage({ id: "1", title: "研究テーマ", text: "研究テーマ\n#publish\n#slug/research" }),
        "p",
      ),
    ];
    const [slugged] = assignSlugs(pages, { slug: "metadata-or-encoded-title" });
    expect(slugged?.slug).toBe("research");
  });

  it("recognizes a case-variant #Slug/ tag", () => {
    // Cosense collapses `#Slug/...` and `#slug/...`; the declared slug must win.
    const pages = [
      normalizePage(rawPage({ id: "1", title: "T", text: "T\n#publish\n#Slug/research" }), "p"),
    ];
    const [slugged] = assignSlugs(pages, { slug: "metadata-or-encoded-title" });
    expect(slugged?.slug).toBe("research");
  });

  it("strips leading dots so dot-titled pages get a host-servable slug", () => {
    const pages = [
      normalizePage(rawPage({ id: "1", title: ".site page", text: ".site page\n#publish" }), "p"),
    ];
    const [slugged] = assignSlugs(pages, { slug: "encoded-title" });
    expect(slugged?.slug).toBe("site_page");
  });

  // Titles are remote input: a slug must survive Astro's URL normalization
  // (which drops empty/dot segments, reads "\" as "/" and decodes "%XX") and
  // never become a protocol-relative "//host" path (#187).
  it.each([
    ["../../evil.com", "evil.com"],
    ["/foo", "foo"],
    ["foo/", "foo"],
    ["a/./b", "a/b"],
    ["a//b", "a/b"],
    ["a/%2e/b", "a/_2e/b"],
    ["100%達成", "100_達成"],
    ["x\\y", "x_y"],
    ["a?b#c", "a_b_c"],
    ["日本語のページ", "日本語のページ"],
    ["C++", "C++"],
    ["a b", "a_b"],
  ])("normalizes title %j to a URL-stable slug %j", (title, expected) => {
    const pages = [normalizePage(rawPage({ id: "1", title, text: `${title}\n#publish` }), "p")];
    const [slugged] = assignSlugs(pages, { slug: "encoded-title" });
    expect(slugged?.slug).toBe(expected);
  });

  it("falls back to the page id when nothing URL-safe is left", () => {
    const pages = [normalizePage(rawPage({ id: "pg1", title: "..", text: "..\n#publish" }), "p")];
    const [slugged] = assignSlugs(pages, { slug: "encoded-title" });
    expect(slugged?.slug).toBe("pg1");
  });

  it("warns when normalization rewrites a slug, but not for ordinary titles", () => {
    const warnings: string[] = [];
    assignSlugs(
      [
        normalizePage(rawPage({ id: "1", title: "100%達成", text: "x\n#publish" }), "p"),
        normalizePage(rawPage({ id: "2", title: "a b", text: "x\n#publish" }), "p"),
      ],
      { slug: "encoded-title" },
      (m) => warnings.push(m),
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("100_達成");
  });

  it("computes backlinks and slug-based link graph in one pass", () => {
    const pages = [
      normalizePage(rawPage({ id: "1", title: "A", text: "A\n#publish\nsee [B]" }), "p"),
      normalizePage(rawPage({ id: "2", title: "B", text: "B\n#publish" }), "p"),
    ];
    const slugged = assignSlugs(pages, { slug: "encoded-title" });
    const { pages: withBacklinks, linkGraph } = resolveLinkData(slugged);

    const b = withBacklinks.find((p) => p.title === "B");
    expect(b?.backlinks).toEqual(["A"]);

    const aSlug = slugged.find((p) => p.title === "A")?.slug;
    const bSlug = slugged.find((p) => p.title === "B")?.slug;
    expect(aSlug).toBeDefined();
    expect(bSlug).toBeDefined();
    if (aSlug && bSlug) expect(linkGraph[aSlug]).toEqual([bSlug]);
  });

  it("skips links to unpublished pages in both backlinks and link graph", () => {
    const pages = [
      normalizePage(rawPage({ id: "1", title: "A", text: "A\n#publish\nsee [Ghost]" }), "p"),
    ];
    const slugged = assignSlugs(pages, { slug: "encoded-title" });
    const { pages: out, linkGraph } = resolveLinkData(slugged);
    expect(out[0]?.backlinks).toEqual([]);
    expect(linkGraph[out[0]!.slug]).toEqual([]);
  });
});

describe("assignSlugs collision handling", () => {
  const routing = {
    slug: "metadata-or-encoded-title",
    reservedSlugs: [],
  } satisfies CosenseSiteConfig["routing"];
  const mk = (id: string, title: string, createdAt: string) => ({
    ...normalizePage(rawPage({ id, title, text: `${title}\nbody` }), "p"),
    createdAt,
  });

  it("suffixes the newer page deterministically regardless of input order", () => {
    // "Foo Bar" and "Foo_Bar" collide (spaces become underscores). The input
    // order follows the list API's updated-desc, which changes on every edit —
    // suffix assignment must not, or the two public URLs silently swap.
    const older = mk("a", "Foo Bar", "2020-01-01T00:00:00.000Z");
    const newer = mk("b", "Foo_Bar", "2021-01-01T00:00:00.000Z");
    for (const input of [
      [older, newer],
      [newer, older],
    ]) {
      const byId = Object.fromEntries(assignSlugs(input, routing).map((p) => [p.id, p.slug]));
      expect(byId.a).toBe("Foo_Bar");
      expect(byId.b).toBe("Foo_Bar-2");
    }
  });

  it("reports collisions through onWarn", () => {
    const warnings: string[] = [];
    assignSlugs(
      [
        mk("a", "Foo Bar", "2020-01-01T00:00:00.000Z"),
        mk("b", "Foo_Bar", "2021-01-01T00:00:00.000Z"),
      ],
      routing,
      (m) => warnings.push(m),
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("slug collision");
    expect(warnings[0]).toContain("Foo_Bar-2");
  });

  it("detects collisions between titles that differ only by stray slashes", () => {
    // "foo", "foo/" and "/foo" used to get distinct slugs that Astro then wrote
    // to the same path, silently dropping two of the pages.
    const out = assignSlugs(
      [
        mk("a", "foo", "2020-01-01T00:00:00.000Z"),
        mk("b", "foo/", "2021-01-01T00:00:00.000Z"),
        mk("c", "/foo", "2022-01-01T00:00:00.000Z"),
      ],
      routing,
    );
    expect(out.map((p) => p.slug)).toEqual(["foo", "foo-2", "foo-3"]);
  });

  it("suffixes a page whose slug would take a reserved theme route", () => {
    const warnings: string[] = [];
    const routingWithReserved = {
      slug: "metadata-or-encoded-title",
      reservedSlugs: ["posts", "tags"],
    } satisfies CosenseSiteConfig["routing"];
    const out = assignSlugs(
      [mk("a", "posts", "2020-01-01T00:00:00.000Z")],
      routingWithReserved,
      (m) => warnings.push(m),
    );
    expect(out[0]?.slug).toBe("posts-2");
    expect(warnings[0]).toContain("reserved theme route");
  });

  it("leaves slugs untouched when no slugs are reserved", () => {
    const out = assignSlugs([mk("a", "posts", "2020-01-01T00:00:00.000Z")], routing);
    expect(out[0]?.slug).toBe("posts");
  });
});

describe("dedupeRefs", () => {
  const ref = (id: string, updated: number) => ({
    id,
    title: id.toUpperCase(),
    updated,
    sourceUrl: `https://scrapbox.io/p/${id}`,
  });

  it("collapses duplicate ids, keeping the newest updated", () => {
    const out = dedupeRefs([ref("a", 100), ref("b", 50), ref("a", 200)]);
    expect(out.map((r) => r.id)).toEqual(["a", "b"]);
    expect(out.find((r) => r.id === "a")?.updated).toBe(200);
  });

  it("preserves first-seen order and leaves unique lists unchanged", () => {
    const input = [ref("x", 3), ref("y", 2), ref("z", 1)];
    expect(dedupeRefs(input).map((r) => r.id)).toEqual(["x", "y", "z"]);
  });
});

describe("buildIntermediate", () => {
  it("collects a warning the source raises from list() into data.warnings", async () => {
    // A source that degraded its list (e.g. Cosense down → cache) reports it
    // through onWarn; the build must carry it to doctor and the build report.
    const raw = rawPage({ id: "a", title: "A", text: "A\n#publish" });
    const base = stubSource([raw]);
    const source: SiteSource = {
      ...base,
      async list(opts) {
        opts?.onWarn?.("list degraded");
        return base.list(opts);
      },
    };
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source });
    expect(data.warnings).toContain("list degraded");
    expect(data.pages.map((p) => p.title)).toEqual(["A"]);
  });

  it("keeps a stable slug when list() returns a duplicate ref (pagination race)", async () => {
    // A page edited mid-fetch can appear in two list windows; without dedupe it
    // would be fetched twice and collapse to a single collision-suffixed slug
    // ("A-2"), deleting the canonical "/A".
    const raw = rawPage({ id: "a", title: "A", text: "A\n#publish" });
    const dupRef = { id: "a", title: "A", updated: raw.updated, sourceUrl: raw.sourceUrl };
    const source: SiteSource = {
      name: "dup",
      normalize: (r) => normalizePage(r, "p"),
      async list() {
        return [dupRef, dupRef];
      },
      async fetch() {
        return raw;
      },
    };
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source });
    expect(data.pages.map((p) => p.slug)).toEqual(["A"]);
    expect(data.warnings.join(" ")).not.toMatch(/collision/i);
  });

  it("never picks a favicon from an unpublished page", async () => {
    // The fallback used to scan the raw source list (publish filter not yet
    // applied), so a #draft page's image could become the public favicon.
    const raws = [
      rawPage({ id: "a", title: "Public", text: "Public\n#publish" }),
      {
        ...rawPage({ id: "b", title: "Secret", text: "Secret\n#draft" }),
        image: "https://i.example/secret.png",
      },
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    expect(data.site.icon).toBeUndefined();
  });

  it("picks the favicon fallback deterministically (title order)", async () => {
    const raws = [
      {
        ...rawPage({ id: "z", title: "Zeta", text: "Zeta\n#publish" }),
        image: "https://i.example/z.png",
      },
      {
        ...rawPage({ id: "a", title: "Alpha", text: "Alpha\n#publish" }),
        image: "https://i.example/a.png",
      },
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    // Input order is Zeta-first (the list API's updated-desc); the pick must
    // not depend on it.
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    expect(data.site.icon).toBe("https://i.example/a.png");
  });

  it("uses an explicit `.site` favicon URL over the auto-pick", async () => {
    const siteYaml = [".site", "code:site.yaml", " favicon: https://cdn.example/logo.png"].join(
      "\n",
    );
    const raws = [
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      {
        ...rawPage({ id: "a", title: "Alpha", text: "Alpha\n#publish" }),
        image: "https://i/a.png",
      },
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    expect(data.site.icon).toBe("https://cdn.example/logo.png");
  });

  it("resolves a `.site` favicon page title to that page's image", async () => {
    const siteYaml = [".site", "code:site.yaml", " favicon: Logo"].join("\n");
    const raws = [
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      {
        ...rawPage({ id: "a", title: "Alpha", text: "Alpha\n#publish" }),
        image: "https://i/a.png",
      },
      {
        ...rawPage({ id: "l", title: "Logo", text: "Logo\n#publish" }),
        image: "https://i/logo.png",
      },
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    // Logo wins despite Alpha sorting first in the auto-pick fallback.
    expect(data.site.icon).toBe("https://i/logo.png");
  });

  it("resolves a `.site` favicon page title case-insensitively", async () => {
    // Cosense resolves titles case-insensitively, so `favicon: logo` must find
    // the page "Logo" instead of silently falling through to the auto-pick.
    const siteYaml = [".site", "code:site.yaml", " favicon: logo"].join("\n");
    const raws = [
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      {
        ...rawPage({ id: "l", title: "Logo", text: "Logo\n#publish" }),
        image: "https://i/logo.png",
      },
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    expect(data.site.icon).toBe("https://i/logo.png");
  });

  it("consumes a case-variant `.site` page title instead of publishing it", async () => {
    // siteConfig.page defaults to ".site"; a page titled ".Site" must still be
    // read as config and excluded from the published set, not leaked as a page.
    const siteYaml = [".Site", "code:site.yaml", " favicon: https://cdn/x.png"].join("\n");
    const raws = [
      rawPage({ id: "s", title: ".Site", text: siteYaml }),
      rawPage({ id: "a", title: "Alpha", text: "Alpha\n#publish" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    expect(data.pages.map((p) => p.title)).toEqual(["Alpha"]);
    expect(data.site.icon).toBe("https://cdn/x.png");
  });

  it("never lets a non-URL favicon string reach the icon as a raw href", async () => {
    // A `javascript:` value is read as a page title, not a URL — no such page
    // exists, so it falls through to the auto-pick and never appears verbatim.
    const siteYaml = [".site", "code:site.yaml", " favicon: 'javascript:alert(1)'"].join("\n");
    const raws = [
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      {
        ...rawPage({ id: "a", title: "Alpha", text: "Alpha\n#publish" }),
        image: "https://i/a.png",
      },
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    expect(data.site.icon).toBe("https://i/a.png");
    expect(data.warnings.join(" ")).toMatch(/favicon/);
  });

  it("uses the source's project icon as the default favicon", async () => {
    const raws = [
      {
        ...rawPage({ id: "a", title: "Alpha", text: "Alpha\n#publish" }),
        image: "https://i/a.png",
      },
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({
      config,
      source: stubSource(raws, { siteIcon: "https://scrapbox.io/api/projects/p/icon" }),
    });
    // Project icon wins over the alphabetical page-image fallback.
    expect(data.site.icon).toBe("https://scrapbox.io/api/projects/p/icon");
  });

  it("prefers an explicit `.site` favicon over the source project icon", async () => {
    const siteYaml = [".site", "code:site.yaml", " favicon: https://cdn.example/logo.png"].join(
      "\n",
    );
    const raws = [
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "a", title: "Alpha", text: "Alpha\n#publish" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({
      config,
      source: stubSource(raws, { siteIcon: "https://scrapbox.io/icon.png" }),
    });
    expect(data.site.icon).toBe("https://cdn.example/logo.png");
  });

  it("runs the full pipeline with an injected source", async () => {
    const raws = [
      rawPage({ id: "a", title: "Home", text: "Home\n#publish\nhello [Sub]", links: ["Sub"] }),
      rawPage({ id: "b", title: "Sub", text: "Sub\n#publish\nbody" }),
      rawPage({ id: "c", title: "Hidden", text: "Hidden\nno publish" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });

    expect(data.schemaVersion).toBe("1");
    expect(data.pages.map((p) => p.title).sort()).toEqual(["Home", "Sub"]);
    expect(data.excluded.map((e) => e.title)).toContain("Hidden");

    const home = data.pages.find((p) => p.title === "Home");
    const sub = data.pages.find((p) => p.title === "Sub");
    expect(home && sub).toBeTruthy();
    if (home && sub) {
      expect(sub.backlinks).toEqual(["Home"]);
      expect(data.linkGraph[home.slug]).toEqual([sub.slug]);
    }
  });

  it("skips pages whose fetch returns null and records source warnings", async () => {
    // One page vanished upstream between list and fetch — the build must keep
    // going with the remaining pages instead of failing wholesale.
    const raws = [
      rawPage({ id: "a", title: "A", text: "A\n#publish" }),
      rawPage({ id: "b", title: "B", text: "B\n#publish" }),
    ];
    const base = stubSource(raws);
    const source: SiteSource = {
      ...base,
      async fetch(ref, opts) {
        if (ref.id === "b") {
          opts?.onWarn?.('page "B" disappeared between list and fetch (404); skipped');
          return null;
        }
        return base.fetch(ref, opts);
      },
    };
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source });
    expect(data.pages.map((p) => p.title)).toEqual(["A"]);
    expect(data.warnings.some((w) => w.includes('"B"'))).toBe(true);
  });

  it("still fetches every page when concurrency is NaN", async () => {
    // A bad --concurrency parsed to NaN once made the fetch loop never advance,
    // silently returning zero pages. Guard against that regression.
    const raws = [
      rawPage({ id: "a", title: "A", text: "A\n#publish" }),
      rawPage({ id: "b", title: "B", text: "B\n#publish" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({
      config,
      source: stubSource(raws),
      concurrency: Number.NaN,
    });
    expect(data.pages.map((p) => p.title).sort()).toEqual(["A", "B"]);
  });

  it("falls back to an empty SiteStructure when no site-config page exists", async () => {
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({
      config,
      source: stubSource([rawPage({ id: "a", title: "A", text: "A\n#publish" })]),
    });
    expect(data.structure.nav).toEqual([]);
    expect(data.structure.home).toBeUndefined();
    expect(data.warnings).toEqual([]);
  });

  it("parses .site YAML into IntermediateData.structure and excludes the page", async () => {
    const siteYaml = [
      ".site",
      "code:site.yaml",
      " home:",
      '   page: "Home"',
      " nav:",
      "   - { label: 'About', page: 'About' }",
      " posts:",
      "   tag: 'post'",
      "   limit: 5",
    ].join("\n");
    const raws = [
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "a", title: "Home", text: "Home\n#publish" }),
      rawPage({ id: "b", title: "About", text: "About\n#publish" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });

    expect(data.pages.map((p) => p.title).sort()).toEqual(["About", "Home"]);
    expect(data.excluded.find((e) => e.title === ".site")?.reason).toBe("site-config page");
    expect(data.structure.home?.page).toBe("Home");
    expect(data.structure.nav).toEqual([{ label: "About", page: "About" }]);
    expect(data.structure.posts?.tag).toBe("post");
    expect(data.structure.posts?.limit).toBe(5);
  });

  it("captures parse errors as warnings instead of aborting the build", async () => {
    const bad = [".site", "code:site.yaml", " nav: [ - { label: oops"].join("\n");
    const raws = [
      rawPage({ id: "s", title: ".site", text: bad }),
      rawPage({ id: "a", title: "A", text: "A\n#publish" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });

    expect(data.pages.map((p) => p.title)).toEqual(["A"]);
    expect(data.structure.nav).toEqual([]);
    expect(data.warnings.join(" ")).toMatch(/site\.yaml/);
  });

  it("resolves page templates from tag and .site YAML mapping", async () => {
    const siteYaml = [".site", "code:site.yaml", " templates:", '   "Welcome": landing'].join("\n");
    const raws = [
      rawPage({ id: "s", title: ".site", text: siteYaml }),
      rawPage({ id: "h", title: "Welcome", text: "Welcome\n#publish" }),
      rawPage({ id: "a", title: "About", text: "About\n#publish\n#template/profile" }),
      rawPage({ id: "b", title: "Notes", text: "Notes\n#publish" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    const by = (t: string) => data.pages.find((p) => p.title === t)?.template;
    expect(by("Welcome")).toBe("landing"); // from YAML
    expect(by("About")).toBe("profile"); // from tag (beats YAML)
    expect(by("Notes")).toBe("page"); // default
  });

  it("surfaces drafts (flagged) only when previewDrafts is set", async () => {
    const raws = [
      rawPage({ id: "a", title: "Live", text: "Live\n#publish" }),
      rawPage({ id: "b", title: "WIP", text: "WIP\n#draft" }),
      rawPage({ id: "c", title: "Untagged", text: "Untagged\nno tags" }),
    ];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });

    const normal = await buildIntermediate({ config, source: stubSource(raws) });
    expect(normal.pages.map((p) => p.title)).toEqual(["Live"]);

    const preview = await buildIntermediate({
      config,
      source: stubSource(raws),
      previewDrafts: true,
    });
    expect(preview.pages.map((p) => p.title).sort()).toEqual(["Live", "Untagged", "WIP"]);
    // Surfaced drafts are flagged; the published page is not.
    expect(preview.pages.find((p) => p.title === "Live")?.draft).toBeUndefined();
    expect(preview.pages.find((p) => p.title === "WIP")?.draft).toBe(true);
    // They still appear in `excluded` for doctor.
    expect(preview.excluded.map((e) => e.title).sort()).toEqual(["Untagged", "WIP"]);
  });

  it("respects siteConfig.page set to null (feature disabled)", async () => {
    const raws = [rawPage({ id: "s", title: ".site", text: ".site\ncode:site.yaml\n nav: []" })];
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
      siteConfig: { page: null },
      publish: { default: "all" },
    });
    const data = await buildIntermediate({ config, source: stubSource(raws) });
    // With siteConfig disabled, .site is treated like any other page.
    expect(data.pages.map((p) => p.title)).toEqual([".site"]);
    expect(data.structure.nav).toEqual([]);
  });
});
