import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCosenseSource } from "../src/source/cosense";

// Locks down the cache freshness contract: an edited page (Cosense bumps
// `updated`) must trigger a refetch; an untouched page must be served from
// disk without an API call.

function listResponse(pages: { id: string; title: string; updated: number }[]) {
  return new Response(
    JSON.stringify({
      projectName: "p",
      skip: 0,
      limit: 100,
      count: pages.length,
      pages: pages.map((p) => ({
        ...p,
        image: null,
        descriptions: [],
        user: { id: "u" },
        pin: 0,
        views: 0,
        linked: 0,
        created: 1_600_000_000,
      })),
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function pageResponse(o: { id: string; title: string; updated: number; text: string }) {
  return new Response(
    JSON.stringify({
      id: o.id,
      title: o.title,
      image: null,
      descriptions: [],
      user: { id: "u" },
      pin: 0,
      views: 0,
      linked: 0,
      created: 1_600_000_000,
      updated: o.updated,
      persistent: true,
      lines: o.text.split("\n").map((text, i) => ({
        id: `l${i}`,
        text,
        userId: "u",
        created: 1_600_000_000,
        updated: o.updated,
      })),
      links: [],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("createCosenseSource cache freshness", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  let cacheDir: string;

  beforeEach(async () => {
    fetchSpy.mockReset();
    cacheDir = await mkdtemp(join(tmpdir(), "cosense-source-"));
  });
  afterEach(async () => {
    fetchSpy.mockReset();
    await rm(cacheDir, { recursive: true, force: true });
  });

  it("populates cache on first fetch (cold path)", async () => {
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_000, text: "A\nv1" }),
    );
    const source = createCosenseSource({ project: "p", cacheDir });
    const page = await source.fetch({
      id: "a",
      title: "A",
      updated: 1_700_000_000,
      sourceUrl: "https://scrapbox.io/p/A",
    });
    expect(page?.text).toContain("v1");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await source.cache.get("a")).not.toBeNull();
  });

  it("serves from cache without a network call when timestamps match", async () => {
    const source = createCosenseSource({ project: "p", cacheDir });
    // Seed cache.
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_000, text: "A\nv1" }),
    );
    await source.fetch({ id: "a", title: "A", updated: 1_700_000_000, sourceUrl: "u" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Second call with the same updated should hit cache only.
    const page = await source.fetch({
      id: "a",
      title: "A",
      updated: 1_700_000_000,
      sourceUrl: "u",
    });
    expect(page?.text).toContain("v1");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("refetches when ref.updated is newer than the cached entry", async () => {
    const source = createCosenseSource({ project: "p", cacheDir });
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_000, text: "A\nv1" }),
    );
    await source.fetch({ id: "a", title: "A", updated: 1_700_000_000, sourceUrl: "u" });

    // Cosense edit: list endpoint now reports a newer updated.
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_500, text: "A\nv2" }),
    );
    const page = await source.fetch({
      id: "a",
      title: "A",
      updated: 1_700_000_500,
      sourceUrl: "u",
    });
    expect(page?.text).toContain("v2");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect((await source.cache.get("a"))?.text).toContain("v2");
  });

  it("force: true bypasses cache even when the timestamp matches", async () => {
    const source = createCosenseSource({ project: "p", cacheDir });
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_000, text: "A\nv1" }),
    );
    await source.fetch({ id: "a", title: "A", updated: 1_700_000_000, sourceUrl: "u" });

    const forced = createCosenseSource({ project: "p", cacheDir, force: true });
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_000, text: "A\nrefetched" }),
    );
    const page = await forced.fetch({
      id: "a",
      title: "A",
      updated: 1_700_000_000,
      sourceUrl: "u",
    });
    expect(page?.text).toContain("refetched");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("skips (returns null) when the page 404s — deleted between list and fetch", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    fetchSpy.mockResolvedValueOnce(listResponse([{ id: "a", title: "A", updated: 1 }]));
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    const page = await source.fetch(
      { id: "gone", title: "Gone", updated: 1_700_000_000, sourceUrl: "u" },
      { onWarn: (m) => warnings.push(m) },
    );
    expect(page).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Gone");
  });

  it("skips a page renamed between list and fetch (same id, new title)", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    fetchSpy.mockResolvedValueOnce(listResponse([{ id: "a", title: "New", updated: 2 }]));
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    const page = await source.fetch(
      { id: "a", title: "Old", updated: 1, sourceUrl: "u" },
      { onWarn: (m) => warnings.push(m) },
    );
    expect(page).toBeNull();
    expect(warnings).toHaveLength(1);
  });

  it("fails when a page that 404s is still listed — the API changed, not the page", async () => {
    // #258: the page endpoint 404'd for every page while the list kept working.
    // Skipping them published a site without `.site` and most of its pages.
    fetchSpy.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    fetchSpy.mockResolvedValueOnce(listResponse([{ id: "a", title: "A", updated: 1 }]));
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    await expect(
      source.fetch(
        { id: "a", title: "A", updated: 1, sourceUrl: "u" },
        { onWarn: (m) => warnings.push(m) },
      ),
    ).rejects.toThrow(/"A".*404/);
    expect(warnings).toEqual([]);
  });

  it("fails when a 404 can't be confirmed as a deletion", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    fetchSpy.mockResolvedValueOnce(new Response("bad", { status: 400 }));
    const source = createCosenseSource({ project: "p", cacheDir });
    await expect(source.fetch({ id: "a", title: "A", updated: 1, sourceUrl: "u" })).rejects.toThrow(
      /400/,
    );
  });

  it("skips a dot-only title with its own warning instead of calling it deleted", async () => {
    // URL parsing resolves "." / ".." (escaped or not) to another endpoint, so
    // such a page can't be fetched through the API at all (#199).
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    const page = await source.fetch(
      { id: "dots", title: "..", updated: 1_700_000_000, sourceUrl: "u" },
      { onWarn: (m) => warnings.push(m) },
    );
    expect(page).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("dot segment");
    expect(warnings[0]).not.toContain("disappeared");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not resurrect a deleted page from cache on 404", async () => {
    const source = createCosenseSource({ project: "p", cacheDir });
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_000, text: "A\nv1" }),
    );
    await source.fetch({ id: "a", title: "A", updated: 1_700_000_000, sourceUrl: "u" });

    // The list said the page changed, but by fetch time it was deleted.
    fetchSpy.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    fetchSpy.mockResolvedValueOnce(listResponse([]));
    const page = await source.fetch(
      { id: "a", title: "A", updated: 1_700_000_500, sourceUrl: "u" },
      { onWarn: () => {} },
    );
    expect(page).toBeNull();
  });

  it("falls back to the stale cached copy on a transient failure", async () => {
    const source = createCosenseSource({ project: "p", cacheDir });
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_000, text: "A\nv1" }),
    );
    await source.fetch({ id: "a", title: "A", updated: 1_700_000_000, sourceUrl: "u" });

    // Refetch needed (newer updated) but the API now fails. 400 is non-retryable,
    // so the failure surfaces immediately without exercising backoff delays.
    fetchSpy.mockResolvedValueOnce(new Response("bad", { status: 400 }));
    const warnings: string[] = [];
    const page = await source.fetch(
      { id: "a", title: "A", updated: 1_700_000_500, sourceUrl: "u" },
      { onWarn: (m) => warnings.push(m) },
    );
    expect(page?.text).toContain("v1");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("cached copy");
  });

  it("still throws on a transient failure when there is no cached copy", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("bad", { status: 400 }));
    const source = createCosenseSource({ project: "p", cacheDir });
    await expect(
      source.fetch({ id: "x", title: "X", updated: 1_700_000_000, sourceUrl: "u" }),
    ).rejects.toThrow();
  });

  it("list returns refs carrying the current updated timestamp", async () => {
    fetchSpy.mockResolvedValueOnce(
      listResponse([
        { id: "a", title: "A", updated: 1_700_000_000 },
        { id: "b", title: "B", updated: 1_700_000_100 },
      ]),
    );
    const source = createCosenseSource({ project: "p", cacheDir });
    const refs = await source.list();
    expect(refs.map((r) => [r.id, r.updated])).toEqual([
      ["a", 1_700_000_000],
      ["b", 1_700_000_100],
    ]);
  });
});

