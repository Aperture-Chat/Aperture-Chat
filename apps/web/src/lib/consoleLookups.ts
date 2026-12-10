import { markdownToPreviewText } from "./markdown";

/** A model's display name by id, built once per catalog instead of searching
 * the whole catalog for every row. The first model with an id wins, as a
 * search from the front would; an unknown id shows as itself. */
export function modelNameLookup(models: readonly { id: string; name: string }[]): (modelId: string) => string {
  const names = new Map<string, string>();
  for (const model of models) {
    if (!names.has(model.id)) names.set(model.id, model.name);
  }
  return (modelId) => names.get(modelId) ?? modelId;
}

/** The plain-text preview of each feedback row, worked out once per list
 * rather than on every render of the console. */
export function previewTextByItem<T extends { message_preview: string }>(items: readonly T[]): (item: T) => string {
  const previews = new Map<T, string>();
  for (const item of items) previews.set(item, markdownToPreviewText(item.message_preview));
  return (item) => previews.get(item) ?? markdownToPreviewText(item.message_preview);
}
