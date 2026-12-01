import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { pythonInterpreterAssets } from "./pythonInterpreterAssets";

export default defineConfig({
  // The interpreter plugin tells the code under test which folder the build uses.
  plugins: [react(), pythonInterpreterAssets()],
  resolve: {
    // mammoth's node build cannot read the { arrayBuffer } uploads the
    // browser sends; tests must run the same browser bundle Vite serves.
    alias: [{ find: /^mammoth$/, replacement: "mammoth/mammoth.browser.js" }],
  },
  test: {
    // Training-generator regressions use node:test and run separately in CI.
    exclude: [...configDefaults.exclude, "scripts/**/*.test.cjs"],
    environment: "jsdom",
    setupFiles: "./src/test-setup.ts",
  },
});
