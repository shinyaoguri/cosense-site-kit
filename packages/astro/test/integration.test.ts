import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineCosenseSite } from "@cosense-site-kit/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import cosense from "../src/integration";

// #261: the integration and the pages loader run the pipeline separately, so a
// failure only here used to publish every page without nav, home or redirects.
describe("astro:config:setup when the pipeline fails", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  let cacheDir: string;
  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "integration-"));
    fetchSpy.mockImplementation(async () => new Response("nope", { status: 404 }));
  });
  afterEach(async () => {
    fetchSpy.mockReset();
    await rm(cacheDir, { recursive: true, force: true });
  });

  async function setup(command: "build" | "dev") {
    const config = defineCosenseSite({
      site: { title: "T", baseUrl: "https://e.com" },
      source: { type: "cosense", project: "p" },
    });
    const updateConfig = vi.fn();
    const hook = cosense({ config, cacheDir }).hooks["astro:config:setup"];
    await hook?.({
      command,
      updateConfig,
      logger: { warn: vi.fn(), info: vi.fn() },
      addWatchFile: vi.fn(),
      config: { publicDir: new URL(`file://${cacheDir}/`) },
    } as never);
    return updateConfig;
  }

  it("fails astro build", async () => {
    await expect(setup("build")).rejects.toThrow(/404/);
  });

  it("keeps the dev server alive", async () => {
    expect(await setup("dev")).toHaveBeenCalled();
  });
});
