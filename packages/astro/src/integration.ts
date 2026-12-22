import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CosenseSiteConfig,
  emptySiteStructure,
  escapeForLog,
  loadCosenseSiteConfig,
  normalizeBase,
  type SiteStructure,
  vendorImage,
} from "@cosense-site-kit/core";
import type { AstroIntegration } from "astro";
import { assertDraftPreviewAllowed } from "./drafts";
import {
  buildSecurityHeaders,
  type CspOption,
  scriptAssetsInlineLimit,
  writeSecurityHeaders,
} from "./headers";
import { type ImageRemotePatterns, resolveImageRemotePatterns } from "./images";
import {
  DEV_TTL_MS,
  getSharedIntermediate,
  invalidateSharedIntermediate,
} from "./intermediate-cache";
import { buildRedirects, iconVendorDir } from "./paths";

export interface CosenseIntegrationOptions {
  /** Path to cosense.config.{ts,js,mjs}. Default: ./cosense.config */
  configFile?: string;
  /** Pre-loaded config object. Takes priority over configFile. */
  config?: CosenseSiteConfig;
  /**
   * Override the cache directory. Default: .cosense-cache. Pass the same value
   * to the loader so both reuse one shared pipeline run (mismatched options
   * would key the memo differently and run the pipeline twice).
   */
  cacheDir?: string;
  /** Force a full refetch ignoring the cache. Keep in sync with the loader. */
  force?: boolean;
  /**
   * Surface excluded pages (drafts) for local preview. Defaults to on in
   * `astro dev`, off otherwise. Dev-only: `true` outside `astro dev` throws so
   * drafts can't reach a production build. Must match the loader's setting so
   * both reuse the same shared pipeline result.
   */
  previewDrafts?: boolean;
  /**
   * Write baseline security headers (nosniff, Referrer-Policy, and a CSP with
   * frame-ancestors/base-uri/object-src/form-action) to `dist/_headers`, which
   * Cloudflare Workers Static Assets serves. A `public/_headers` of the site's
   * own takes precedence and is left untouched. GitHub Pages ignores the file
   * (it can't set headers). Default: true.
   */
  securityHeaders?: boolean;
  /**
   * The CSP's script-src in `dist/_headers`. By default only same-origin
   * scripts run (`script-src 'self' 'wasm-unsafe-eval'`), so a script injected
   * into the built HTML is blocked; to keep that true, Astro's inlining of
   * small scripts is turned off. Add the origins of third-party scripts a site
   * loads, e.g. `{ scriptSrc: ["https://static.cloudflareinsights.com"] }` for
   * Cloudflare Web Analytics or `"https://www.googletagmanager.com"` for Google
   * Analytics (its inline config snippet must move to a file, or add its
   * `'sha256-…'` hash). `false` drops script-src (and leaves inlining alone).
   */
  csp?: CspOption;
  /**
   * Hosts astro:assets may fetch for `<Image>`. Default: any https host, since
   * Cosense content hot-links arbitrary image hosts. Only matters when a theme
   * renders `<Image>` — then the build fetches every image URL a Cosense editor
   * writes. Pass a narrower list (or `[]`) to restrict it; `image.remotePatterns`
   * in astro.config can't, because Astro concatenates it with this one.
   */
  imageRemotePatterns?: ImageRemotePatterns;
}

// Astro Integration. Use in astro.config.ts:
//
//   import cosense from "@cosense-site-kit/astro";
//   import theme from "@cosense-site-kit/theme-default";
//
//   export default defineConfig({
//     integrations: [
//       cosense({ configFile: "./cosense.config.ts" }),
//       theme(),
//     ],
//   });
//
// The integration:
//   1. Sets Astro's `site` and `base` from cosense.config.ts.
//   2. Runs the fetch pipeline (memoed; the pages loader reuses the result).
//   3. Exposes two virtual modules to themes:
//        virtual:cosense-site-kit/site       — the site block from config,
//                                              plus a vendored `icon` (favicon)
//        virtual:cosense-site-kit/structure  — the parsed .site SiteStructure
//   4. Wires redirects from .site into Astro's `redirects` config.
//   5. Writes baseline security headers to dist/_headers (see headers.ts).
//
// In dev, pipeline failure does not crash Astro — site/base are still set,
// structure falls back to empty defaults, and redirects are silently skipped so
// the server can come up even when Cosense is offline. `astro build` fails
// instead: the same fallback would publish a site without its nav and home.

const SITE_VIRTUAL_ID = "virtual:cosense-site-kit/site";
const SITE_VIRTUAL_RESOLVED = `\0${SITE_VIRTUAL_ID}`;
const STRUCTURE_VIRTUAL_ID = "virtual:cosense-site-kit/structure";
const STRUCTURE_VIRTUAL_RESOLVED = `\0${STRUCTURE_VIRTUAL_ID}`;

interface VirtualSnapshot {
  site: CosenseSiteConfig["site"] & { icon?: string };
  structure: SiteStructure;
}

