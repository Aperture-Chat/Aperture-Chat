import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { pythonInterpreterAssets } from "./pythonInterpreterAssets";

/** Third-party code that changes far less often than the app gets its own
 * files, so a browser keeps them cached across deploys of the app. */
export function vendorChunk(id: string): string | undefined {
  const path = id.replaceAll("\\", "/");
  if (/\/node_modules\/(react|react-dom|scheduler)\//.test(path)) return "vendor-react";
  if (path.includes("/node_modules/@radix-ui/")) return "vendor-radix";
  if (path.includes("/node_modules/lucide-react/")) return "vendor-icons";
  return undefined;
}

/** A lazily loaded package whose entry file is index.js would be named
 * index-<hash>.js, like the app's own entry; name it after the package. The
 * package's own entry is the chunk's facade, or (for a CommonJS package
 * behind an interop wrapper) the last module it runs. */
export function chunkFileName(chunk: { name: string; facadeModuleId: string | null; moduleIds: readonly string[] }): string {
  if (chunk.name !== "index") return "assets/[name]-[hash].js";
  const packages = [chunk.facadeModuleId ?? "", ...[...chunk.moduleIds].reverse()]
    .map((id) => /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(id.replaceAll("\\", "/"))?.[1])
    .filter(Boolean);
  const pkg = packages[0];
  return pkg ? `assets/${pkg.replace("@", "").replace("/", "-")}-[hash].js` : "assets/[name]-[hash].js";
}

export default defineConfig({
  plugins: [react(), pythonInterpreterAssets()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: vendorChunk,
        chunkFileNames: chunkFileName,
      },
    },
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8000",
      "/v1": "http://127.0.0.1:8000",
      "/scim/v2": "http://127.0.0.1:8000",
      "/health": "http://127.0.0.1:8000",
    },
  },
});
