import { expect, test } from "vitest";
import {
  inlineMarkdownToHtml,
  isMermaidBlock,
  isStewardDiagramBlock,
  isVisualDiagramBlock,
  markdownToDocumentHtml,
  markdownToPlainText,
  markdownToPreviewText,
  mermaidDiagramSource,
  parseMarkdownBlocks,
  replaceDiagramFence,
  unwrapFullDocumentFence,
  resolveDiagramBlock,
} from "./markdown";

test("a reply wrapped entirely in a code fence renders as a document, not a code block", () => {
  const reply = "```markdown\n# Memo\n\n**To:** All Staff\n\nBody paragraph.\n```";
  const html = markdownToDocumentHtml(reply);
  expect(html).toContain("<h1>Memo</h1>");
  expect(html).toContain("<strong>To:</strong>");
  expect(html).not.toContain("document-code-block");
});

test("inner code fences are preserved when the reply is not fully fenced", () => {
  const reply = "# Notes\n\n```python\nprint('hi')\n```\n\nAfter.";
  const html = markdownToDocumentHtml(reply);
  expect(html).toContain("document-code-block");
  expect(html).toContain("print('hi')");
});

test("pipe tables render as editable document tables", () => {
  const reply = "| Phase | Owner |\n|---|---|\n| Intake | Taylor |\n| Review | Legal |";
  const html = markdownToDocumentHtml(reply);
  expect(html).toContain('<table class="document-data-table">');
  expect(html).toContain("<th>Phase</th>");
  expect(html).toContain("<td>Taylor</td>");
  expect(html).not.toContain("|---|---|");
});

test("unwrapFullDocumentFence leaves replies containing nested fences alone", () => {
  const reply = "```\nouter\n```python\ninner\n```\n```";
  expect(unwrapFullDocumentFence(reply)).toBe(reply);
});

test("unwrapFullDocumentFence does not unwrap a reply that is only a diagram fence", () => {
  const mermaid = "```mermaid\ntimeline\n    1989 : Cold fusion announced\n```";
  expect(unwrapFullDocumentFence(mermaid)).toBe(mermaid);
  const tagged = "```timeline\n1989 : Cold fusion announced\n```";
  expect(unwrapFullDocumentFence(tagged)).toBe(tagged);
});

test("preserves underscores and query strings inside document hyperlinks", () => {
  const url = "https://example.com/crew_portrait_file?source=draft_view";
  const html = markdownToDocumentHtml(`[Crew source](${url})`);

  expect(html).toContain(`href="${url.replace("&", "&amp;")}"`);
  expect(html).not.toContain("<em>portrait");
  expect(markdownToPlainText(`[Crew source](${url})`)).toContain(url);
});

test("renders protected root-relative document links", () => {
  const html = markdownToDocumentHtml(
    "[Preserved citation](/api/drafts/preserved-assets/link-1)",
  );

  expect(html).toContain('href="/api/drafts/preserved-assets/link-1"');
});

test("a picture with a title inside a sentence or table cell renders as a picture", () => {
  const sentence = markdownToDocumentHtml(
    'The harbor ![Harbor](/api/drafts/preserved-assets/image-1 "Harbor (at dawn)") at first light.',
  );
  expect(sentence).toContain('<img class="document-inline-image" src="/api/drafts/preserved-assets/image-1" alt="Harbor">');
  expect(sentence).not.toContain("![");
  const cell = markdownToDocumentHtml(
    '| Place | Picture |\n|---|---|\n| Harbor | ![Harbor](https://example.com/harbor.jpg "Harbor") |',
  );
  expect(cell).toContain('<img class="document-inline-image" src="https://example.com/harbor.jpg" alt="Harbor">');
  expect(markdownToPlainText('See ![Harbor](https://example.com/harbor.jpg "Harbor") here.')).toBe(
    "See [Image: Harbor] https://example.com/harbor.jpg here.",
  );
});

