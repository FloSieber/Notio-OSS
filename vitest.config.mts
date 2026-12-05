import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./src/test/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    exclude: [
      "src/features/pages/page-repository.integration.test.ts",
      "src/features/databases/database-repository.integration.test.ts",
      "src/features/auth/auth.integration.test.ts",
      "src/features/workspaces/workspace.integration.test.ts",
      "src/features/collaboration/collaboration.integration.test.ts",
      "src/features/search/search.integration.test.ts",
      "src/features/comments/page-comment-repository.integration.test.ts",
    ],
    setupFiles: ["./vitest.setup.ts"],
    clearMocks: true,
  },
});