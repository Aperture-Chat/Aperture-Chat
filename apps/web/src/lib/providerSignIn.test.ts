import { afterEach, expect, test, vi } from "vitest";
import { startProviderSignIn } from "./providerSignIn";

const SIGNED = "https://provider.example.test/authorize?state=signed-by-the-server";

function blankWindow() {
  const opened = {
    opener: window as unknown,
    closed: false,
    location: { href: "about:blank" },
    close: vi.fn(() => {
      opened.closed = true;
    }),
  };
  return opened;
}

afterEach(() => {
  vi.restoreAllMocks();
});

test("the window opens during the call, is cut off from this page, and ends at the signed address", async () => {
  const opened = blankWindow();
  const open = vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);
  const requestUrl = vi.fn(async () => {
    // The blank window already exists by the time the server is asked.
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(opened.opener).toBeNull();
    return SIGNED;
  });

  expect(await startProviderSignIn(requestUrl)).toEqual({ outcome: "started" });
  expect(requestUrl).toHaveBeenCalledOnce();
  expect(opened.location.href).toBe(SIGNED);
  expect(opened.close).not.toHaveBeenCalled();
});

test("a window the browser never opened is reported as blocked", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  expect(await startProviderSignIn(async () => SIGNED)).toEqual({ outcome: "blocked" });
});

test("a window closed before the address arrived is reported as blocked and is not sent anywhere", async () => {
  const opened = blankWindow();
  vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);
  const outcome = await startProviderSignIn(async () => {
    opened.closed = true;
    return SIGNED;
  });
  expect(outcome).toEqual({ outcome: "blocked" });
  expect(opened.location.href).toBe("about:blank");
});

test("a refusal closes the blank window and carries the server's reason", async () => {
  const opened = blankWindow();
  vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);
  const outcome = await startProviderSignIn(async () => {
    throw new Error("This action has no client ID.");
  });
  expect(outcome).toEqual({ outcome: "refused", reason: "This action has no client ID." });
  expect(opened.close).toHaveBeenCalledOnce();
  expect(opened.location.href).toBe("about:blank");
});

test("a refusal is reported even when the window was blocked too", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  const outcome = await startProviderSignIn(async () => {
    throw new Error("Only administrators can do this.");
  });
  expect(outcome).toEqual({ outcome: "refused", reason: "Only administrators can do this." });
});

test.each([["a thrown value that is not an error", "no words"], ["an error with no message", new Error("")]])(
  "a refusal that is %s still says something",
  async (_label, thrown) => {
    vi.spyOn(window, "open").mockReturnValue(null);
    const outcome = await startProviderSignIn(async () => {
      throw thrown;
    });
    expect(outcome).toEqual({ outcome: "refused", reason: "Unknown error." });
  },
);

test("a browser that keeps the opener read-only still starts sign-in", async () => {
  const opened = blankWindow();
  Object.defineProperty(opened, "opener", {
    get: () => window,
    set: () => {
      throw new Error("read-only");
    },
  });
  vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);
  expect(await startProviderSignIn(async () => SIGNED)).toEqual({ outcome: "started" });
  expect(opened.location.href).toBe(SIGNED);
});

test.each(["javascript:alert(1)", "data:text/html,<p>x</p>", "/relative/path", "", "ftp://files.example.test/x"])(
  "an address that is not a web address (%j) is never opened, whatever the server sent",
  async (address) => {
    const opened = blankWindow();
    vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);

    expect(await startProviderSignIn(async () => address)).toEqual({
      outcome: "refused",
      reason: "The sign-in address is not a web address.",
    });
    expect(opened.location.href).toBe("about:blank");
    expect(opened.close).toHaveBeenCalledOnce();
  },
);

test("a plain http address on a private network is still a web address", async () => {
  const opened = blankWindow();
  vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);

  expect(await startProviderSignIn(async () => "http://id.internal.example/authorize")).toEqual({ outcome: "started" });
  expect(opened.location.href).toBe("http://id.internal.example/authorize");
});