test("a picture this platform serves is never swapped for a guess from its words", () => {
  const standIn = markdownToDocumentHtml("![Artemis II crew portrait](/api/drafts/preserved-assets/image-1)");
  expect(standIn).toContain('src="/api/drafts/preserved-assets/image-1"');
  const inline = markdownToDocumentHtml("Our crew: ![Artemis crew](/api/chat/generated-images/abc.jpg?token=v1.x) today.");
  expect(inline).toContain('src="/api/chat/generated-images/abc.jpg?token=v1.x"');
  expect(inline).not.toContain("wikimedia");
});

test("inline markdown images render inside document tables", () => {
  const reply =
    "| France | Argentina |\n|---|---|\n| ![Kylian Mbappé](https://example.com/mbappe.jpg) | ![Lionel Messi](https://example.com/messi.jpg) |";
  const html = markdownToDocumentHtml(reply);
  expect(html).toContain(
    '<img class="document-inline-image" src="https://example.com/mbappe.jpg" alt="Kylian Mbappé">',
  );
  expect(html).not.toContain("![Kylian");
});

test("plain text export describes inline images instead of dropping them", () => {
  const text = markdownToPlainText(
    "Star: ![Lionel Messi](https://example.com/messi.jpg) decides finals",
  );
  expect(text).toContain("[Image: Lionel Messi] https://example.com/messi.jpg");
});

test("double-dollar and bracket display blocks parse as math with source preserved", () => {
  const blocks = parseMarkdownBlocks("$$E = mc^2$$\n\n\\[\n\\frac{a}{b}\n\\]");
  expect(blocks).toEqual([
    { kind: "math", source: "$$E = mc^2$$", math: "E = mc^2" },
    { kind: "math", source: "\\[\n\\frac{a}{b}\n\\]", math: "\\frac{a}{b}" },
  ]);
});

test("multi-line double-dollar blocks close on a bare $$ line", () => {
  const blocks = parseMarkdownBlocks("$$\nx^2 + y^2 = z^2\n$$");
  expect(blocks).toEqual([
    { kind: "math", source: "$$\nx^2 + y^2 = z^2\n$$", math: "x^2 + y^2 = z^2" },
  ]);
});

test("display math containing pipes never becomes a table", () => {
  const blocks = parseMarkdownBlocks("$$|a| + |b| = c$$");
  expect(blocks).toEqual([{ kind: "math", source: "$$|a| + |b| = c$$", math: "|a| + |b| = c" }]);
});

test("single-dollar amounts and unterminated openers stay prose", () => {
  const blocks = parseMarkdownBlocks("The deal is $5M or $6M.\n\n$$x + 1\nnever closed");
  expect(blocks).toEqual([
    { kind: "paragraph", lines: ["The deal is $5M or $6M."] },
    { kind: "paragraph", lines: ["$$x + 1", "never closed"] },
  ]);
});

test("document HTML and plain text keep display math as honest source", () => {
  expect(markdownToDocumentHtml("$$E = mc^2$$")).toBe("<p>$$E = mc^2$$</p>");
  expect(markdownToPlainText("$$E = mc^2$$")).toBe("$$E = mc^2$$");
});

test("preview text reads TeX math as prose instead of delimited source", () => {
  expect(
    markdownToPreviewText(
      "\\[ \\boxed{E=mc^2} \\] Mass–energy equivalence. \\(E\\) = rest energy. \\(c\\) = the speed of light...",
    ),
  ).toBe("E=mc² Mass–energy equivalence. E = rest energy. c = the speed of light...");
  expect(markdownToPreviewText("$$E = \\frac{m v^{2}}{2}$$")).toBe("E = (m v²)/2");
  expect(markdownToPreviewText("Solve \\(\\frac{E}{c^2} \\times \\sqrt{x+1}\\) for \\(\\Delta t\\).")).toBe(
    "Solve E/c² × √(x+1) for Δ t.",
  );
  expect(markdownToPreviewText("$$|a| + |b| = c$$")).toBe("|a| + |b| = c");
  // Single dollars are finance prose, never math.
  expect(markdownToPreviewText("The deal is $5M or $6M.")).toBe("The deal is $5M or $6M.");
});

