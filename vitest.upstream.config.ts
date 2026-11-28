import { defineConfig } from "vitest/config";

// Upstream canary tests (#216): hit the live Cosense API, so they're kept out
// of `npm test` / CI and run on a schedule by .github/workflows/upstream-canary.yml.
export default defineConfig({
  test: {
    name: "upstream",
    include: ["packages/*/test/upstream/**/*.canary.ts"],
    environment: "node",
    testTimeout: 30_000,
  },
});
