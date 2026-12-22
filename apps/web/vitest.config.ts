import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next compiles JSX itself (tsconfig says "preserve"); tests need the automatic runtime so files don't import React.
  esbuild: { jsx: "automatic" },
  test: { environment: "node", include: ["lib/**/*.test.{ts,tsx}", "components/**/*.test.{ts,tsx}"] },
});