test("preview text drops HTML tags and decodes entities", () => {
  expect(
    markdownToPreviewText("<p>First&nbsp;line</p><p>Second <strong>bold</strong> &amp; <em>calm</em></p>"),
  ).toBe("First line Second bold & calm");
  expect(markdownToPreviewText("Line one<br>Line two &lt;tag&gt; &#8220;quoted&#x201D;")).toBe(
    "Line one Line two <tag> “quoted”",
  );
  // A comparison is prose, not a tag.
  expect(markdownToPreviewText("Use a < b and c > d.")).toBe("Use a < b and c > d.");
});

test("preview text cleans markdown left behind in flattened one-line previews", () => {
  expect(
    markdownToPreviewText(
      "Artemis II Student Name: Date: August 2, 2026 --- ## Introduction More than **fifty** years later...",
    ),
  ).toBe("Artemis II Student Name: Date: August 2, 2026 Introduction More than fifty years later...");
  expect(
    markdownToPreviewText(
      "See [the report](https://example.test/wiki/Report_(2026)) and ![Crew photo](https://example.test/crew.png) [K1] for ~~old~~ __new__ `data`.",
    ),
  ).toBe("See the report and Crew photo for old new data.");
  expect(markdownToPreviewText("| Name | Role |\n| --- | :---: |\n| Ada | Pilot |")).toBe(
    "Name Role Ada Pilot",
  );
  expect(markdownToPreviewText("# Heading\n\n- first item\n- second item\n\n> quoted note")).toBe(
    "Heading first item second item quoted note",
  );
  expect(markdownToPreviewText("C# tips and issue #42")).toBe("C# tips and issue #42");
});

test("mermaid fences become document diagram figures without mermaid source text", () => {
  const html = markdownToDocumentHtml("# Bracket\n\n```mermaid\nflowchart LR\n  A --> B\n```");
  expect(html).toContain('class="document-media-block document-diagram-figure"');
  expect(html).toContain(`data-diagram-source="${encodeURIComponent("flowchart LR\n  A --> B")}"`);
  expect(html).toContain("document-diagram-pending");
  expect(html).not.toContain("document-diagram-source");
  expect(html).not.toContain(">flowchart LR");
  expect(markdownToDocumentHtml("```python\nprint('hi')\n```")).not.toContain(
    "document-diagram-figure",
  );
});

test("timeline language tags and plantuml fences are diagram figures, not code", () => {
  expect(isMermaidBlock("timeline", "1989 : Cold fusion announced")).toBe(true);
  expect(mermaidDiagramSource("1989 : Cold fusion announced", "timeline")).toBe(
    "timeline\n1989 : Cold fusion announced",
  );
  expect(isVisualDiagramBlock("plantuml", "@startuml\nA --> B\n@enduml")).toBe(true);
  const html = markdownToDocumentHtml("```timeline\n1989 : Cold fusion announced\n```");
  expect(html).toContain("document-diagram-figure");
  expect(html).toContain("document-diagram-pending");
  expect(html).not.toContain("1989 : Cold fusion announced");
});

test("replaceDiagramFence swaps only the matching diagram block", () => {
  const content = [
    "Intro prose.",
    "",
    "```mermaid",
    "flowchart LR",
    "  A --> B",
    "```",
    "",
    "```python",
    "print('hi')",
    "```",
    "",
    "```mermaid",
    "flowchart LR",
    "  C --> D",
    "```",
  ].join("\n");
  const next = replaceDiagramFence(content, "flowchart LR\n  C --> D", "flowchart LR\n  C --> E");
  expect(next).toContain("  C --> E");
  expect(next).toContain("  A --> B");
  expect(next).toContain("print('hi')");
  expect(next).not.toContain("C --> D");
});

test("replaceDiagramFence matches untagged mermaid fences and stripped language lines", () => {
  const untagged = "```\nflowchart TD\n  A --> B\n```";
  expect(replaceDiagramFence(untagged, "flowchart TD\n  A --> B", "flowchart TD\n  A --> C")).toContain("A --> C");
  const repeated = "```mermaid\nmermaid\nflowchart TD\n  A --> B\n```";
  expect(replaceDiagramFence(repeated, "flowchart TD\n  A --> B", "flowchart TD\n  A --> C")).toContain("A --> C");
});

