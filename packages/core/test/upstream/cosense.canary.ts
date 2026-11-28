import { describe, expect, it } from "vitest";
import { parseScrapboxText } from "../../src/parse/scrapbox";
import type { CosenseBlock } from "../../src/schema/v1/block";
import type { InlineNode } from "../../src/schema/v1/inline";
import { CosenseApi } from "../../src/source/cosense/api";

// Upstream canary (#216): runs against the live Cosense API, not fixtures, so
// it catches what CI can't — the API quietly dropping a field core consumes,
// or the parser regressing a notation into plain text (which stays "green":
// nothing throws, the page just renders worse).
//
// Not part of `npm test` (network). Run with `npm run test:upstream`; the
// upstream-canary workflow runs it weekly and files an Issue on failure.
//
// The probe is the dogfooding project's "Kitchen sink" page, which already
// exists to show every notation the framework supports. Assertions are
// "these kinds of node still appear", not a snapshot, so ordinary edits to the
// page don't trip it — only removing a notation from the page (or upstream
// breaking it) does. Keep EXPECTED_KINDS in step with that page.

const PROJECT = "cosense-site-kit";
const PAGE = "Kitchen sink";

const EXPECTED_KINDS = [
  // blocks
  "paragraph",
  "heading:1",
  "heading:2",
  "heading:3",
  "list",
  "list:ordered",
  "quote",
  "code",
  "table",
  "image",
  "embed",
  // inline
  "text",
  "strong",
  "emphasis",
  "strikethrough",
  "inline:code",
  "formula",
  "link",
  "pageLink",
  "tag",
  "icon",
];

function collectKinds(blocks: CosenseBlock[]): Set<string> {
  const kinds = new Set<string>();
  const visit = (node: InlineNode): void => {
    kinds.add(node.type === "code" ? "inline:code" : node.type);
    if ("children" in node) for (const child of node.children) visit(child);
  };
  for (const block of blocks) {
    kinds.add(block.type);
    if (block.type === "heading") kinds.add(`heading:${block.depth}`);
    if (block.type === "list" && block.ordered) kinds.add("list:ordered");
    if ("children" in block) for (const node of block.children) visit(node);
    if (block.type === "table") {
      for (const row of block.rows) for (const cell of row) for (const node of cell) visit(node);
    }
  }
  return kinds;
}

describe(`upstream canary: ${PROJECT}/${PAGE}`, () => {
  const api = new CosenseApi();
  const pagePromise = api.getPage(PROJECT, PAGE);

  it("API still returns the optional fields core consumes", async () => {
    // Required fields are enforced by the zod schema inside getPage (a
    // missing one throws). These are the optional ones whose disappearance
    // would only degrade output: OGP fallback image, summary fallback,
    // link graph, authorship.
    const page = await pagePromise;
    expect(page.lines.length).toBeGreaterThan(1);
    expect(page.descriptions?.length ?? 0).toBeGreaterThan(0);
    expect(Array.isArray(page.links)).toBe(true);
    expect(page.links?.length ?? 0).toBeGreaterThan(0);
    expect(typeof page.user?.id).toBe("string");
    expect(page.image === null || typeof page.image === "string").toBe(true);
  });

  it("every supported notation still parses to its node kind", async () => {
    const page = await pagePromise;
    const text = page.lines.map((l) => l.text).join("\n");
    const parsed = parseScrapboxText(text, PROJECT);

    expect(parsed.unsupported).toEqual([]);
    const kinds = collectKinds(parsed.blocks);
    const missing = EXPECTED_KINDS.filter((k) => !kinds.has(k));
    expect(missing, `kinds observed: ${[...kinds].sort().join(", ")}`).toEqual([]);
  });
});
