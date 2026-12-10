// @vitest-environment node
import { expect, test } from "vitest";
import { chunkFileName, vendorChunk } from "../../vite.config.ts";

test("React, Radix, and the icon set each get a file of their own", () => {
  expect(vendorChunk("/app/node_modules/react/index.js")).toBe("vendor-react");
  expect(vendorChunk("/app/node_modules/react-dom/cjs/react-dom-client.production.js")).toBe("vendor-react");
  expect(vendorChunk("/app/node_modules/scheduler/cjs/scheduler.production.js")).toBe("vendor-react");
  expect(vendorChunk("C:\\app\\node_modules\\react\\index.js")).toBe("vendor-react");
  expect(vendorChunk("/app/node_modules/@radix-ui/react-tabs/dist/index.mjs")).toBe("vendor-radix");
  expect(vendorChunk("/app/node_modules/lucide-react/dist/esm/icons/x.js")).toBe("vendor-icons");
});

test("everything else is left where the bundler puts it", () => {
  for (const id of [
    "/app/apps/web/src/App.tsx",
    "/app/node_modules/react-markdown/index.js",
    "/app/node_modules/katex/dist/katex.mjs",
    "/app/node_modules/mammoth/lib/index.js",
    "/app/apps/web/src/lib/react/helpers.ts",
  ]) {
    expect(vendorChunk(id)).toBeUndefined();
  }
});

test("a lazily loaded package named index is filed under the package's name", () => {
  const name = (facadeModuleId: string | null, moduleIds: string[] = [], chunkName = "index") =>
    chunkFileName({ name: chunkName, facadeModuleId, moduleIds });
  expect(name("/app/node_modules/mammoth/lib/index.js")).toBe("assets/mammoth-[hash].js");
  expect(name("C:\\app\\node_modules\\@scope\\pkg\\index.js")).toBe("assets/scope-pkg-[hash].js");
  // A CommonJS package behind an interop wrapper: the last module it runs is its entry.
  expect(name(null, ["\0commonjsHelpers.js", "/app/node_modules/underscore/modules/index.js", "/app/node_modules/mammoth/lib/index.js", "\0mammoth?commonjs-exports"])).toBe(
    "assets/mammoth-[hash].js",
  );
  expect(name("/app/apps/web/src/lib/index.ts", ["/app/apps/web/src/lib/index.ts"])).toBe("assets/[name]-[hash].js");
  expect(name(null)).toBe("assets/[name]-[hash].js");
  expect(name("/app/node_modules/x/index.js", [], "AdminConsole")).toBe("assets/[name]-[hash].js");
});