test("replaceDiagramFence returns null when nothing matches", () => {
  expect(replaceDiagramFence("no diagrams here", "flowchart LR\n  A --> B", "x")).toBeNull();
  expect(replaceDiagramFence("```mermaid\nflowchart LR\n  A --> B\n```", "flowchart LR\n  Z --> Q", "x")).toBeNull();
});

test("steward-diagram fences become structure diagram figures in documents", () => {
  const body = '{"rows": [[{"id": "a", "title": "Box A"}]], "edges": []}';
  const html = markdownToDocumentHtml(`# Plan\n\n\`\`\`steward-diagram\n${body}\n\`\`\``);
  expect(html).toContain('class="document-media-block document-diagram-figure"');
  expect(html).toContain('data-diagram-kind="structure"');
  expect(html).toContain(`data-diagram-source="${encodeURIComponent(body)}"`);
  expect(html).toContain("document-diagram-pending");
  expect(html).not.toContain("document-diagram-source");
  expect(markdownToDocumentHtml("```json\n{}\n```")).not.toContain("data-diagram-kind");
});

test("real YAML diagram specs become structure figures while ordinary YAML stays code", () => {
  const body = `title: YAML Organization
rows:
  - cards:
      - id: owner
        title: Platform Owner
  - cards:
      - id: admin
        title: Tenant Admin
edges:
  - from: owner
    to: admin`;
  expect(isStewardDiagramBlock("yaml", body)).toBe(true);
  const html = markdownToDocumentHtml(`\`\`\`yaml\n${body}\n\`\`\``);
  expect(html).toContain('data-diagram-kind="structure"');
  expect(html).toContain(`data-diagram-source="${encodeURIComponent(body)}"`);
  expect(html).not.toContain("Platform Owner");

  const ordinary = markdownToDocumentHtml("```yaml\nservice: aperture\nreplicas: 2\n```");
  expect(ordinary).toContain("service: aperture");
  expect(ordinary).not.toContain("data-diagram-kind");
});

test("categorized research JSON becomes a document visual while ordinary JSON stays code", () => {
  const summary = JSON.stringify({
    search_completed: "2026-08-29",
    outcome: "not achieved",
    established_research: ["organoids", "disease models", "small tissues"],
    clinical_evaluation: ["islets", "retinal sheets", "cardiac muscle"],
  });

  expect(isStewardDiagramBlock("json", summary)).toBe(true);
  const html = markdownToDocumentHtml(`\`\`\`json\n${summary}\n\`\`\``);
  expect(html).toContain('data-diagram-kind="structure"');
  expect(html).not.toContain("document-code-block");

  expect(isStewardDiagramBlock("json", '{"replicas":2,"regions":["us-east-1"]}')).toBe(false);
});

test("one resolver decides diagrams for every fence notation", () => {
  expect(resolveDiagramBlock("mermaid", "flowchart LR\n  A --> B")).toMatchObject({ kind: "mermaid" });
  expect(resolveDiagramBlock("dot", 'digraph { a -> b }')).toMatchObject({ kind: "mermaid", converted: true });
  expect(resolveDiagramBlock("", "@startuml\nA -> B: hi\n@enduml")?.source).toContain("sequenceDiagram");
  const drawing = resolveDiagramBlock("text", "Core → Vessel → Pump\n\nHeat moves by convection and radiation.");
  expect(drawing).toMatchObject({ kind: "mermaid", converted: true });
  expect(drawing?.notes).toEqual(["Heat moves by convection and radiation."]);
  expect(resolveDiagramBlock("aperture-diagram", '{"rows":[[{"id":"a","title":"A"}]]}')?.kind).toBe("structure");
  expect(resolveDiagramBlock("python", "graph = 'TD'")).toBeNull();
  expect(resolveDiagramBlock("text", "INFO request -> /api/chat (200)")).toBeNull();
  expect(resolveDiagramBlock("hermes-memory", "A → B → C")).toBeNull();
});

