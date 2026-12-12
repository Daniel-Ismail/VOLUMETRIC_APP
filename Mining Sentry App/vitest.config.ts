import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // react-three-fiber names its ES module build only in `module`: take that one, as the app does.
  resolve: { mainFields: ["module", "jsnext:main", "jsnext", "main"] },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
  },
});
