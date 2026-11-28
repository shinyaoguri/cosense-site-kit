import type { Block as SbBlock, Node as SbNode } from "@progfay/scrapbox-parser";
import { parse as scrapboxParse } from "@progfay/scrapbox-parser";
import type { CosenseBlock } from "../schema/v1/block";
import type { InlineNode } from "../schema/v1/inline";
import { isDotSegment } from "../url";
import { dedupe } from "../util/dedupe";

// Wraps @progfay/scrapbox-parser and converts its AST to the framework's
// intermediate AST. The parser's types are NEVER exposed outside this file.
// If the parser changes shape, only this module needs to follow.

export interface ParsedPage {
  title: string;
  blocks: CosenseBlock[];
  /** All tags (#xxx) used in the body. Order preserved, deduped. */
  tags: string[];
  /** All internal page-link titles. Order preserved, deduped. */
  pageLinks: string[];
  /** Top images encountered (for OGP / thumbnail). */
  images: string[];
  /**
   * Parser block/node types this module has no conversion for, deduped.
   * Non-empty means the upstream parser grew a notation we don't know yet:
   * inline nodes are kept as their raw text, unknown blocks are dropped.
   * Surfaced as a pipeline warning so it never degrades silently (#216).
   */
  unsupported: string[];
}

export function parseScrapboxText(text: string, project: string): ParsedPage {
  const parsed = scrapboxParse(text, { hasTitle: true });

  let title = "";
  const blocks: CosenseBlock[] = [];
  const tags: string[] = [];
  const pageLinks: string[] = [];
  const images: string[] = [];
  const unsupported: string[] = [];
  const ctx: Context = { project, tags, pageLinks, images, unsupported };

  for (const block of parsed) {
    switch (block.type) {
      case "title":
        title = block.text;
        break;
      case "codeBlock":
        blocks.push({
          type: "code",
          filename: block.fileName || undefined,
          lang: inferLang(block.fileName),
          value: block.content,
        });
        break;
      case "table":
        blocks.push({
          type: "table",
          filename: block.fileName || undefined,
          rows: block.cells.map((row) => row.map((cell) => convertCell(cell, ctx))),
        });
        break;
      case "line":
        appendLineBlock(block, blocks, ctx);
        break;
      default:
        // Compile-time guard: a parser upgrade adding a block type fails
        // typecheck here. At runtime blocks carry no raw text to fall back to,
        // so the block is dropped — but recorded, never silently.
        unsupported.push(unknownType(block satisfies never));
    }
  }

  return {
    title,
    blocks,
    tags: dedupe(tags),
    pageLinks: dedupe(pageLinks),
    images: dedupe(images),
    unsupported: dedupe(unsupported),
  };
}

// The `type` of a value the switch statements believe impossible. Typed as
// `never` at the call sites so new upstream types are compile errors; read
// defensively because at runtime it's whatever the parser actually returned.
function unknownType(value: never): string {
  const type = (value as { type?: unknown } | null)?.type;
  return typeof type === "string" ? type : String(type);
}

interface Context {
  /** Source Cosense project — used to resolve icon URLs and ambient pageLinks. */
  project: string;
  tags: string[];
  pageLinks: string[];
  images: string[];
  unsupported: string[];
}

