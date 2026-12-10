// Tag classification used by themes when rendering inline tag nodes.
//
//   isHiddenTag  → omit entirely (publish/draft/...; framework control bits)
//   isPublicTag  → render as clickable chip linking to /tags/<name>
//   otherwise    → render as plain inline text (no chip), e.g. template/foo
//                  or a name that can't be a URL segment ("..", "100%")
//
// Cosense pages tend to carry a few control tags (#publish) and a few real
// categories (#diary). Themes want to keep the latter visible and clickable
// while hiding the former.
//
// Every match here is case-insensitive: Cosense collapses `#Publish`/`#publish`
// onto one tag, so a control tag written in any case must still be recognized
// (via normalizeKey, the same normalization core uses for links and titles).

import { isSafePathSegment, normalizeKey } from "@cosense-site-kit/core";

/** A page tagged `#no-date` renders without its publish/update dates. */
export const NO_DATE_TAG = "no-date";

const HIDDEN_CONTROL_TAGS = new Set(["publish", "draft", "private", "internal", NO_DATE_TAG]);

// Namespaced framework-metadata tags carry a value, not a category, so they
// should never render. #published/<date> and #updated/<date> set a page's
// display dates.
const HIDDEN_TAG_PREFIXES = ["published/", "updated/"];

export function isHiddenTag(name: string): boolean {
  const key = normalizeKey(name);
  return (
    HIDDEN_CONTROL_TAGS.has(key) || HIDDEN_TAG_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

// A public tag gets a /tags/<name> route, so its name must survive as a single
// URL segment: a namespaced "a/b", "..", "100%", "a?b" etc. would fail the
// build or 404. Such tags still render, just as plain text without a chip.
export function isPublicTag(name: string): boolean {
  return isSafePathSegment(name) && !HIDDEN_CONTROL_TAGS.has(normalizeKey(name));
}

/** Whether a page (by its tag list) opts out of showing publish/update dates. */
export function hidesDates(tags: string[]): boolean {
  return hasTag(tags, NO_DATE_TAG);
}

/**
 * Whether `tags` contains `tag`, compared case-insensitively (Cosense treats
 * `#Blog` and `#blog` as one tag). Use this instead of `tags.includes(tag)`
 * whenever matching an author-configured tag such as `.site` `posts.tag`.
 */
export function hasTag(tags: string[], tag: string): boolean {
  const key = normalizeKey(tag);
  return tags.some((t) => normalizeKey(t) === key);
}

/**
 * The `/tags/<slug>` URL segment for a tag. Cosense treats `#Post` and `#post`
 * as one tag, so every spelling must land on one page (#232): a raw-spelling
 * URL splits the list in two, and on a case-insensitive file system
 * (macOS's default) the two outputs overwrite each other. Build tag links as
 * `path(\`tags/${tagSlug(name)}\`)`.
 */
export function tagSlug(name: string): string {
  return normalizeKey(name);
}

/** One `/tags/<slug>` page: the items carrying the tag in any spelling. */
export interface TagGroup<T> {
  /** URL segment, from {@link tagSlug}. */
  slug: string;
  /** Display spelling: the most used one, ties going to the first seen. */
  label: string;
  /** Items carrying the tag, each once, in input order. */
  items: T[];
}

/**
 * Bundle items by public tag, ignoring case — the source for a `/tags/[tag]`
 * route and its sitemap entries. Tags failing {@link isPublicTag} are skipped.
 * Groups come out in order of first appearance; sort `items` beforehand to get
 * a presentation order.
 */
export function groupByTag<T>(items: T[], tagsOf: (item: T) => string[]): TagGroup<T>[] {
  const groups = new Map<string, { items: T[]; spellings: Map<string, number> }>();
  for (const item of items) {
    const seen = new Set<string>();
    for (const tag of tagsOf(item)) {
      if (!isPublicTag(tag)) continue;
      const slug = tagSlug(tag);
      let group = groups.get(slug);
      if (!group) {
        group = { items: [], spellings: new Map() };
        groups.set(slug, group);
      }
      group.spellings.set(tag, (group.spellings.get(tag) ?? 0) + 1);
      if (seen.has(slug)) continue;
      seen.add(slug);
      group.items.push(item);
    }
  }
  return Array.from(groups, ([slug, { items: grouped, spellings }]) => {
    // Map iteration is insertion order, so `>` keeps the first seen on a tie.
    let label = "";
    let best = 0;
    for (const [spelling, count] of spellings) {
      if (count > best) {
        label = spelling;
        best = count;
      }
    }
    return { slug, label, items: grouped };
  });
}