function virtualSitePlugin(getSnapshot: () => VirtualSnapshot): {
  name: string;
  resolveId(id: string): string | null;
  load(id: string): string | null;
} {
  return {
    name: "cosense-site-kit-virtual",
    resolveId(id) {
      if (id === SITE_VIRTUAL_ID) return SITE_VIRTUAL_RESOLVED;
      if (id === STRUCTURE_VIRTUAL_ID) return STRUCTURE_VIRTUAL_RESOLVED;
      return null;
    },
    load(id) {
      if (id === SITE_VIRTUAL_RESOLVED) {
        return `export default ${JSON.stringify(getSnapshot().site)};`;
      }
      if (id === STRUCTURE_VIRTUAL_RESOLVED) {
        return `export default ${JSON.stringify(getSnapshot().structure)};`;
      }
      return null;
    },
  };
}

export default function cosense(opts: CosenseIntegrationOptions = {}): AstroIntegration {
  // Built (and validated) up front so a bad csp.scriptSrc fails at config load.
  const securityHeaders = buildSecurityHeaders(opts.csp);
  return {
    name: "@cosense-site-kit/astro",
    hooks: {
      "astro:config:setup": async ({
        updateConfig,
        logger,
        command,
        addWatchFile,
        config: astroConfig,
      }) => {
        const config = opts.config ?? (await loadCosenseSiteConfig(opts.configFile));
        // Warnings carry Cosense-derived text (titles, .site YAML errors).
        const warn = (m: string) => logger.warn(escapeForLog(m));
        const normalized = normalizeBase(config.site.base);
        const isDev = command === "dev";
        assertDraftPreviewAllowed(opts.previewDrafts, isDev);
        // Match the loader's draft default (on in dev) so both share one
        // pipeline run; structure itself doesn't depend on drafts.
        const previewDrafts = opts.previewDrafts ?? isDev;

        // config:setup re-runs when Astro restarts on a watched-file change. In
        // dev, drop the process-level memo first so a config edit (below) or a
        // manual restart rebuilds from scratch instead of replaying the snapshot
        // captured at first boot.
        if (isDev) {
          invalidateSharedIntermediate();
          // Restart the dev server when cosense.config changes so the new
          // publish/site settings take effect without a manual restart.
          if (opts.configFile) {
            addWatchFile(isAbsolute(opts.configFile) ? opts.configFile : resolve(opts.configFile));
          }
        }

        // The virtual:cosense-site-kit/structure module needs a SiteStructure
        // at module-load time. We compute it eagerly here (memoed across the
        // process) so dev-mode reloads see fresh data without an extra fetch.
        // In dev, an empty fallback keeps the server alive when Cosense is offline.
        let structure: SiteStructure = emptySiteStructure();
        let icon: string | undefined;
        try {
          const data = await getSharedIntermediate({
            configFile: opts.configFile,
            config: opts.config,
            cacheDir: opts.cacheDir,
            force: opts.force,
            previewDrafts,
            lossGuard: isDev ? undefined : "check",
            ttlMs: isDev ? DEV_TTL_MS : undefined,
          });
          structure = data.structure;
          icon = data.site.icon;
        } catch (err) {
          // The pages loader runs its own pipeline (separate module realm), so
          // it can succeed where this run failed — and a build that went on
          // here would publish those pages without nav, home or redirects.
          if (command === "build") throw err;
          const msg = err instanceof Error ? err.message : String(err);
          warn(`cosense: pipeline failed (${msg}); using empty structure`);
        }

        // Vendor the favicon locally — same reason as in-page icons: scrapbox.io
        // serves with Cross-Origin-Resource-Policy: same-origin, so hot-linking
        // it from the generated origin can be blocked. Resolved here because the
        // integration owns the virtual:cosense-site-kit/site module a theme reads.
        if (icon) {
          const assetBase = normalized.replace(/\/$/, "");
          icon = await vendorImage(icon, {
            dir: iconVendorDir(astroConfig.publicDir),
            baseUrl: `${assetBase}/cosense-icons`,
            onWarn: warn,
          });
        }

        const site = { ...config.site, icon };
        updateConfig({
          site: config.site.baseUrl,
          vite: {
            plugins: [virtualSitePlugin(() => ({ site, structure }))],
            // script-src 'self' blocks inline scripts, so keep every processed
            // script in its own file (see headers.ts).
            ...(opts.csp === false
              ? {}
              : { build: { assetsInlineLimit: scriptAssetsInlineLimit } }),
          },
          // Permit astro:assets on remote images (see images.ts). Inert by
          // default — the theme serves <img> directly; this only enables
          // <Image> for themes that opt into build-time optimization. See
          // docs/THEMES.md.
          image: { remotePatterns: resolveImageRemotePatterns(opts.imageRemotePatterns) },
        });
        if (normalized !== "/") {
          updateConfig({ base: normalized.replace(/\/$/, "") });
        }

        const redirects = buildRedirects(structure.redirects, normalized, (from) =>
          warn(`cosense: skipped unsafe redirect source ${JSON.stringify(from)}`),
        );
        if (Object.keys(redirects).length > 0) {
          updateConfig({ redirects });
          logger.info(`cosense: ${Object.keys(redirects).length} redirect(s) wired`);
        }

        logger.info(`cosense: site=${config.site.baseUrl}, project=${config.source.project}`);
      },
      "astro:build:done": ({ dir, logger }) => {
        if (opts.securityHeaders === false) return;
        if (writeSecurityHeaders(fileURLToPath(dir), securityHeaders) === "kept") {
          logger.info("cosense: keeping the site's own _headers (security headers not written)");
        } else {
          logger.info("cosense: wrote security headers to _headers");
        }
      },
    },
  };
}
