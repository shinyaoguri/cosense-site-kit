import { z } from "zod";
import { isDotSegment } from "../../url";
import { withRetry } from "../../util/retry";
import { VERSION } from "../../version";
import {
  type CosenseListResponse,
  type CosensePageResponse,
  type CosenseProjectResponse,
  cosenseListResponseSchema,
  cosensePageResponseSchema,
  cosenseProjectResponseSchema,
} from "./api-types";

const DEFAULT_BASE = "https://scrapbox.io/api";
const DEFAULT_TIMEOUT_MS = 30_000;
const LIST_PAGE_SIZE = 100;

export interface CosenseApiOptions {
  baseUrl?: string;
  timeoutMs?: number;
  userAgent?: string;
}

export class CosenseApi {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly userAgent: string;

  constructor(opts: CosenseApiOptions = {}) {
    this.baseUrl = opts.baseUrl ?? DEFAULT_BASE;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.userAgent = opts.userAgent ?? `cosense-site-kit/${VERSION}`;
  }

  async listPagesPage(
    project: string,
    skip: number,
    signal?: AbortSignal,
  ): Promise<CosenseListResponse> {
    const url = new URL(`${this.baseUrl}/pages/${encodeURIComponent(project)}`);
    url.searchParams.set("limit", String(LIST_PAGE_SIZE));
    url.searchParams.set("skip", String(skip));
    const json = await this.getJson<unknown>(url, signal);
    return validateShape(cosenseListResponseSchema, json, url);
  }

  async *listAllPages(
    project: string,
    signal?: AbortSignal,
  ): AsyncGenerator<CosenseListResponse["pages"][number]> {
    let skip = 0;
    while (true) {
      const res = await this.listPagesPage(project, skip, signal);
      for (const p of res.pages) yield p;
      skip += res.pages.length;
      if (res.pages.length === 0 || skip >= res.count) return;
    }
  }

  async getPage(
    project: string,
    title: string,
    signal?: AbortSignal,
  ): Promise<CosensePageResponse> {
    const encodedTitle = encodeURIComponent(title);
    // "." / ".." would resolve to the page list or /api/pages/ (#199). There is
    // no URL that reaches such a page, so answer as Cosense would: not found.
    if (isDotSegment(encodedTitle)) {
      throw new CosenseApiError(
        `page "${title}" can't be requested: its title is a URL dot segment`,
        404,
      );
    }
    // v2 is the page alone, without the related-pages list. The unversioned
    // endpoint it replaced answers 404 for every page since 2026-12 (#258).
    const url = new URL(`${this.baseUrl}/pages/v2/${encodeURIComponent(project)}/${encodedTitle}`);
    const json = await this.getJson<unknown>(url, signal);
    return validateShape(cosensePageResponseSchema, json, url);
  }

  async getProject(project: string, signal?: AbortSignal): Promise<CosenseProjectResponse> {
    const url = new URL(`${this.baseUrl}/projects/${encodeURIComponent(project)}`);
    const json = await this.getJson<unknown>(url, signal);
    return validateShape(cosenseProjectResponseSchema, json, url);
  }

  private async getJson<T>(url: URL, externalSignal?: AbortSignal): Promise<T> {
    return withRetry(
      async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(new Error("request timed out")), this.timeoutMs);
        const onExternalAbort = () => ctrl.abort(externalSignal?.reason);
        externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
        try {
          const res = await fetch(url, {
            headers: { Accept: "application/json", "User-Agent": this.userAgent },
            signal: ctrl.signal,
          });
          if (!res.ok) {
            throw new CosenseApiError(`${res.status} ${res.statusText} on ${url}`, res.status);
          }
          return (await res.json()) as T;
        } finally {
          clearTimeout(timer);
          externalSignal?.removeEventListener("abort", onExternalAbort);
        }
      },
      {
        signal: externalSignal,
        shouldRetry: (err) => isTransientCosenseError(err),
      },
    );
  }
}

// Validate the wire shape after a successful response. Retrying won't fix a
// shape mismatch, so this runs outside withRetry and produces an actionable
// message instead of a crash deep inside parsing.
function validateShape<S extends z.ZodType>(schema: S, json: unknown, url: URL): z.infer<S> {
  const result = schema.safeParse(json);
  if (!result.success) {
    throw new CosenseResponseShapeError(
      `Cosense API returned an unexpected response shape from ${url}: ${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

export class CosenseApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CosenseApiError";
  }
}

/** The API answered 2xx, but not in the shape this client understands. */
export class CosenseResponseShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CosenseResponseShapeError";
  }
}

/**
 * Whether a request failure is the kind that may clear up on its own: a
 * network error or timeout, a 5xx, or rate limiting (429). Retries use it, and
 * so does the source's decision to degrade to the cache. A 404 or other 4xx
 * (missing/private project, bad request) and a response-shape mismatch are
 * permanent — retrying or hiding them behind the cache would only mask a
 * misconfiguration.
 */
export function isTransientCosenseError(err: unknown): boolean {
  if (err instanceof CosenseApiError) return err.status >= 500 || err.status === 429;
  if (err instanceof CosenseResponseShapeError) return false;
  return true;
}