test("tilde fences and ```markdown wrappers with inner diagrams parse as written", () => {
  expect(parseMarkdownBlocks("~~~mermaid\nflowchart LR\n  A --> B\n~~~")[0]).toMatchObject({
    kind: "code",
    language: "mermaid",
  });
  const wrapped = "```markdown\n# Report\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nAfter.\n```";
  const blocks = parseMarkdownBlocks(wrapped);
  expect(blocks).toHaveLength(1);
  expect(blocks[0]).toMatchObject({ kind: "code", language: "markdown" });
  // Drafts unwrap the document and keep its diagram as a diagram figure.
  const html = markdownToDocumentHtml(wrapped);
  expect(html).toContain("<h1>Report</h1>");
  expect(html).toContain("document-diagram-figure");
  expect(html).toContain("<p>After.</p>");
});

test("a longer closing fence is required to close a longer opener", () => {
  const blocks = parseMarkdownBlocks("````md\n```js\nx()\n```\n````\n\nTail");
  expect(blocks[0]).toMatchObject({ kind: "code", text: "```js\nx()\n```" });
  expect(blocks[1]).toMatchObject({ kind: "paragraph" });
});

test("editing a converted drawing saves Mermaid under a mermaid fence", () => {
  const content = "Intro\n\n```text\nCore → Vessel → Pump\n```\n\nOutro";
  const resolved = resolveDiagramBlock("text", "Core → Vessel → Pump")!;
  const next = replaceDiagramFence(content, resolved.source, "flowchart LR\n  A --> B");
  expect(next).toBe("Intro\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nOutro");
});

test("Drafts get diagram figures for text drawings, with their notes", () => {
  const html = markdownToDocumentHtml("Intro\n\n```text\nCore → Vessel → Pump\n\nHeat moves by convection.\n```\n\nOutro");
  expect(html).toContain("document-diagram-figure");
  expect(html).toContain(`data-diagram-notes="${encodeURIComponent("Heat moves by convection.")}"`);
  expect(html).not.toContain("document-code-block");
});

test("document conversion keeps section levels and signature lines", () => {
  const html = markdownToDocumentHtml(
    "# AGREEMENT\n\n## ARTICLE 1. SERVICES\n\n### 1.1 Scope\n\n#### (a) Detail\n\nVery truly yours,\n\n______________________\n[Attorney Name]\n\n---\n\nExhibit text.",
  );
  expect(html).toContain("<h1>AGREEMENT</h1><h2>ARTICLE 1. SERVICES</h2><h3>1.1 Scope</h3><h4>(a) Detail</h4>");
  // A line of underscores is the rule a signature goes on, with the name
  // under it, not a page break; a --- line still is one.
  expect(html).toContain("<p>______________________<br>[Attorney Name]</p>");
  expect(html.match(/document-page-break/g)).toHaveLength(1);
});

// The shape a model writes for "top five" answers: each numbered headline
// followed by its own paragraph. Every item after the first used to restart
// at 1 because the number it was written with was thrown away.
test("a numbered list broken up by paragraphs keeps the numbers it was written with", () => {
  const blocks = parseMarkdownBlocks("1. **First**\n   Body one.\n\n2. **Second**\n   Body two.\n\n3. **Third**\n   Body three.");
  expect(blocks.filter((block) => block.kind === "list")).toEqual([
    { kind: "list", ordered: true, start: 1, items: ["**First**"] },
    { kind: "list", ordered: true, start: 2, items: ["**Second**"] },
    { kind: "list", ordered: true, start: 3, items: ["**Third**"] },
  ]);
});

test("an unbroken numbered list is one list that starts at its first number", () => {
  expect(parseMarkdownBlocks("4. Four\n5. Five\n6. Six")).toEqual([
    { kind: "list", ordered: true, start: 4, items: ["Four", "Five", "Six"] },
  ]);
});

test("a bulleted list carries no start number", () => {
  expect(parseMarkdownBlocks("- One\n- Two")).toEqual([{ kind: "list", ordered: false, items: ["One", "Two"] }]);
});

