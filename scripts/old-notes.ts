/** One note file as Ri keeps it: a few facts at the top, then the words. */
export interface OldNote { id: string; title: string; at: string; status: string; author: string; pictures: number; thoughts: { mine: string; theirs: string }[] }

const plain = (text: string) => text
  .replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/<[^>]+>/g, "")
  .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*|__/g, "").replace(/(^|\s)\*(\S[^*]*\S|\S)\*(?=[\s.,;:!?]|$)/g, "$1$2").replace(/\\([^\w\s])/g, "$1").trim();
/** The page's own furniture, which nobody wrote: a status, a template's headings and links, and a chatbot's sign-off. */
const furniture = (text: string) => /^(status|author):/i.test(text) || /^(logs|overall thoughts|main takeaways)$/i.test(text) || /^\[?View: /.test(text) || /^would you like (a|me to) .*\?$/i.test(text) || !/[\p{L}\p{N}]/u.test(text);

/**
 * A note about a book, as the separate things it says. A line is one, with the lines indented under
 * it. Words all in quotation marks, or in a quote block, are the book's. Everything else is the person's.
 */
export function readOldNote(file: string): OldNote | null {
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(file);
  if (!parts) return null;
  const fact = (name: string) => (new RegExp(`^${name}: (.*)$`, "m").exec(parts[1])?.[1] ?? "").trim().replace(/^"(.*)"$/, "$1");
  const body = parts[2].replace(/<!--[\s\S]*?-->/g, "").replace(/<img[^>]*>/g, "");
  const thoughts: { text: string; quote: boolean; under: boolean }[] = [];
  let listed = false;
  for (const line of body.split("\n")) {
    if (!line.trim() || /^\s*(#{1,6}\s|---+\s*$)/.test(line)) { if (/^\s*#/.test(line)) listed = false; continue; }
    const bullet = /^(\s*)(?:[-*•]|\d+[.)])(?:\s+|$)/.exec(line), quote = /^\s*>\s?/.test(line);
    const indented = (bullet ? bullet[1] : /^\s*/.exec(line)![0]).replace(/\t/g, "    ").length >= 2;
    const numbered = /^\s*(\d+)[.)]\s/.exec(line)?.[1];
    const text = plain(line.replace(/^\s*>\s?/, "").replace(/^\s*(?:[-*•]|\d+[.)])(?:\s+|$)/, "").replace(/^[•\t ]+/, ""));
    if (!text || furniture(text)) continue;
    const last = thoughts[thoughts.length - 1];
    if (indented && bullet && listed && last) { last.text += `\n• ${text}`; continue; }
    // A numbered heading over its own points keeps its number, since the points follow it in order.
    thoughts.push({ text: numbered && !indented && /^\s*\d+\\?[.)]\s+\S/.test(line) && /\\/.test(line) ? `${numbered}. ${text}` : text, quote, under: indented });
    listed = !!bullet;
  }
  return {
    id: fact("id"), title: fact("title"), at: fact("createdAt"), status: /^\*\*Status:\*\*\s*(.+)$/m.exec(body)?.[1].trim() ?? "", author: /^\*\*Author:\*\*\s*(.+)$/m.exec(body)?.[1].trim() ?? "",
    pictures: (body.match(/!\[[^\]]*\]\([^)]*\)/g) ?? []).length,
    thoughts: thoughts.map(({ text, quote }) => {
      const quoted = /^[“"]([^“”"]+)[”"]\.?$/.exec(text);
      return quote || quoted ? { mine: "", theirs: quoted ? quoted[1] : text } : { mine: text, theirs: "" };
    }),
  };
}
