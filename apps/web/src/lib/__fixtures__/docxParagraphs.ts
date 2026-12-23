import { readZip } from "../ooxmlZipRead";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** A .docx read back as Word reads it: the parts, parsed, and each
 * paragraph's words, style, and list position. */
export async function readDocx(bytes: Uint8Array) {
  const parts = await readZip(bytes);
  const xml = (name: string) => {
    const part = parts.get(name);
    if (!part) return null;
    const parsed = new DOMParser().parseFromString(new TextDecoder().decode(part), "application/xml");
    if (parsed.querySelector("parsererror")) throw new Error(`${name} is not well-formed XML`);
    return parsed;
  };
  const all = (root: Document | Element | null, tag: string) => Array.from(root?.getElementsByTagNameNS(W, tag) ?? []);
  const val = (element: Element | undefined, name = "val") => element?.getAttributeNS(W, name) ?? null;
  const numbering = xml("word/numbering.xml");
  const styles = xml("word/styles.xml");

  const listOf = (numId: string | null, level: number) => {
    const num = all(numbering, "num").find((item) => val(item, "numId") === numId);
    if (!num) return null;
    const abstractId = val(all(num, "abstractNumId")[0]);
    const abstract = all(numbering, "abstractNum").find((item) => val(item, "abstractNumId") === abstractId);
    const levelXml = all(abstract ?? null, "lvl").find((item) => val(item, "ilvl") === String(level));
    const override = all(num, "lvlOverride").find((item) => val(item, "ilvl") === String(level));
    const start = val(override ? all(override, "startOverride")[0] : all(levelXml ?? null, "start")[0]);
    return { id: numId, level, format: val(all(levelXml ?? null, "numFmt")[0]), start: Number(start) };
  };

  const text = (element: Element) =>
    Array.from(element.getElementsByTagNameNS(W, "*"))
      .map((node) => (node.localName === "t" ? node.textContent : node.localName === "br" ? "\n" : ""))
      .join("");

  const body = xml("word/document.xml");
  const paragraphs = all(body, "p").map((element) => {
    const numPr = all(element, "numPr")[0];
    return {
      element,
      text: text(element),
      style: val(all(element, "pStyle")[0]),
      list: numPr ? listOf(val(all(numPr, "numId")[0]), Number(val(all(numPr, "ilvl")[0]))) : null,
      indent: Number(val(all(element, "ind")[0], "left") ?? 0),
    };
  });
  return { parts, body, styles, numbering, paragraphs, all, val, text };
}
