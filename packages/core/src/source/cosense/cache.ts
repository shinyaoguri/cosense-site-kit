import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { SourcePageRaw, SourcePageRef } from "../types";

// File-backed cache for fetched pages. Keyed by Cosense page id so renames
// are still hits. Each entry stores its `updated` timestamp so an incremental
// fetch can compare against the list endpoint.
//
// CI restores .cosense-cache/ between runs via actions/cache, and a build
// can fall back to the cache when the API is unavailable.

export interface PageCache {
  get(id: string): Promise<SourcePageRaw | null>;
  set(page: SourcePageRaw): Promise<void>;
  /**
   * The page list from the last successful `list()`, or null when none was
   * recorded (a cache from an older version) or the file is unreadable. The
   * pages/ entries are never pruned — a page the author deleted keeps its
   * entry — so this snapshot, not the set of cached pages, is what says which
   * pages existed when Cosense was last reachable.
   */
  getLastList(): Promise<SourcePageRef[] | null>;
  setLastList(refs: SourcePageRef[]): Promise<void>;
  dir(): string;
}

// Shape check for entries read back from disk. A truncated or hand-edited
// file must register as a cache miss (refetch) — not crash every subsequent
// build until someone deletes the cache by hand.
const cachedPageSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    updated: z.number(),
    created: z.number(),
    text: z.string(),
    links: z.array(z.string()),
    image: z.string().nullable(),
    descriptions: z.array(z.string()),
    sourceUrl: z.string(),
    authors: z.array(z.string()).optional(),
  })
  .loose();

const lastListSchema = z.object({
  refs: z.array(
    z
      .object({
        id: z.string(),
        title: z.string(),
        updated: z.number(),
        sourceUrl: z.string(),
      })
      .loose(),
  ),
});

export function createPageCache(cacheDir: string): PageCache {
  return {
    dir: () => cacheDir,

    async get(id) {
      // Defense in depth: the id is joined into a filesystem path, so a spoofed
      // API response with id "../../x" could otherwise read outside cacheDir.
      // Treat an unsafe id as a miss (the page is simply refetched).
      if (!isSafeId(id)) return null;
      let buf: string;
      try {
        buf = await readFile(pagePath(cacheDir, id), "utf8");
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
      try {
        const parsed = cachedPageSchema.safeParse(JSON.parse(buf));
        return parsed.success ? parsed.data : null;
      } catch {
        // Corrupt JSON (e.g. a write interrupted before the atomic rename
        // existed): treat as a miss so the page is simply refetched.
        return null;
      }
    },

    async set(page) {
      // Never write outside cacheDir for a spoofed/garbage id (see get()).
      if (!isSafeId(page.id)) return;
      const path = pagePath(cacheDir, page.id);
      await writeAtomic(path, `${JSON.stringify(page, null, 2)}\n`);
    },

    async getLastList() {
      let buf: string;
      try {
        buf = await readFile(lastListPath(cacheDir), "utf8");
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
      try {
        const parsed = lastListSchema.safeParse(JSON.parse(buf));
        return parsed.success ? parsed.data.refs : null;
      } catch {
        return null;
      }
    },

    async setLastList(refs) {
      const slim = refs.map(({ id, title, updated, sourceUrl }) => ({
        id,
        title,
        updated,
        sourceUrl,
      }));
      await writeAtomic(lastListPath(cacheDir), `${JSON.stringify({ refs: slim })}\n`);
    },
  };
}

// Write-then-rename so an interrupted build can't leave a truncated file
// behind (rename within a directory is atomic on POSIX).
async function writeAtomic(path: string, body: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, body);
  await rename(tmp, path);
}

function lastListPath(dir: string): string {
  return join(dir, "list.json");
}

// A page id becomes part of a file path, so it must contain no path separators
// or `..`. Cosense ids are hex; allow the slightly broader [A-Za-z0-9_-] so a
// future id format still caches, while rejecting anything path-unsafe.
function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(id);
}

function pagePath(dir: string, id: string): string {
  // Shard by first two chars of id to keep directories small.
  const shard = id.slice(0, 2) || "_";
  return join(dir, "pages", shard, `${id}.json`);
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
