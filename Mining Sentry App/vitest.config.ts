import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // The fields the app's bundle reads (Vite's browser defaults), then `main`. react-three-fiber,
  // drei and maath name their ES module builds only in `module`; without it the tests load
  // their CommonJS builds, which require three's deprecated CommonJS build.
  resolve: { mainFields: ["browser", "module", "jsnext:main", "jsnext", "main"] },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    // A page in jsdom takes seconds on a slow machine.
    testTimeout: 20000,
  },
});
