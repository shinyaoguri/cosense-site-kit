import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CosenseSiteConfig } from "./config";
import { normalizeKey } from "./keys";
import { parseSitePage, SiteConfigParseError } from "./parse/site-config";
import {
  createBaseline,
  describeLosses,
  findUnexplainedLosses,
  readBaseline,
  writeBaseline,
} from "./publish/baseline";
import { applyPublishRules } from "./publish/filter";
import { resolveLinkData } from "./resolve/backlinks";
import { assignDates } from "./resolve/dates";
import { buildTitleToSlug, resolveInternalLinks } from "./resolve/links";
import { assignSlugs } from "./resolve/slug";
import { assignTemplates } from "./resolve/template";
import {
  type CosenseSitePage,
  type IntermediateData,
  intermediateDataSchema,
} from "./schema/v1/page";
import { emptySiteStructure, type SiteStructure } from "./schema/v1/site-structure";
import { type CosenseSourceOptions, createCosenseSource } from "./source/cosense";
import type { SiteSource, SourcePageRaw, SourcePageRef } from "./source/types";
import { sanitizeConcurrency } from "./util/concurrency";

export interface BuildIntermediateOptions {
  config: CosenseSiteConfig;
  cacheDir?: string;
  force?: boolean;
  signal?: AbortSignal;
  /** Override the source. Useful for tests. */
  source?: SiteSource;
  /** Notifier for progress; optional. */
  onProgress?: (event: ProgressEvent) => void;
  /** Concurrency for fetching individual pages. Default 4. */
  concurrency?: number;
  /**
   * Include pages that the publish rules would exclude (drafts, not-yet-
   * published), marked `draft: true`, so they're viewable in a local preview.
   * Set only by the dev server — never in a production build, so drafts can't
   * leak. They still appear in `excluded` for doctor.
   */
  previewDrafts?: boolean;
  /**
   * Compare with what the last successful fetch published, and fail when pages
   * or the `.site` settings disappeared without the author's doing (#261).
   * - "check":  compare only (doctor, astro build).
   * - "record": compare, then make this run the new baseline (fetch).
   * - "accept": make this run the new baseline without comparing.
   * Omitted (dev server): neither.
   */
  lossGuard?: LossGuard;
}

export type LossGuard = "check" | "record" | "accept";

const DEFAULT_CACHE_DIR = ".cosense-cache";

export type ProgressEvent =
  | { kind: "list"; total: number }
  | { kind: "fetch"; current: number; total: number; title: string }
  | { kind: "normalize"; total: number }
  | { kind: "publish"; kept: number; excluded: number }
  | { kind: "site-config"; found: boolean; warnings: string[]; error?: string }
  | { kind: "warn"; message: string };

// Collapse refs sharing an id to one entry, keeping the newest `updated`.
// Insertion order is preserved (first-seen position), so a stable list stays
// stable. Exported for tests.
export function dedupeRefs(refs: SourcePageRef[]): SourcePageRef[] {
  const byId = new Map<string, SourcePageRef>();
  for (const ref of refs) {
    const existing = byId.get(ref.id);
    if (!existing || ref.updated > existing.updated) byId.set(ref.id, ref);
  }
  return [...byId.values()];
}

