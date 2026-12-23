/** Blanks in a saved prompt, written as {{client_name}} by whoever saved it. */
const BLANK = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;

/** Each blank once, in the order it is read. */
export function promptBlanks(content: string): string[] {
  return [...new Set(Array.from(content.matchAll(BLANK), (match) => match[1]))];
}

const words = (name: string) => name.replace(/([a-z])([A-Z])/g, (_pair, end: string, start: string) => `${end} ${start.toLowerCase()}`).replace(/[_-]+/g, " ").trim();

export function blankLabel(name: string): string {
  const label = words(name);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** The prompt with its blanks filled in. One left empty reads "[client name]",
 * so both the person and the model can see that something is missing. */
export function fillPrompt(content: string, answers: Readonly<Record<string, string>>): string {
  return content.replace(BLANK, (_blank, name: string) => answers[name]?.trim() || `[${words(name)}]`);
}
