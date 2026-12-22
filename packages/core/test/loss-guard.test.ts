import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildIntermediate, defineCosenseSite, runDoctor } from "../src";
import type { LossGuard } from "../src/pipeline";
import { normalizePage } from "../src/source/cosense/normalize";
import type { SiteSource, SourcePageRaw } from "../src/source/types";

// #261: a build must not replace a working site with one that lost pages or its
// `.site` settings for a reason the author had nothing to do with.

type Page = { id: string; title: string; body: string; updated?: number };

const SITE: Page = {
  id: "s",
  title: ".site",
  body: "code:site.yaml\n nav:\n  - label: A\n    page: A\n home:\n  page: A",
};
const A: Page = { id: "a", title: "A", body: "#publish" };
const B: Page = { id: "b", title: "B", body: "#publish" };

const config = (publish = {}) =>
  defineCosenseSite({
    site: { title: "T", baseUrl: "https://e.com" },
    source: { type: "cosense", project: "p" },
    publish,
  });

function source(pages: Page[]): SiteSource {
  const raws = pages.map(
    (p): SourcePageRaw => ({
      id: p.id,
      title: p.title,
      updated: p.updated ?? 1_700_000_000,
      created: 1_600_000_000,
      text: `${p.title}\n${p.body}`,
      links: [],
      image: null,
      descriptions: [],
      sourceUrl: "https://e.com",
    }),
  );
  return {
    name: "stub",
    normalize: (raw) => normalizePage(raw, "p"),
    list: async () => raws,
    fetch: async (ref) => raws.find((r) => r.id === ref.id) ?? null,
  };
}

describe("loss guard", () => {
  let cacheDir: string;
  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "loss-guard-"));
  });
  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  const build = (pages: Page[], lossGuard: LossGuard | undefined = "record", cfg = config()) =>
    buildIntermediate({ config: cfg, cacheDir, lossGuard, source: source(pages) });

  it("builds without a baseline, and again when nothing changed", async () => {
    await build([SITE, A, B]);
    await expect(build([SITE, A, B])).resolves.toMatchObject({ pages: [{}, {}] });
  });

  it("fails when an unedited page is no longer publishable", async () => {
    await build([SITE, A, B]);
    // Same `updated`, but the text came back without its tag.
    await expect(build([SITE, A, { ...B, body: "" }])).rejects.toThrow(/「B」/);
  });

  it("accepts a page the author unpublished", async () => {
    await build([SITE, A, B]);
    const data = await build([SITE, A, { ...B, body: "", updated: 1_700_000_001 }]);
    expect(data.pages.map((p) => p.title)).toEqual(["A"]);
  });

  it("accepts a page the source no longer has", async () => {
    await build([SITE, A, B]);
    await expect(build([SITE, A])).resolves.toBeDefined();
  });

  it("fails when `.site` disappears", async () => {
    await build([SITE, A]);
    await expect(build([A])).rejects.toThrow(/「\.site」/);
  });

  it("fails when `.site` stops parsing, and says why", async () => {
    await build([SITE, A]);
    const broken = { ...SITE, body: "code:site.yaml\n nav: [", updated: 1_700_000_001 };
    await expect(build([broken, A])).rejects.toThrow(/site\.yaml/);
  });

  it("doesn't require a `.site` the site never had", async () => {
    await build([A]);
    await expect(build([A])).resolves.toBeDefined();
  });

  it("keeps the old baseline when a run was rejected", async () => {
    await build([SITE, A, B]);
    const before = await readFile(join(cacheDir, "published.json"), "utf8");
    await expect(build([A])).rejects.toThrow();
    await expect(build([A])).rejects.toThrow();
    expect(await readFile(join(cacheDir, "published.json"), "utf8")).toBe(before);
  });

  it("starts over when the publish settings changed", async () => {
    await build([SITE, A, B]);
    const data = await build([SITE, A, B], "record", config({ includeTags: ["other"] }));
    expect(data.pages).toEqual([]);
  });

  it("`accept` makes the current state the new baseline", async () => {
    await build([SITE, A, B]);
    await build([A], "accept");
    await expect(build([A])).resolves.toBeDefined();
  });

  it("`check` compares without recording; omitted does neither", async () => {
    await build([A], "check");
    await expect(readFile(join(cacheDir, "published.json"))).rejects.toThrow(/ENOENT/);
    await build([SITE, A]);
    await expect(build([A], "check")).rejects.toThrow(/「\.site」/);
    await expect(
      buildIntermediate({ config: config(), cacheDir, source: source([A]) }),
    ).resolves.toBeDefined();
  });

  it("treats an unreadable baseline as none", async () => {
    await writeFile(join(cacheDir, "published.json"), "{ truncated");
    await expect(build([A])).resolves.toBeDefined();
  });

  it("makes doctor fail too", async () => {
    await build([SITE, A]);
    const report = await runDoctor({ config: config(), cacheDir, source: source([A]) });
    expect(report.ok).toBe(false);
    expect(report.fatalError).toContain("「.site」");
  });
});
