import { describe, expect, test } from "vitest";
import table from "./__fixtures__/accountCleaningDocuments.json";
import { sanitizeDocumentHtml } from "./draftRedline";

// The page's cleaning reads each document the way the account copy does
// (services/api/tests/test_draft_cleaning_table.py runs the same rows), so
// what a person sees is what is stored.
type Row = { name: string; html: string; keeps: string[]; drops: string[]; noAttribute?: string; attribute?: [string, string] };

function read(html: string) {
  const holder = document.createElement("template");
  holder.innerHTML = sanitizeDocumentHtml(html);
  const values = (name: string) => Array.from(holder.content.querySelectorAll(`[${name}]`)).map((element) => element.getAttribute(name));
  return { text: holder.content.textContent ?? "", values };
}

describe("the page keeps what the account copy keeps", () => {
  test.each((table.rows as Row[]).map((row) => [row.name, row] as const))("%s", (_name, row) => {
    const cleaned = read(row.html);
    for (const kept of row.keeps) expect(cleaned.text).toContain(kept);
    for (const dropped of row.drops) expect(cleaned.text).not.toContain(dropped);
    if (row.noAttribute) expect(cleaned.values(row.noAttribute)).toEqual([]);
    if (row.attribute) expect(cleaned.values(row.attribute[0]).map((value) => value?.trim())).toEqual([row.attribute[1]]);
  });
});