test("a number too long to be a list marker stays ordinary text", () => {
  expect(parseMarkdownBlocks("12345678901. Not a list")).toEqual([
    { kind: "paragraph", lines: ["12345678901. Not a list"] },
  ]);
});

test("a picture that is also a link arrives in a draft as the picture inside its link", () => {
  const html = markdownToDocumentHtml("[![Linked chart](/api/chat/generated-images/c.jpg?token=v1.x)](https://example.test/report)");
  expect(html).not.toContain("APERTUREPROTECTEDLINK");
  const template = document.createElement("template");
  template.innerHTML = html;
  const image = template.content.querySelector("a[href='https://example.test/report'] img");
  expect(image?.getAttribute("src")).toContain("/api/chat/generated-images/c.jpg?token=v1.x");
  expect(image?.getAttribute("alt")).toBe("Linked chart");
});

test("a picture that is also a link keeps both in plain text", () => {
  const text = markdownToPlainText("Intro [![Chart](https://example.test/c.png)](https://example.test/report)");
  expect(text).not.toContain("APERTUREPROTECTEDLINK");
  expect(text).toContain("[Image: Chart] https://example.test/c.png");
  expect(text).toContain("https://example.test/report");
});

test("a link with a title is a link, and an address's /api/ may be in capitals", () => {
  expect(inlineMarkdownToHtml('See [Source](https://example.test/a "Official Source").')).toBe(
    'See <a href="https://example.test/a" rel="noreferrer" target="_blank">Source</a>.',
  );
  expect(inlineMarkdownToHtml("![Plan](/API/Drafts/plan.png)")).toContain('<img class="document-inline-image" src="/API/Drafts/plan.png"');
  expect(inlineMarkdownToHtml("[Plan](/API/Drafts/plan)")).toContain('<a href="/API/Drafts/plan"');
});

test("a picture or link title may be in single quotes or parentheses, as markdown allows", () => {
  for (const title of ["'Harbor at dawn'", "(Harbor at dawn)", '"Harbor at dawn"']) {
    expect(markdownToDocumentHtml(`![Harbor](/api/drafts/preserved-assets/image-1 ${title})`)).toBe(
      '<figure class="document-image-figure"><img src="/api/drafts/preserved-assets/image-1" alt="Harbor"><figcaption>Harbor at dawn</figcaption></figure>',
    );
    expect(inlineMarkdownToHtml(`See ![Harbor](/api/x.png ${title}) and [plan](https://example.test/p ${title}).`)).toBe(
      'See <img class="document-inline-image" src="/api/x.png" alt="Harbor"> and <a href="https://example.test/p" rel="noreferrer" target="_blank">plan</a>.',
    );
    expect(markdownToPlainText(`[plan](https://example.test/p ${title})`)).toBe("plan https://example.test/p");
  }
});

test("one source is parsed once and every reader shares the same, unchangeable blocks", () => {
  const source = "## Plan\n\n- Read the lease\n- Mark the clauses\n\n```python\nprint(1)\n```";
  const first = parseMarkdownBlocks(source);
  expect(parseMarkdownBlocks(source)).toBe(first);
  expect(() => (first as unknown[]).push({ kind: "rule" })).toThrow(TypeError);
  expect(parseMarkdownBlocks(`${source}\n`)).not.toBe(first);
});

test("a fence's language and text are told apart however they split", () => {
  const flowchart = "graph TD\n  A-->B";
  expect(resolveDiagramBlock("mermaid", flowchart)?.kind).toBe("mermaid");
  expect(resolveDiagramBlock("python", flowchart)).toBeNull();
  expect(resolveDiagramBlock("mermaid", flowchart)).toBe(resolveDiagramBlock("mermaid", flowchart));
  // "7:mermaid" + text and "0:" + "7:mermaid…" must not share an answer.
  expect(resolveDiagramBlock("", `7:mermaid${flowchart}`)).not.toEqual(resolveDiagramBlock("mermaid", flowchart));
});