function appendLineBlock(
  line: Extract<SbBlock, { type: "line" }>,
  out: CosenseBlock[],
  ctx: Context,
): void {
  const nodes = line.nodes;

  // Empty line — skip rather than emitting an empty paragraph.
  if (nodes.length === 0) return;

  // Single-node lines: an image / strongImage on its own line becomes an
  // image block (common Cosense pattern for embedded media).
  if (nodes.length === 1) {
    const only = nodes[0];
    if (only && only.type === "image") {
      ctx.images.push(only.src);
      out.push({
        type: "image",
        url: only.src,
        // `link` mirrors `src` when the image isn't wrapped in a link; only a
        // distinct href means `[url image-url]`, which themes render as <a><img>.
        href: only.link && only.link !== only.src ? only.link : undefined,
      });
      return;
    }
    if (only && only.type === "strongImage") {
      ctx.images.push(only.src);
      out.push({ type: "image", url: only.src });
      return;
    }
  }

  // A line whose only meaningful content is `[*-N text]` becomes a heading
  // (N>=2). Smaller bold sizes (N=1) stay as strong inside a paragraph.
  // Only unindented lines can be headings: an indented `[** big]` is a big-bold
  // *list item* on Cosense, and promoting it to a heading here would split the
  // surrounding list in two.
  const heading = line.indent === 0 ? detectHeading(nodes) : null;
  if (heading) {
    out.push({
      type: "heading",
      depth: heading.depth,
      children: heading.children.flatMap((n) => convertInline(n, ctx)),
    });
    return;
  }

  // A `>` quote line becomes a blockquote. The parser wraps the line in a
  // single quote node; render its inner nodes as the quote body.
  if (nodes.length === 1 && nodes[0]?.type === "quote") {
    out.push({
      type: "quote",
      children: nodes[0].nodes.flatMap((n) => convertInline(n, ctx)),
    });
    return;
  }

  // A `N. ` numbered line becomes an ordered list item. The parser emits a
  // single numberList node carrying the line's content. depth = indent + 1 so
  // a top-level (indent 0) numbered line is still list level 1.
  if (nodes.length === 1 && nodes[0]?.type === "numberList") {
    out.push({
      type: "list",
      ordered: true,
      depth: line.indent + 1,
      children: nodes[0].nodes.flatMap((n) => convertInline(n, ctx)),
    });
    return;
  }

  // A bare (unlabeled) link on its own line becomes an embed block — this
  // mirrors Cosense, which auto-embeds e.g. a YouTube URL on its own line.
  // Labeled links (`[url text]`) and links mixed with other text stay plain
  // links. core stays provider-agnostic: it hints `youtube` (kept for
  // back-compat) and tags everything else `link`. The theme's embed registry
  // decides what actually gets a player and falls back to a plain link, so new
  // providers (Vimeo, Spotify, …) are added theme-side without touching core.
  const only = nodes[0];
  if (
    nodes.length === 1 &&
    only?.type === "link" &&
    only.pathType === "absolute" &&
    !only.content
  ) {
    out.push({ type: "embed", kind: embedKind(only.href) ?? "link", url: only.href });
    return;
  }

  // A `[N…,E…,Z… place]` map on its own line becomes an embed block (the
  // theme's embed registry turns the maps URL into an iframe). Mixed with
  // text it stays an inline link — see convertInline's googleMap case.
  if (nodes.length === 1 && only?.type === "googleMap") {
    out.push({ type: "embed", kind: "link", url: only.url });
    return;
  }

  const children = nodes.flatMap((n) => convertInline(n, ctx));
  if (line.indent > 0) {
    // depth = indent + 1 to match ordered items (above), so a bullet and a
    // numbered sibling at the same indent land at the same depth instead of the
    // numbered one nesting a level deeper. buildListTree uses relative depths,
    // so this uniform shift leaves homogeneous lists rendering identically.
    out.push({ type: "list", depth: line.indent + 1, children });
  } else {
    out.push({ type: "paragraph", children });
  }
}

function detectHeading(nodes: SbNode[]): { depth: 1 | 2 | 3; children: SbNode[] } | null {
  // Heading = a line that is a single decoration node with at least one `*-N`
  // where N >= 2. (N=1 is just regular bold, not a heading.)
  if (nodes.length !== 1) return null;
  const only = nodes[0];
  if (!only || only.type !== "decoration") return null;
  const asteriskLevels = only.decos
    .filter((d) => d.startsWith("*-"))
    .map((d) => Number(d.slice(2)));
  if (asteriskLevels.length === 0) return null;
  const max = Math.max(...asteriskLevels);
  if (max < 2) return null;
  // Map *-2 → h3, *-3 → h2, *-4+ → h1.
  const depth: 1 | 2 | 3 = max >= 4 ? 1 : max === 3 ? 2 : 3;
  return { depth, children: only.nodes };
}

// Convert one table cell's inline content. The upstream parser only resolves
// page links inside table cells — labeled external links, decorations, code,
// formulas, icons, etc. all come back as plain text. Reconstruct the cell's
// raw text and re-parse it as a standalone line so cells get the same inline
// support as body text (Cosense renders cell content richly too).
function convertCell(cell: SbNode[], ctx: Context): InlineNode[] {
  const raw = cell.map((n) => n.raw).join("");
  if (raw) {
    const reparsed = scrapboxParse(raw, { hasTitle: false });
    const line = reparsed.find((b) => b.type === "line");
    if (line?.type === "line") {
      return line.nodes.flatMap((n) => convertInline(n, ctx));
    }
  }
  return cell.flatMap((n) => convertInline(n, ctx));
}

