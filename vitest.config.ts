import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    // Fixture repos contain files named *.test.ts that are data, not tests.
    exclude: ["tests/fixtures/**", "node_modules/**"],
    environment: "node",
  },
});
