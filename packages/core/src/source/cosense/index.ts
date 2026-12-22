import { isDotSegment } from "../../url";
import type { SiteSource, SourcePageRaw, SourcePageRef } from "../types";
import { CosenseApi, CosenseApiError, isTransientCosenseError } from "./api";
import { createPageCache, type PageCache } from "./cache";
import { normalizePage } from "./normalize";

export interface CosenseSourceOptions {
  project: string;
  /** Optional API customization. */
  api?: { baseUrl?: string; timeoutMs?: number; userAgent?: string };
  /** Where to persist incremental cache. Default: .cosense-cache */
  cacheDir?: string;
  /** If true, ignore cache and refetch all pages. */
  force?: boolean;
}

export function createCosenseSource(opts: CosenseSourceOptions): SiteSource & {
  cache: PageCache;
} {
  const api = new CosenseApi(opts.api);
  const cache = createPageCache(opts.cacheDir ?? ".cosense-cache");
  const project = opts.project;
  const force = opts.force ?? false;
  // Set when list() fell back to the cache because Cosense was unreachable.
  // fetch() then serves cached copies without calling the API: every request
  // would only run through its retries and fail the same way.
  let degraded = false;

  return {
    name: "cosense",
    cache,

    // Scrapbox body → intermediate model. Lives here (not in the pipeline) so
    // the Scrapbox parser stays contained in source/cosense/.
    normalize(raw: SourcePageRaw, opts) {
      return normalizePage(raw, project, opts);
    },

    async list({ signal, onWarn } = {}) {
      let refs: SourcePageRef[];
      try {
        refs = await listRefs(api, project, signal);
      } catch (err) {
        // A cancelled build must abort, never degrade. A 404 (no such project,
        // or private) or a malformed response is a misconfiguration the author
        // has to see, so only a failure that may clear up on its own degrades.
        if (signal?.aborted || !isTransientCosenseError(err)) throw err;
        const fallback = await listFromCache(cache);
        if (fallback === null) throw err;
        degraded = true;
        const msg = err instanceof Error ? err.message : String(err);
        onWarn?.(
          `Cosense に接続できないため（${msg}）、前回 Cosense から取得できた時点のキャッシュ（${fallback.length} ページ）でサイトを組み立てました。` +
            "それ以降に Cosense で加えた変更は反映されていません。Cosense が復旧したら、もう一度ビルドすると最新の内容になります。",
        );
        return fallback;
      }
      degraded = false;
      const last = (await cache.getLastList()) ?? [];
      if (await findUnlisted(api, project, last, refs, signal)) {
        // A deletion while the list was being paged shifts later pages up and
        // out of the window we read, so look once more before giving up.
        refs = await listRefs(api, project, signal);
        const unlisted = await findUnlisted(api, project, last, refs, signal);
        if (unlisted) {
          throw new Error(
            `page "${unlisted.title}" is missing from the Cosense page list but still exists. The Cosense API may have changed; stopping instead of publishing a site with missing pages. Try updating @cosense-site-kit/*, then building again.`,
          );
        }
      }
      await cache.setLastList(refs);
      return refs;
    },

    async siteIcon({ signal, onWarn } = {}) {
      try {
        const info = await api.getProject(project, signal);
        return info.image ?? null;
      } catch (err) {
        // A cancelled build must abort, never degrade.
        if (signal?.aborted) throw err;
        // The project icon is a best-effort default — a 404 (private project,
        // no API access) or a transient failure must not break the build.
        const msg = err instanceof Error ? err.message : String(err);
        onWarn?.(`could not fetch the Cosense project icon (${msg}); skipping it as a favicon`);
        return null;
      }
    },

    async fetch(ref, { signal, onWarn } = {}) {
      if (degraded) {
        // list() only returns refs whose page is cached, so this is a hit.
        return cache.get(ref.id);
      }
      if (!force) {
        const cached = await cache.get(ref.id);
        if (cached && cached.updated >= ref.updated) return cached;
      }
      let page: Awaited<ReturnType<CosenseApi["getPage"]>>;
      try {
        page = await api.getPage(project, ref.title, signal);
      } catch (err) {
        // A cancelled build must abort, never degrade.
        if (signal?.aborted) throw err;
        if (err instanceof CosenseApiError && err.status === 404) {
          if (isDotSegment(encodeURIComponent(ref.title))) {
            onWarn?.(
              `page "${ref.title}" can't be fetched: a title of "." or ".." is a URL dot segment, so no API URL reaches it; skipped`,
            );
            return null;
          }
          if (await isStillListed(api, project, ref, signal)) {
            // Not a deletion: the page endpoint itself is broken or has moved.
            // Skipping would publish a site silently missing its pages (#258);
            // failing leaves the last good deploy in place.
            throw new Error(
              `page "${ref.title}" is in the Cosense page list but fetching it returned 404. The Cosense API may have changed; stopping instead of publishing a site with missing pages. Try updating @cosense-site-kit/*, then building again.`,
              { cause: err },
            );
          }
          // Deleted between list and fetch. Skip it — serving a stale cached
          // copy here would resurrect a page the author removed.
          onWarn?.(`page "${ref.title}" disappeared between list and fetch (404); skipped`);
          return null;
        }
        // Transient failure (network, 5xx after retries, rate limit): a stale
        // cached copy keeps the scheduled unattended build alive.
        const stale = await cache.get(ref.id);
        if (stale) {
          const msg = err instanceof Error ? err.message : String(err);
          onWarn?.(`fetch failed for "${ref.title}" (${msg}); using the cached copy`);
          return stale;
        }
        throw err;
      }
      const raw: SourcePageRaw = {
        id: page.id,
        title: page.title,
        updated: page.updated,
        created: page.created,
        text: page.lines.map((l) => l.text).join("\n"),
        links: page.links ?? [],
        image: page.image ?? null,
        descriptions: page.descriptions ?? [],
        sourceUrl: pageUrl(project, page.title),
        authors: collectAuthors(page),
      };
      await cache.set(raw);
      return raw;
    },
  };
}

