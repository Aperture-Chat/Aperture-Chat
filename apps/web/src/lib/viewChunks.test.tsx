import { afterEach, expect, test, vi } from "vitest";
import { AgentWorkspaceConsole, preloadViewChunk } from "./viewChunks";

afterEach(() => {
  vi.restoreAllMocks();
});

test("pointing at a rail link starts loading the page it leads to", () => {
  const preload = vi.spyOn(AgentWorkspaceConsole, "preload").mockResolvedValue({ default: () => null });
  preloadViewChunk("agents");
  expect(preload).toHaveBeenCalledTimes(1);
});

test("pointing at Chat, which is always loaded, does nothing", () => {
  expect(() => preloadViewChunk("chat")).not.toThrow();
});

test("an early load that fails is handled, and left for the page to retry when opened", () => {
  const failed = Promise.reject(new Error("offline"));
  const handled = vi.spyOn(failed, "catch");
  vi.spyOn(AgentWorkspaceConsole, "preload").mockReturnValue(failed);
  preloadViewChunk("agents");
  expect(handled).toHaveBeenCalledTimes(1);
  failed.catch(() => undefined);
});
