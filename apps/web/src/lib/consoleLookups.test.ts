import { expect, test, vi } from "vitest";
import { modelNameLookup, previewTextByItem } from "./consoleLookups";
import * as markdown from "./markdown";

test("a model name lookup answers as a search from the front of the catalog would", () => {
  const models = [
    { id: "m-1", name: "First" },
    { id: "m-2", name: "" },
    { id: "m-1", name: "Duplicate" },
  ];
  const lookup = modelNameLookup(models);
  for (const id of ["m-1", "m-2", "missing"]) {
    expect(lookup(id)).toBe(models.find((model) => model.id === id)?.name ?? id);
  }
});

test("each feedback preview is worked out once, however often it is read", () => {
  const spy = vi.spyOn(markdown, "markdownToPreviewText");
  // The empty preview converts to an empty string, which must still count as worked out.
  const items = [{ message_preview: "**Bold** reply" }, { message_preview: "Plain" }, { message_preview: "" }];
  const preview = previewTextByItem(items);
  spy.mockClear();
  for (let read = 0; read < 3; read += 1) {
    expect(items.map(preview)).toEqual(items.map((item) => markdown.markdownToPreviewText(item.message_preview)));
  }
  // Only the comparison above converts; the lookup itself does not.
  expect(spy).toHaveBeenCalledTimes(9);
  spy.mockRestore();
});

test("an item that was not in the list still gets its preview", () => {
  const preview = previewTextByItem<{ message_preview: string }>([]);
  expect(preview({ message_preview: "_late_ item" })).toBe(markdown.markdownToPreviewText("_late_ item"));
});
