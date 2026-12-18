import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/server/test/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**", "**/dist/**"],
    hookTimeout: 30000,
    testTimeout: 30000,
  },
});