export async function buildIntermediate(opts: BuildIntermediateOptions): Promise<IntermediateData> {
  const { config, signal } = opts;
  const source = opts.source ?? defaultSource(config, opts);
  // A non-positive or non-finite concurrency (e.g. a bad flag that parsed to
  // NaN) would make `i += concurrency` below never advance, silently yielding
  // zero pages. Fall back to the default rather than hang/empty.
  const concurrency = sanitizeConcurrency(opts.concurrency, 4);

  // Degraded-mode and data-quality notes (list or pages served from the cache
  // while the source is down, pages deleted mid-build, slug collisions).
  // Collected into data.warnings so doctor surfaces them.
  const pipelineWarnings: string[] = [];
  const onWarn = (message: string) => {
    pipelineWarnings.push(message);
    opts.onProgress?.({ kind: "warn", message });
  };

  // Dedupe by id before anything downstream: Cosense's list API paginates over
  // an updated-desc window, so a page edited mid-fetch can appear in two windows.
  // A duplicate would otherwise be fetched twice and — because assignSlugs keys
  // its output Map by id — collapse to a single collision-suffixed slug (`A-2`),
  // deleting the canonical `/A`. Keep the newest `updated` per id.
  const refs = dedupeRefs(await source.list({ signal, onWarn }));
  opts.onProgress?.({ kind: "list", total: refs.length });

  const raws: SourcePageRaw[] = [];
  let done = 0;
  for (let i = 0; i < refs.length; i += concurrency) {
    const batch = refs.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async (ref) => {
        const raw = await source.fetch(ref, { signal, onWarn });
        done++;
        opts.onProgress?.({
          kind: "fetch",
          current: done,
          total: refs.length,
          title: ref.title,
        });
        return raw;
      }),
    );
    // null = the page vanished upstream (already warned); skip it.
    raws.push(...results.filter((r): r is SourcePageRaw => r !== null));
  }

  // The source owns normalization (Scrapbox parsing for Cosense), so the
  // pipeline no longer imports source-specific parse code.
  const normalized = raws.map((raw) => source.normalize(raw, { onWarn }));
  opts.onProgress?.({ kind: "normalize", total: normalized.length });

  // Separate the site-config page (if any) before the publish filter. It is
  // meta-data, never rendered as a route, and must not be dropped just because
  // it lacks a #publish tag.
  const { structure, warnings, sitePageTitle, parsed, error } = extractStructure(
    normalized,
    config.siteConfig.page,
    opts.onProgress,
  );
  const remainingPages = sitePageTitle
    ? normalized.filter((p) => p.title !== sitePageTitle)
    : normalized;

  const { kept, excluded } = applyPublishRules(remainingPages, config.publish);
  if (sitePageTitle && normalized.some((p) => p.title === sitePageTitle)) {
    excluded.push({ title: sitePageTitle, reason: "site-config page" });
  }
  opts.onProgress?.({ kind: "publish", kept: kept.length, excluded: excluded.length });

  const cacheDir = opts.cacheDir ?? DEFAULT_CACHE_DIR;
  const baseline = createBaseline(config, kept, parsed);
  if (opts.lossGuard === "check" || opts.lossGuard === "record") {
    const previous = await readBaseline(cacheDir);
    const losses = previous && findUnexplainedLosses(previous, baseline, normalized);
    if (losses && (losses.siteConfig || losses.pages.length > 0)) {
      throw new Error(describeLosses(losses, config.siteConfig.page, error));
    }
  }

  // Dev preview: also render the tag-excluded pages (drafts / not-yet-published),
  // flagged so the theme can badge them. They stay listed in `excluded` too.
  const draftPages = opts.previewDrafts
    ? remainingPages.filter((p) => !kept.includes(p)).map((p) => ({ ...p, draft: true }))
    : [];
  const published = draftPages.length > 0 ? [...kept, ...draftPages] : kept;

  const slugged = assignSlugs(published, config.routing, onWarn);

  const titleToSlug = buildTitleToSlug(slugged);
  const linked = resolveInternalLinks(slugged, titleToSlug);
  const { pages: withBacklinks, linkGraph } = resolveLinkData(linked, titleToSlug);
  const withTemplates = assignTemplates(withBacklinks, structure);
  const { pages: withDates, warnings: dateWarnings } = assignDates(withTemplates);
  for (const w of dateWarnings) opts.onProgress?.({ kind: "warn", message: w });

  // The source's own icon (e.g. the Cosense project image) is the default
  // favicon when `.site` declares none. Best-effort: skipped if unavailable.
  const sourceIcon = (await source.siteIcon?.({ signal, onWarn })) ?? undefined;

  const data: IntermediateData = {
    schemaVersion: "1",
    generatedAt: new Date().toISOString(),
    site: {
      ...config.site,
      icon: pickFavicon(withDates, {
        favicon: structure.favicon,
        sourceIcon,
        homePage: structure.home?.page,
        onWarn,
      }),
    },
    pages: withDates,
    excluded,
    linkGraph,
    structure,
    warnings: [...pipelineWarnings, ...warnings, ...dateWarnings],
  };

  const result = intermediateDataSchema.parse(data);
  // Last, so a run that fails anywhere above leaves the old baseline in place.
  if (opts.lossGuard === "record" || opts.lossGuard === "accept") {
    await writeBaseline(cacheDir, baseline);
  }
  return result;
}