// #228: when Cosense is down as a whole, list() falls back to the pages of the
// last successful list that are in the cache — but only for failures that may
// clear up on their own, and never resurrecting a page the author deleted.
describe("createCosenseSource list() fallback when Cosense is unreachable", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  let cacheDir: string;

  beforeEach(async () => {
    fetchSpy.mockReset();
    cacheDir = await mkdtemp(join(tmpdir(), "cosense-source-down-"));
    // Transient failures go through the API client's retry backoff; fake the
    // timers so a test doesn't sit through several seconds of real sleeps.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    fetchSpy.mockReset();
    await rm(cacheDir, { recursive: true, force: true });
  });

  const pages = [
    { id: "a", title: "A", updated: 1_700_000_000, text: "A\nv1" },
    { id: "b", title: "B", updated: 1_700_000_100, text: "B\nv1" },
  ];

  // A build while Cosense was up: list succeeds (recording it) and every
  // listed page is fetched into the cache.
  async function seed(listed = pages, cached = pages) {
    fetchSpy.mockResolvedValueOnce(listResponse(listed));
    const source = createCosenseSource({ project: "p", cacheDir });
    const refs = await source.list();
    for (const p of cached) {
      fetchSpy.mockResolvedValueOnce(pageResponse(p));
      const ref = refs.find((r) => r.id === p.id);
      if (ref) await source.fetch(ref);
    }
    fetchSpy.mockReset();
  }

  async function settle<T>(promise: Promise<T>): Promise<T> {
    // Attach handlers before driving the timers so a rejection is never
    // reported as unhandled while the backoff sleeps run.
    const outcome = promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await vi.runAllTimersAsync();
    const r = await outcome;
    if (!r.ok) throw r.error;
    return r.value;
  }

  it.each([
    ["503 after retries", () => new Response("down", { status: 503 })],
    ["429 after retries", () => new Response("slow down", { status: 429 })],
  ])("builds from the cached list on %s and warns", async (_label, response) => {
    await seed();
    fetchSpy.mockImplementation(async () => response());
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    const refs = await settle(source.list({ onWarn: (m) => warnings.push(m) }));

    expect(refs.map((r) => [r.id, r.title, r.updated])).toEqual([
      ["a", "A", 1_700_000_000],
      ["b", "B", 1_700_000_100],
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Cosense に接続できない");
    expect(warnings[0]).toContain("2 ページ");

    // Pages come straight from the cache: no further request to a dead API.
    const callsAfterList = fetchSpy.mock.calls.length;
    const page = await source.fetch(refs[0] as (typeof refs)[number], {
      onWarn: (m) => warnings.push(m),
    });
    expect(page?.text).toBe("A\nv1");
    expect(fetchSpy.mock.calls.length).toBe(callsAfterList);
    expect(warnings).toHaveLength(1);
  });

  it("falls back on a network error too", async () => {
    await seed();
    fetchSpy.mockRejectedValue(new TypeError("fetch failed"));
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    const refs = await settle(source.list({ onWarn: (m) => warnings.push(m) }));
    expect(refs.map((r) => r.id)).toEqual(["a", "b"]);
    expect(warnings[0]).toContain("fetch failed");
  });

  it("still fails on 404 even with a populated cache", async () => {
    // A missing or private project is a misconfiguration; serving the cache
    // would hide it.
    await seed();
    fetchSpy.mockImplementation(async () => new Response("nope", { status: 404 }));
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    await expect(settle(source.list({ onWarn: (m) => warnings.push(m) }))).rejects.toThrow(/404/);
    expect(warnings).toEqual([]);
  });

  it("still fails on a malformed list response", async () => {
    await seed();
    fetchSpy.mockImplementation(
      async () =>
        new Response(JSON.stringify({ unexpected: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const source = createCosenseSource({ project: "p", cacheDir });
    await expect(settle(source.list({ onWarn: () => {} }))).rejects.toThrow(
      /unexpected response shape/,
    );
  });

  it("still fails when the cache is empty", async () => {
    fetchSpy.mockImplementation(async () => new Response("down", { status: 503 }));
    const source = createCosenseSource({ project: "p", cacheDir });
    await expect(settle(source.list({ onWarn: () => {} }))).rejects.toThrow(/503/);
  });

  it("still fails when pages are cached but no list was recorded", async () => {
    // A cache written before the list was recorded can't tell which cached
    // pages still exist, so it must not be built from.
    const source = createCosenseSource({ project: "p", cacheDir });
    for (const p of pages) {
      fetchSpy.mockResolvedValueOnce(pageResponse(p));
      await source.fetch({ id: p.id, title: p.title, updated: p.updated, sourceUrl: "u" });
    }
    fetchSpy.mockReset();
    fetchSpy.mockImplementation(async () => new Response("down", { status: 503 }));
    await expect(settle(source.list({ onWarn: () => {} }))).rejects.toThrow(/503/);
  });

  it("does not resurrect a page deleted before the last successful list", async () => {
    // B was cached by an earlier build, then deleted in Cosense: the next
    // successful list no longer has it, though its cache entry remains.
    await seed();
    await seed([pages[0] as (typeof pages)[number]], []);
    fetchSpy.mockImplementation(async () => new Response("down", { status: 503 }));
    const source = createCosenseSource({ project: "p", cacheDir });
    const warnings: string[] = [];
    const refs = await settle(source.list({ onWarn: (m) => warnings.push(m) }));
    expect(refs.map((r) => r.id)).toEqual(["a"]);
    expect(warnings[0]).toContain("1 ページ");
  });

  it("serves cached pages without calling the API even with force", async () => {
    await seed();
    fetchSpy.mockImplementation(async () => new Response("down", { status: 503 }));
    const source = createCosenseSource({ project: "p", cacheDir, force: true });
    const refs = await settle(source.list({ onWarn: () => {} }));
    const callsAfterList = fetchSpy.mock.calls.length;
    const page = await source.fetch(refs[1] as (typeof refs)[number]);
    expect(page?.text).toBe("B\nv1");
    expect(fetchSpy.mock.calls.length).toBe(callsAfterList);
  });

  it("goes back to the API once a later list succeeds", async () => {
    await seed();
    fetchSpy.mockImplementation(async () => new Response("down", { status: 503 }));
    const source = createCosenseSource({ project: "p", cacheDir });
    await settle(source.list({ onWarn: () => {} }));

    // Cosense recovers and A was edited meanwhile.
    fetchSpy.mockReset();
    fetchSpy.mockResolvedValueOnce(listResponse([{ id: "a", title: "A", updated: 1_700_000_500 }]));
    const refs = await source.list();
    fetchSpy.mockResolvedValueOnce(
      pageResponse({ id: "a", title: "A", updated: 1_700_000_500, text: "A\nv2" }),
    );
    const page = await source.fetch(refs[0] as (typeof refs)[number]);
    expect(page?.text).toBe("A\nv2");
  });
});

// #261: the mirror of the 404 check. A page is only gone when the list and the
// page endpoint agree.
describe("createCosenseSource pages missing from the list", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  let cacheDir: string;
  const A = { id: "a", title: "A", updated: 1 };
  const B = { id: "b", title: "B", updated: 1 };

  // Answers by URL, so the tests don't depend on the order of requests.
  function serve(lists: (typeof A)[][], page: () => Response) {
    let n = 0;
    fetchSpy.mockImplementation(async (input) =>
      new URL(String(input)).pathname === "/api/pages/p"
        ? listResponse(lists[Math.min(n++, lists.length - 1)] ?? [])
        : page(),
    );
  }

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "cosense-list-"));
    serve([[A, B]], () => new Response("", { status: 500 }));
    await createCosenseSource({ project: "p", cacheDir }).list();
  });
  afterEach(async () => {
    fetchSpy.mockReset();
    await rm(cacheDir, { recursive: true, force: true });
  });

  const list = () => createCosenseSource({ project: "p", cacheDir }).list();

  it("fails when Cosense still serves the page, and keeps doing so", async () => {
    serve([[A]], () => pageResponse({ ...B, text: "B" }));
    await expect(list()).rejects.toThrow(/"B" is missing from the Cosense page list/);
    await expect(list()).rejects.toThrow(/"B"/);
  });

  it("accepts a deleted page (404)", async () => {
    serve([[A]], () => new Response("not found", { status: 404 }));
    expect((await list()).map((r) => r.title)).toEqual(["A"]);
  });

  // A title that is only linked to answers 200 with an empty placeholder.
  it.each([
    ["a new id", { id: "new" }],
    ["persistent: false", { id: "b", persistent: false }],
  ])("accepts a deleted page other pages still link to (200, %s)", async (_, over) => {
    const body = { title: "B", created: 1, updated: 2, lines: [], ...over };
    serve([[A]], () => new Response(JSON.stringify(body), { status: 200 }));
    expect((await list()).map((r) => r.title)).toEqual(["A"]);
  });

  it("uses the second list when the first one was read mid-change", async () => {
    serve([[A], [A, B]], () => pageResponse({ ...B, text: "B" }));
    expect((await list()).map((r) => r.title)).toEqual(["A", "B"]);
  });

  it("doesn't ask about a renamed page (same id)", async () => {
    serve([[A, { ...B, title: "B2" }]], () => {
      throw new Error("unexpected page request");
    });
    expect((await list()).map((r) => r.title)).toEqual(["A", "B2"]);
  });
});
