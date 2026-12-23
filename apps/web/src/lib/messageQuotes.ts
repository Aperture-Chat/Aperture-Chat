/** A message that asks about a passage of a reply carries the passage as a
 * quote ahead of the question: marked line by line, so neither the model nor a
 * reader can take the quoted words for the person's own. */

const INTRO = "About this part of the reply:";

export function messageWithQuotes(quotes: ReadonlyArray<{ text: string }>, question: string): string {
  if (quotes.length === 0) return question;
  const passages = quotes.map(({ text }) => text.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n"));
  return [INTRO, ...passages, question].filter(Boolean).join("\n\n");
}

/** The passages and the question of a sent message, to show them apart. Only
 * messages put together above are taken apart; a typed ">" stays as typed. */
export function splitMessageQuotes(content: string): { quotes: string[]; text: string } {
  const quotes: string[] = [];
  if (!content.startsWith(`${INTRO}\n\n>`)) return { quotes, text: content };
  let rest = content.slice(INTRO.length + 2);
  for (let block = /^(?:>.*(?:\n|$))+/.exec(rest); block; block = /^(?:>.*(?:\n|$))+/.exec(rest)) {
    quotes.push(block[0].trimEnd().split("\n").map((line) => line.replace(/^> ?/, "")).join("\n"));
    rest = rest.slice(block[0].length).replace(/^\n/, "");
  }
  return { quotes, text: rest };
}