async function listRefs(
  api: CosenseApi,
  project: string,
  signal?: AbortSignal,
): Promise<SourcePageRef[]> {
  const refs: SourcePageRef[] = [];
  for await (const p of api.listAllPages(project, signal)) {
    refs.push({
      id: p.id,
      title: p.title,
      updated: p.updated,
      sourceUrl: pageUrl(project, p.title),
    });
  }
  return refs;
}

// A page of the previous list that the new one lacks although Cosense still
// serves it, i.e. one the list lost rather than one the author deleted (#261).
// This is the mirror of isStillListed: a page only counts as gone when the list
// and the page endpoint agree. A deleted title that other pages link to answers
// 200 with a placeholder (new id, `persistent: false`), so the status alone
// doesn't tell. Costs one request per page deleted since the last build.
async function findUnlisted(
  api: CosenseApi,
  project: string,
  last: readonly SourcePageRef[],
  refs: readonly SourcePageRef[],
  signal?: AbortSignal,
): Promise<SourcePageRef | null> {
  const listed = new Set(refs.map((r) => r.id));
  for (const ref of last) {
    if (listed.has(ref.id)) continue;
    try {
      const page = await api.getPage(project, ref.title, signal);
      if (page.id === ref.id && page.persistent !== false) return ref;
    } catch (err) {
      if (!(err instanceof CosenseApiError && err.status === 404)) throw err;
    }
  }
  return null;
}

// Whether the page a 404 was returned for still exists, going by a fresh list.
// A renamed page keeps its id under a new title, so it doesn't count: its old
// title is really gone. If the list fails too the error propagates — an
// unconfirmed 404 must not be read as a deletion.
async function isStillListed(
  api: CosenseApi,
  project: string,
  ref: SourcePageRef,
  signal?: AbortSignal,
): Promise<boolean> {
  for await (const p of api.listAllPages(project, signal)) {
    if (p.id === ref.id && p.title === ref.title) return true;
  }
  return false;
}

// The refs of the last successful list, narrowed to pages whose body is
// cached. null when there is nothing to build from (no recorded list — a
// cache from before the list was recorded — or none of its pages cached):
// the caller then fails as it always did. Cached pages missing from that list
// are left out on purpose: they include pages the author deleted, which must
// not come back while Cosense is down.
async function listFromCache(cache: PageCache): Promise<SourcePageRef[] | null> {
  const last = await cache.getLastList();
  if (last === null) return null;
  const refs: SourcePageRef[] = [];
  for (const ref of last) {
    const page = await cache.get(ref.id);
    if (page === null) continue;
    refs.push({
      id: page.id,
      title: page.title,
      updated: page.updated,
      sourceUrl: page.sourceUrl,
    });
  }
  return refs.length > 0 ? refs : null;
}

function pageUrl(project: string, title: string): string {
  return `https://scrapbox.io/${encodeURIComponent(project)}/${encodeURIComponent(title)}`;
}

function collectAuthors(page: {
  user?: { displayName?: string; name?: string };
  lastUpdateUser?: { displayName?: string; name?: string };
  collaborators?: { displayName?: string; name?: string }[];
}): string[] | undefined {
  const out = new Set<string>();
  const name = (u?: { displayName?: string; name?: string }) =>
    u?.displayName || u?.name || undefined;
  const a = name(page.user);
  if (a) out.add(a);
  const b = name(page.lastUpdateUser);
  if (b) out.add(b);
  for (const c of page.collaborators ?? []) {
    const n = name(c);
    if (n) out.add(n);
  }
  return out.size > 0 ? Array.from(out) : undefined;
}
