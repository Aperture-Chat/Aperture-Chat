type RefusedField = { type?: unknown; loc?: unknown; msg: string; ctx?: Record<string, unknown> };

/** The server's list of refused fields as sentences a person can act on; null
 * when `detail` is not such a list. */
export function refusedFields(detail: unknown): string | null {
  if (!Array.isArray(detail)) return null;
  const refused = detail.filter(
    (item): item is RefusedField => typeof item === "object" && item !== null && typeof item.msg === "string",
  );
  return refused.length > 0 ? [...new Set(refused.map(sentence))].join(" ") : null;
}

function sentence({ type, loc, msg, ctx }: RefusedField): string {
  const label = fieldLabel(loc);
  const least = Number(ctx?.min_length ?? 1);
  if (type === "missing" || (type === "string_too_short" && least <= 1)) return `${label ?? "This"} is required.`;
  if (type === "string_too_short") return `${label ?? "This"} needs at least ${least} characters.`;
  if (type === "string_too_long") {
    return `${label ?? "This"} ${ctx?.max_length ? `can have at most ${ctx.max_length} characters` : "is too long"}.`;
  }
  const said = withFullStop(msg.replace(/^Value error, /, ""));
  return type === "value_error" || !label ? said : `${label}: ${said}`;
}

/** "display_name" as "Display name". The path starts with where the field was
 * sent ("body") and may end in a list position. */
function fieldLabel(loc: unknown): string | null {
  const name = Array.isArray(loc) ? loc.slice(1).filter((part) => typeof part === "string").at(-1) : undefined;
  if (!name) return null;
  const words = name.replaceAll("_", " ");
  return words[0].toUpperCase() + words.slice(1);
}

const withFullStop = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
