import { describe, expect, test } from "vitest";
import {
  PYTHON_PREVIEW_COLORS,
  PYTHON_RUN_LIMITS,
  pythonInterpreterUrl,
  pythonPreviewDocument,
  pythonPreviewPolicy,
} from "./pythonPreview";

const INTERPRETER = "https://chat.example/assets/pyodide-314.0.8/";

function build(code: string, extra: Partial<Parameters<typeof pythonPreviewDocument>[0]> = {}) {
  const html = pythonPreviewDocument({ code, filename: "tally.py", interpreterUrl: INTERPRETER, dark: false, ...extra });
  const page = new DOMParser().parseFromString(html, "text/html");
  const run = JSON.parse(page.getElementById("run-data")!.textContent!) as {
    code: string;
    filename: string;
    interpreterUrl: string;
    limits: { startSeconds: number; runSeconds: number; outputCharacters: number };
    worker: string;
  };
  const policy = page.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute("content")!;
  return { html, page, run, policy };
}

/** A policy as { directive: [sources] }. */
function directives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split(";").map((directive) => {
      const [name = "", ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

describe("the frame document", () => {
  test("the frame's own script can read back the code, the file name, the interpreter address, and the three limits", () => {
    const { run } = build("print('hello')\n");
    expect(run).toMatchObject({
      code: "print('hello')\n",
      filename: "tally.py",
      interpreterUrl: INTERPRETER,
      limits: { startSeconds: 60, runSeconds: 20, outputCharacters: 200_000 },
    });
    expect(PYTHON_RUN_LIMITS).toEqual({ startSeconds: 60, runSeconds: 20, outputCharacters: 200_000 });
    expect(run.worker).toContain("runPythonProgram");
  });

  test("code that holds a closing script tag stays data and comes back byte for byte", () => {
    const code = [
      'print("</script><img src=x onerror=alert(1)><script>alert(2)</script>")',
      "# <!-- <script> </SCRIPT >   & \" ' \\u003c",
      "",
    ].join("\n");
    const { page, run } = build(code, { filename: '</script><b id="planted">.py' });
    expect(run.code).toBe(code);
    expect(run.filename).toBe('</script><b id="planted">.py');
    // The data block and the frame's own script, and nothing the code planted.
    expect(page.querySelectorAll("script")).toHaveLength(2);
    expect(page.querySelector("img, b, #planted")).toBeNull();
    expect(page.body.querySelectorAll("*")).toHaveLength(6);
  });

  test("the status line is a status region, the output is named and reachable by keyboard, and Stop is a real button", () => {
    const { page } = build("print(1)");
    expect(page.getElementById("status")!.getAttribute("role")).toBe("status");
    const output = page.getElementById("output")!;
    expect(output.getAttribute("aria-label")).toBe("What the code printed");
    expect(output.getAttribute("tabindex")).toBe("0");
    const stop = page.getElementById("stop")!;
    expect([stop.tagName, stop.getAttribute("type"), stop.textContent]).toEqual(["BUTTON", "button", "Stop"]);
    expect(page.documentElement.getAttribute("lang")).toBe("en");
    expect(page.querySelector("style")!.textContent).toMatch(/#stop:focus-visible, #output:focus-visible \{ outline: 2px solid/);
  });

  test("output keeps its spaces and line breaks, and a long line wraps", () => {
    expect(build("print(1)").page.querySelector("style")!.textContent).toMatch(/#output \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere;/);
  });

  test("the text is no smaller than the canvas's own 13px source text", () => {
    const sizes = [...build("print(1)").page.querySelector("style")!.textContent!.matchAll(/font: (\d+)px/g)].map((match) => Number(match[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(13);
  });
});

describe("the frame's content policy", () => {
  const policy = directives(build("print(1)").policy);

  test("denies everything by default and grants nothing for images, fonts, media, frames, or objects", () => {
    expect(policy["default-src"]).toEqual(["'none'"]);
    for (const name of ["img-src", "font-src", "media-src", "frame-src", "child-src", "object-src", "manifest-src"]) {
      expect([name, policy[name]]).toEqual([name, undefined]);
    }
    expect(policy["form-action"]).toEqual(["'none'"]);
    expect(policy["base-uri"]).toEqual(["'none'"]);
  });

  test("lets the frame connect to the interpreter's folder and nowhere else", () => {
    expect(policy["connect-src"]).toEqual([INTERPRETER]);
  });

  test("allows a worker from a blob only, and inline styles only", () => {
    expect(policy["worker-src"]).toEqual(["blob:"]);
    expect(policy["style-src"]).toEqual(["'unsafe-inline'"]);
  });

  test("allows script from this document, a blob, and the interpreter's folder, with no wildcard host", () => {
    expect([...policy["script-src"]!].sort()).toEqual(["'unsafe-eval'", "'unsafe-inline'", "'wasm-unsafe-eval'", "blob:", INTERPRETER].sort());
    expect(build("print(1)").policy).not.toMatch(/\*|https?:(?!\/\/chat\.example\/assets\/pyodide-314\.0\.8\/)|data:/);
  });

  test("an address cannot add a source or a directive of its own", () => {
    const hostile = "https://chat.example/a;b, c\"d&quot;e<f>/\tscript-src\n*;";
    const built = build("print(1)", { interpreterUrl: hostile });
    const parsed = directives(built.policy);
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(policy).sort());
    expect(parsed["connect-src"]).toHaveLength(1);
    expect(parsed["script-src"]).toHaveLength(5);
    expect(built.policy).toBe(pythonPreviewPolicy(hostile));
    // A comma would start a second policy and cut the address short.
    expect(built.policy).not.toContain(",");
    expect(built.run.interpreterUrl).toBe(hostile);
  });
});

describe("the interpreter's address", () => {
  const folder = __PYTHON_INTERPRETER_FOLDER__;

  test("is the versioned folder the build copies the interpreter into", () => {
    expect(folder).toBe("assets/pyodide-314.0.8");
  });

  test.each([
    ["/", `https://chat.example/${folder}/`],
    ["/app", `https://chat.example/app/${folder}/`],
    ["/app/", `https://chat.example/app/${folder}/`],
    ["/deep/er//", `https://chat.example/deep/er/${folder}/`],
    ["./", `https://chat.example/${folder}/`],
    ["", `https://chat.example/${folder}/`],
  ])("with base path %j is %s", (base, expected) => {
    expect(pythonInterpreterUrl("https://chat.example", base)).toBe(expected);
  });
});

describe("the frame's colours", () => {
  const styleOf = (dark: boolean) => build("print(1)", { dark }).page.querySelector("style")!.textContent!;

  test("follow the workspace theme the document was built in", () => {
    expect(styleOf(false)).toContain(`background: ${PYTHON_PREVIEW_COLORS.light.page}`);
    expect(styleOf(false)).toContain("color-scheme: light");
    expect(styleOf(false)).not.toContain(PYTHON_PREVIEW_COLORS.dark.page);
    expect(styleOf(true)).toContain(`background: ${PYTHON_PREVIEW_COLORS.dark.page}`);
    expect(styleOf(true)).toContain("color-scheme: dark");
    expect(styleOf(true)).not.toContain(PYTHON_PREVIEW_COLORS.light.page);
  });

  test("give warnings and errors a colour of their own, apart from ordinary text", () => {
    for (const dark of [false, true]) {
      const color = dark ? PYTHON_PREVIEW_COLORS.dark : PYTHON_PREVIEW_COLORS.light;
      expect(styleOf(dark)).toContain(`#status[data-tone="warning"] { color: ${color.warning}; }`);
      expect(styleOf(dark)).toContain(`#status[data-tone="error"] { color: ${color.error}; }`);
      expect(styleOf(dark)).toContain(`.err { color: ${color.error}; }`);
      expect(new Set([color.ink, color.warning, color.error]).size).toBe(3);
    }
  });

  /** WCAG relative luminance contrast. */
  function contrast(first: string, second: string): number {
    const luminance = (hex: string) => {
      const [red, green, blue] = [1, 3, 5].map((at) => {
        const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
    };
    const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (lighter! + 0.05) / (darker! + 0.05);
  }

  test("every text colour is readable on both surfaces, in both themes", () => {
    for (const color of [PYTHON_PREVIEW_COLORS.light, PYTHON_PREVIEW_COLORS.dark]) {
      for (const text of [color.ink, color.error, color.warning]) {
        for (const surface of [color.page, color.bar]) {
          expect([text, surface, contrast(text, surface) >= 4.5]).toEqual([text, surface, true]);
        }
      }
      // The focus ring and the Stop button's edge are shapes, not text.
      expect(contrast(color.ring, color.page)).toBeGreaterThanOrEqual(3);
    }
  });
});
