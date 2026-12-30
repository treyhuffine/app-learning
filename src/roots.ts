/**
 * The words of a search, each cut back to its root, so "incentives" finds "incentive" and "learned"
 * finds "learning". A root is always the start of the word it came from, so a search with roots
 * finds everything the whole words would. Short words stay as they are.
 */
const ENDINGS = ["ies", "ied", "ing", "ed", "es", "s", "e", "y"];
export function roots(query: string): string[] {
  const words = query.toLowerCase().replace(/’/g, "'").split(/\s+/)
    // Punctuation around a word is how it was typed, not what to look for.
    .map((word) => word.replace(/^[^\p{L}\p{N}#$]+|[^\p{L}\p{N}%+#]+$/gu, "")).filter(Boolean).slice(0, 8);
  // Looking for only a mark, such as "?", finds the mark.
  if (!words.length) return query.trim() ? [query.trim().toLowerCase()] : [];
  return words.map((word) => {
    const ending = word.endsWith("ss") ? undefined : ENDINGS.find((end) => word.endsWith(end) && word.length - end.length >= 4);
    return ending ? word.slice(0, -ending.length) : word;
  });
}

/**
 * A lowercase word as it may be written where only English letters are lowercased (SQLite's lower()):
 * as it is, starting with a capital, and all in capitals. "привычки" finds "Привычки" and "ПРИВЫЧКИ".
 */
export function spellings(word: string): string[] {
  const raised = (letter: string) => { const capital = letter.toUpperCase(); return letter > "\u007f" && capital.length === letter.length ? capital : letter; };
  const [first = "", ...rest] = word;
  return [...new Set([word, raised(first) + rest.join(""), [first, ...rest].map(raised).join("")])];
}
