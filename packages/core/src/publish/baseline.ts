import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { CosenseSiteConfig } from "../config";
import type { CosenseSitePage } from "../schema/v1/page";
import { writeAtomic } from "../util/write-atomic";

// What the last successful `cosense-site fetch` was going to publish. The next
// run compares against it: a page or the `.site` settings that vanished without
// the author having done anything means the source or the parser broke, and
// publishing the result would replace a working site with a damaged one (#258,
// #261). It lives in the cache directory, which CI only saves when the build
// succeeded, so a rejected build never becomes the baseline.
export interface PublishBaseline {
  /** Settings that decide what gets published; a change invalidates the baseline. */
  configKey: string;
  /** Whether `.site` was found and its site.yaml parsed. */
  siteConfig: boolean;
  pages: { id: string; title: string; updatedAt?: string | undefined }[];
}

const baselineSchema = z.object({
  configKey: z.string(),
  siteConfig: z.boolean(),
  pages: z.array(z.object({ id: z.string(), title: z.string(), updatedAt: z.string().optional() })),
});

export function baselineConfigKey(config: CosenseSiteConfig): string {
  return JSON.stringify([config.source, config.publish, config.siteConfig.page]);
}

export function createBaseline(
  config: CosenseSiteConfig,
  kept: readonly CosenseSitePage[],
  siteConfig: boolean,
): PublishBaseline {
  return {
    configKey: baselineConfigKey(config),
    siteConfig,
    pages: kept.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
  };
}

export interface Losses {
  /** Titles that were published, were not edited since, and no longer are. */
  pages: string[];
  /** `.site` settings were in effect and no longer are. */
  siteConfig: boolean;
}

/**
 * What disappeared since `baseline` without an explanation.
 *
 * A page absent from `fetched` is explained: the source only leaves one out
 * once it confirmed the page is gone. One that was fetched but isn't published
 * any more is explained only by an edit — with the same settings and the same
 * content the publish rules cannot come to a different answer, unless the text
 * we got or our reading of it changed.
 *
 * No threshold on the number of pages: losing just `.site` breaks every page,
 * and an author may well unpublish many at once.
 */
export function findUnexplainedLosses(
  baseline: PublishBaseline,
  current: PublishBaseline,
  fetched: readonly CosenseSitePage[],
): Losses {
  if (baseline.configKey !== current.configKey) return { pages: [], siteConfig: false };
  const published = new Set(current.pages.map((p) => p.id));
  const byId = new Map(fetched.map((p) => [p.id, p]));
  return {
    pages: baseline.pages
      .filter((was) => {
        if (published.has(was.id)) return false;
        const now = byId.get(was.id);
        // Without a timestamp an edit can't be ruled out.
        return now?.updatedAt !== undefined && now.updatedAt === was.updatedAt;
      })
      .map((was) => was.title),
    siteConfig: baseline.siteConfig && !current.siteConfig,
  };
}

const MAX_TITLES = 5;

export function describeLosses(losses: Losses, sitePage: string | null, detail?: string): string {
  const found: string[] = [];
  if (losses.siteConfig) {
    found.push(
      `前回は読めていた設定ページ「${sitePage}」が、見つからないか読めなくなりました${detail ? `（${detail}）` : ""}。このまま公開すると、ナビやホームの設定が消えます。Cosense で「${sitePage}」を編集・改名・削除していれば、元に戻すか書き方を直してください。`,
    );
  }
  if (losses.pages.length > 0) {
    const shown = losses.pages.slice(0, MAX_TITLES).map((t) => `「${t}」`);
    const rest = losses.pages.length - shown.length;
    found.push(
      `前回公開した ${losses.pages.length} ページが、Cosense で編集されていないのに公開対象から外れました: ${shown.join("")}${rest > 0 ? `ほか ${rest} 件` : ""}。`,
    );
  }
  return [
    ...found,
    "壊れたサイトを公開しないようにビルドを止めました。公開中のサイトは前回の内容のまま残ります。",
    "心当たりが無ければ、@cosense-site-kit/* を更新してからもう一度ビルドしてください。",
    "意図した変更なら、`cosense-site fetch --accept-missing` で今の状態を新しい基準にできます（GitHub Actions では、リポジトリの Actions → Caches で cosense-cache で始まるキャッシュを消してから実行し直します）。",
  ].join("");
}

/** null when nothing usable was recorded: a first build, or an older cache. */
export async function readBaseline(cacheDir: string): Promise<PublishBaseline | null> {
  let text: string;
  try {
    text = await readFile(baselinePath(cacheDir), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    const parsed = baselineSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeBaseline(cacheDir: string, baseline: PublishBaseline): Promise<void> {
  await writeAtomic(baselinePath(cacheDir), `${JSON.stringify(baseline)}\n`);
}

function baselinePath(cacheDir: string): string {
  return join(cacheDir, "published.json");
}