function convertInline(node: SbNode, ctx: Context): InlineNode[] {
  switch (node.type) {
    case "plain":
    case "blank":
      return [{ type: "text", value: node.text }];

    case "helpfeel":
      // `? hint` lines — render as inline code. Keep the `?` marker: the
      // parser strips it from node.text, but Cosense displays it, and without
      // it the line is indistinguishable from ordinary inline code.
      return [{ type: "code", value: `? ${node.text}` }];

    case "code":
      return [{ type: "code", value: node.text }];

    case "formula":
      return [{ type: "formula", value: node.formula }];

    case "hashTag":
      ctx.tags.push(node.href);
      return [{ type: "tag", name: node.href }];

    case "link": {
      if (node.pathType === "absolute") {
        return [
          {
            type: "link",
            href: node.href,
            children: [{ type: "text", value: node.content || node.href }],
          },
        ];
      }
      if (node.pathType === "root") {
        return [
          {
            type: "link",
            href: node.href.startsWith("/") ? `https://scrapbox.io${node.href}` : node.href,
            children: [{ type: "text", value: node.content || node.href }],
          },
        ];
      }
      // relative → internal page link. The page title is in `href`
      // (`content` is empty for `[Page]` notation).
      const title = node.href || node.content;
      ctx.pageLinks.push(title);
      return [{ type: "pageLink", title, exists: true }];
    }

    case "icon":
      return [resolveIcon(node.path, ctx.project, false)];

    case "strongIcon":
      return [resolveIcon(node.path, ctx.project, true)];

    case "image":
      ctx.images.push(node.src);
      // `link` mirrors `src` when the image isn't wrapped in a link; only keep
      // a distinct href so the renderer wraps the <img> in an <a>.
      return [
        {
          type: "image",
          src: node.src,
          href: node.link && node.link !== node.src ? node.link : undefined,
        },
      ];

    case "strongImage":
      ctx.images.push(node.src);
      return [{ type: "image", src: node.src }];

    case "strong":
      return [
        {
          type: "strong",
          children: node.nodes.flatMap((n) => convertInline(n, ctx)),
        },
      ];

    case "decoration": {
      const inner = node.nodes.flatMap((n) => convertInline(n, ctx));
      let result: InlineNode[] = inner;
      if (node.decos.some((d) => d.startsWith("*-"))) {
        result = [{ type: "strong", children: result }];
      }
      if (node.decos.includes("/")) {
        result = [{ type: "emphasis", children: result }];
      }
      if (node.decos.includes("-")) {
        result = [{ type: "strikethrough", children: result }];
      }
      return result;
    }

    case "quote":
      return node.nodes.flatMap((n) => convertInline(n, ctx));

    case "numberList":
      return node.nodes.flatMap((n) => convertInline(n, ctx));

    case "commandLine":
      return [{ type: "code", value: `${node.symbol} ${node.text}` }];

    case "googleMap":
      return [
        {
          type: "link",
          href: node.url,
          children: [{ type: "text", value: node.place || node.url }],
        },
      ];

    default: {
      // Compile-time guard: a parser upgrade adding a node type fails
      // typecheck here. At runtime keep the source text visible instead of
      // dropping it, and record the type so doctor reports it.
      ctx.unsupported.push(unknownType(node satisfies never));
      const raw = (node as { raw?: unknown }).raw;
      return [{ type: "text", value: typeof raw === "string" ? raw : "" }];
    }
  }
}

// A light `kind` hint for standalone-URL embed blocks. Kept youtube-only for
// back-compat; every other bare URL is tagged "link" by the caller. Real
// provider detection and player markup live in the theme's embed registry
// (@cosense-site-kit/theme-utils resolveEmbed), so new providers don't touch core.
function embedKind(url: string): "youtube" | undefined {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, "");
  } catch {
    return undefined;
  }
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    return "youtube";
  }
  return undefined;
}

function inferLang(filename: string | undefined): string | undefined {
  if (!filename) return undefined;
  const ext = filename.match(/\.([a-zA-Z0-9]+)$/)?.[1];
  if (!ext) return undefined;
  const map: Record<string, string> = {
    ts: "ts",
    tsx: "tsx",
    js: "js",
    jsx: "jsx",
    json: "json",
    py: "python",
    rb: "ruby",
    go: "go",
    rs: "rust",
    sh: "bash",
    md: "markdown",
    yml: "yaml",
    yaml: "yaml",
    html: "html",
    css: "css",
  };
  return map[ext.toLowerCase()] ?? ext.toLowerCase();
}

// `[foo.icon]` (relative) → icon of `foo` in the current project.
// `[/other/foo.icon]` (root) → icon of `foo` in project `other`.
function resolveIcon(path: string, defaultProject: string, strong: boolean): InlineNode {
  let project = defaultProject;
  let pageTitle = path;
  if (path.startsWith("/")) {
    const rest = path.slice(1);
    const sep = rest.indexOf("/");
    if (sep > 0) {
      project = rest.slice(0, sep);
      pageTitle = rest.slice(sep + 1);
    } else {
      pageTitle = rest;
    }
  }
  const encodedProject = encodeURIComponent(project);
  const encodedTitle = encodeURIComponent(pageTitle);
  // A "." / ".." segment would resolve to another page's icon (#199); keep the
  // notation as text rather than show the wrong image.
  if (isDotSegment(encodedProject) || isDotSegment(encodedTitle)) {
    return { type: "text", value: strong ? `[[${path}.icon]]` : `[${path}.icon]` };
  }
  const src = `https://scrapbox.io/api/pages/${encodedProject}/${encodedTitle}/icon`;
  return strong
    ? { type: "icon", pageTitle, project, src, strong: true }
    : { type: "icon", pageTitle, project, src };
}
