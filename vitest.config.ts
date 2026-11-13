import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    maxWorkers: 2,
    // Heavy integration suites finish in under 1 s alone but can exceed the
    // 5 s default while the full suite saturates both workers.
    testTimeout: 15_000,
    setupFiles: ["./src/test-utils/setup.ts"],
    exclude: ["**/node_modules/**", "**/cypress/**"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
