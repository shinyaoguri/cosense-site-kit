import { describe, expect, it, vi } from "vitest";

// Simulate a scrapbox-parser upgrade that emits node/block types this core
// version doesn't know. The real parser is used for everything else.
vi.mock("@progfay/scrapbox-parser", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@progfay/scrapbox-parser")>();
  return {
    ...actual,
    parse: (text: string, opts: Parameters<typeof actual.parse>[1]) => {
      if (!text.includes("@@future@@")) return actual.parse(text, opts);
      return [
        { type: "title", text: "Title" },
        {
          indent: 0,
          type: "line",
          nodes: [
            { type: "plain", raw: "before ", text: "before " },
            { type: "futureInline", raw: "[~ shiny]" },
          ],
        },
        { indent: 0, type: "futureBlock" },
      ];
    },
  };
});

const { parseScrapboxText } = await import("../src/parse/scrapbox");
const { normalizePage } = await import("../src/source/cosense/normalize");

describe("unsupported upstream notation", () => {
  it("keeps an unknown inline node as its raw text instead of dropping it", () => {
    const { blocks } = parseScrapboxText("Title\n@@future@@", "demo");
    expect(blocks).toEqual([
      {
        type: "paragraph",
        children: [
          { type: "text", value: "before " },
          { type: "text", value: "[~ shiny]" },
        ],
      },
    ]);
  });

  it("records unknown node and block types", () => {
    const { unsupported } = parseScrapboxText("Title\n@@future@@", "demo");
    expect(unsupported).toEqual(["futureInline", "futureBlock"]);
  });

  it("records nothing for known notation", () => {
    const { unsupported } = parseScrapboxText(
      "Title\n[* bold] [/ it] `code` [$ x] #tag [Page] [https://e.example label]\n> quote\n1. one\n code:a.ts\n  x",
      "demo",
    );
    expect(unsupported).toEqual([]);
  });

  it("warns once per page from normalizePage", () => {
    const onWarn = vi.fn();
    normalizePage(
      {
        id: "p1",
        title: "Future page",
        updated: 0,
        created: 0,
        text: "Title\n@@future@@",
        links: [],
        image: null,
        descriptions: [],
        sourceUrl: "https://scrapbox.io/demo/Future_page",
      },
      "demo",
      { onWarn },
    );
    expect(onWarn).toHaveBeenCalledTimes(1);
    expect(onWarn.mock.calls[0]?.[0]).toContain('page "Future page"');
    expect(onWarn.mock.calls[0]?.[0]).toContain("futureInline, futureBlock");
  });
});
