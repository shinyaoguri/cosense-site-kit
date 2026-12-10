import { describe, expect, it } from "vitest";
import {
  groupByTag,
  hasTag,
  hidesDates,
  isHiddenTag,
  isPublicTag,
  NO_DATE_TAG,
  tagSlug,
} from "../src/tags";

describe("isHiddenTag", () => {
  it("hides control tags", () => {
    expect(isHiddenTag("publish")).toBe(true);
    expect(isHiddenTag("draft")).toBe(true);
  });

  it("hides namespaced date-metadata tags", () => {
    expect(isHiddenTag("published/2026-05-20")).toBe(true);
    expect(isHiddenTag("updated/2026-05-20")).toBe(true);
  });

  it("does not hide ordinary categories", () => {
    expect(isHiddenTag("diary")).toBe(false);
    expect(isHiddenTag("lab/news")).toBe(false);
  });

  it("hides case-variant control tags (Cosense collapses case)", () => {
    expect(isHiddenTag("Publish")).toBe(true);
    expect(isHiddenTag("Draft")).toBe(true);
    expect(isHiddenTag("Published/2026-05-20")).toBe(true);
    expect(isPublicTag("Publish")).toBe(false);
  });
});

describe("hasTag", () => {
  it("matches case-insensitively", () => {
    expect(hasTag(["publish", "Blog"], "blog")).toBe(true);
    expect(hasTag(["publish", "blog"], "Blog")).toBe(true);
    expect(hasTag(["publish"], "blog")).toBe(false);
  });
});

describe("isPublicTag", () => {
  it("treats bare categories as public chips", () => {
    expect(isPublicTag("diary")).toBe(true);
  });

  it("excludes control and namespaced tags from chips", () => {
    expect(isPublicTag("publish")).toBe(false);
    expect(isPublicTag("published/2026-05-20")).toBe(false);
    expect(isPublicTag("template/profile")).toBe(false);
  });

  it("keeps tags that cannot be a /tags/<name> URL as plain text (#187)", () => {
    // Each of these either fails the Astro build or yields a page the link 404s on.
    for (const tag of [".", "..", "%2e%2e", ".net", "100%", "a\\b", "a?b", "a#b"]) {
      expect(isPublicTag(tag)).toBe(false);
    }
    expect(isPublicTag("日記")).toBe(true);
    expect(isPublicTag("C++")).toBe(true);
  });
});

describe("hidesDates / #no-date", () => {
  it("is a hidden, non-public control tag (no chip, not a category)", () => {
    expect(isHiddenTag(NO_DATE_TAG)).toBe(true);
    expect(isPublicTag(NO_DATE_TAG)).toBe(false);
  });

  it("reports whether a page opts out of showing its dates", () => {
    expect(hidesDates([NO_DATE_TAG])).toBe(true);
    expect(hidesDates(["publish", "diary", NO_DATE_TAG])).toBe(true);
    expect(hidesDates(["publish", "diary"])).toBe(false);
    expect(hidesDates([])).toBe(false);
  });
});

describe("tagSlug", () => {
  it("lower-cases the tag so case variants share one /tags/<slug> URL (#232)", () => {
    expect(tagSlug("Post")).toBe("post");
    expect(tagSlug("post")).toBe("post");
    expect(tagSlug("TypeScript")).toBe("typescript");
    expect(tagSlug("日記")).toBe("日記");
  });
});

describe("groupByTag", () => {
  type Item = { id: string; tags: string[] };
  const group = (items: Item[]) =>
    groupByTag(items, (i) => i.tags).map((g) => ({
      slug: g.slug,
      label: g.label,
      ids: g.items.map((i) => i.id),
    }));

  it("bundles case-variant tags into one group (#232)", () => {
    expect(
      group([
        { id: "a", tags: ["post"] },
        { id: "b", tags: ["Post"] },
        { id: "c", tags: ["post"] },
      ]),
    ).toEqual([{ slug: "post", label: "post", ids: ["a", "b", "c"] }]);
  });

  it("counts an item once even when it carries several case variants", () => {
    expect(group([{ id: "a", tags: ["post", "Post", "POST"] }])).toEqual([
      { slug: "post", label: "post", ids: ["a"] },
    ]);
  });

  it("labels a group with its most used spelling", () => {
    expect(
      group([
        { id: "a", tags: ["typescript"] },
        { id: "b", tags: ["TypeScript"] },
        { id: "c", tags: ["TypeScript"] },
      ])[0]?.label,
    ).toBe("TypeScript");
  });

  it("breaks a tie in spelling counts by first appearance", () => {
    expect(
      group([
        { id: "a", tags: ["Post"] },
        { id: "b", tags: ["post"] },
      ])[0]?.label,
    ).toBe("Post");
  });

  it("skips control tags and tags that cannot be a URL segment", () => {
    expect(
      group([{ id: "a", tags: ["publish", "Draft", "template/profile", "100%", "diary"] }]),
    ).toEqual([{ slug: "diary", label: "diary", ids: ["a"] }]);
  });

  it("keeps groups and their items in input order", () => {
    expect(
      group([
        { id: "a", tags: ["b-tag"] },
        { id: "b", tags: ["a-tag", "B-Tag"] },
        { id: "c", tags: ["A-TAG"] },
      ]),
    ).toEqual([
      { slug: "b-tag", label: "b-tag", ids: ["a", "b"] },
      { slug: "a-tag", label: "a-tag", ids: ["b", "c"] },
    ]);
  });

  it("returns no groups for items without public tags", () => {
    expect(
      group([
        { id: "a", tags: ["publish"] },
        { id: "b", tags: [] },
      ]),
    ).toEqual([]);
  });
});
