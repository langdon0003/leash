// nexxo-fp: 0f0b29d1
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts", "evals/**/*.test.ts"],
    fileParallelism: false, // tests share one database
    testTimeout: 60_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      PGLITE_DIR: "memory://",
      AUTH_SECRET: "test-secret-test-secret-test-secret-xx",
    },
  },
});
