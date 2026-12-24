import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { environment: "node", include: ["test/**/*.test.ts"], fileParallelism: false, testTimeout: 3_600_000, hookTimeout: 30_000 },
});