// Favicon precedence:
//   1. `.site` `favicon:` — an explicit author choice, set from the browser.
//      An http(s) URL is used directly; anything else is read as a Cosense page
//      title and resolves to that page's image. A non-URL string therefore can
//      only ever produce a Cosense-hosted image, so a `javascript:`/`data:`
//      value can't slip through to the `href`.
//   2. the source's own icon (the Cosense project image) — the Scrapbox-native
//      default, predictable because it's a deliberate project setting.
//   3. the configured home page's image.
//   4. the first published page (title order) that has an image.
// Candidates for 3 and 4 are restricted to *published* pages — using the raw
// source list would leak a draft/private page's image onto the public site —
// and the fallback scans in title order, which is stable across builds (the
// source list is updated-desc, so it reshuffles on every edit).
function pickFavicon(
  pages: ReadonlyArray<{ title: string; image?: string | null }>,
  opts: {
    favicon?: string | undefined;
    sourceIcon?: string | undefined;
    homePage?: string | undefined;
    onWarn?: (message: string) => void;
  },
): string | undefined {
  const { favicon, sourceIcon, homePage, onWarn } = opts;
  if (favicon) {
    if (/^https?:\/\//i.test(favicon)) return favicon;
    // `favicon:` names a Cosense page title — match it the same case-insensitive
    // way Cosense resolves titles, so `favicon: logo` finds the page "Logo".
    const faviconKey = normalizeKey(favicon);
    const named = pages.find((p) => normalizeKey(p.title) === faviconKey);
    if (named?.image) return named.image;
    // Explicit but unresolvable: warn and fall through to the auto-pick so the
    // site still gets a sensible icon rather than silently none.
    onWarn?.(
      `favicon: "${favicon}" is not an http(s) URL and no published page with that title has an image; falling back to the auto-picked favicon`,
    );
  }
  if (sourceIcon) return sourceIcon;
  if (homePage) {
    const homeKey = normalizeKey(homePage);
    const home = pages.find((p) => normalizeKey(p.title) === homeKey);
    if (home?.image) return home.image;
  }
  const fallback = [...pages].sort((a, b) => a.title.localeCompare(b.title)).find((p) => p.image);
  return fallback?.image ?? undefined;
}

function extractStructure(
  normalized: CosenseSitePage[],
  sitePage: string | null,
  onProgress: BuildIntermediateOptions["onProgress"],
): {
  structure: SiteStructure;
  warnings: string[];
  sitePageTitle: string | null;
  /** Whether a site.yaml was found and parsed (false → structure is empty). */
  parsed: boolean;
  error?: string;
} {
  if (!sitePage) {
    return { structure: emptySiteStructure(), warnings: [], sitePageTitle: null, parsed: false };
  }
  // Match the `.site` page title case-insensitively (Cosense treats titles that
  // way). Downstream exclusion filters compare against sitePageTitle with `===`,
  // so return the page's *actual* title when found — otherwise a case-variant
  // config page would leak into the published set instead of being consumed.
  const sitePageKey = normalizeKey(sitePage);
  const page = normalized.find((p) => normalizeKey(p.title) === sitePageKey);
  if (!page) {
    onProgress?.({ kind: "site-config", found: false, warnings: [] });
    return {
      structure: emptySiteStructure(),
      warnings: [],
      sitePageTitle: sitePage,
      parsed: false,
    };
  }
  try {
    const result = parseSitePage(page);
    const structure = result?.structure ?? emptySiteStructure();
    const warnings = result?.warnings ?? [];
    onProgress?.({ kind: "site-config", found: result !== null, warnings });
    for (const w of warnings) onProgress?.({ kind: "warn", message: w });
    return { structure, warnings, sitePageTitle: page.title, parsed: result !== null };
  } catch (err) {
    if (err instanceof SiteConfigParseError) {
      const message = err.message;
      // Emit a site-config event (not just a warn) so doctor can fail its
      // pre-publish gate — a broken .site silently falls back to empty structure.
      onProgress?.({ kind: "site-config", found: false, warnings: [message], error: message });
      onProgress?.({ kind: "warn", message });
      return {
        structure: emptySiteStructure(),
        warnings: [message],
        sitePageTitle: page.title,
        parsed: false,
        error: message,
      };
    }
    throw err;
  }
}

function defaultSource(config: CosenseSiteConfig, opts: BuildIntermediateOptions): SiteSource {
  const sourceOpts: CosenseSourceOptions = {
    project: config.source.project,
    cacheDir: opts.cacheDir ?? DEFAULT_CACHE_DIR,
    force: opts.force,
  };
  return createCosenseSource(sourceOpts);
}

export async function writeIntermediate(data: IntermediateData, outFile: string): Promise<void> {
  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(data, null, 2)}\n`);
}
