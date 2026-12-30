/**
 * How much fits. A host limits one call from the screens (Ri: 64 KiB of JSON), so a note holds this
 * much, and a longer passage becomes several notes. Counted as it's sent, since a letter outside
 * English takes more room than one in it.
 */
export const NOTE_ROOM = 48_000;
export const weigh = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length;
export const fits = ({ mine, theirs }: { mine: string; theirs: string }) => weigh(mine) + weigh(theirs) <= NOTE_ROOM;

/** A long passage in parts that fit, each ending where a paragraph, a sentence or at least a word does. */
export function pieces(text: string, room = NOTE_ROOM): string[] {
  const parts: string[] = [];
  let left = text;
  while (weigh(left) > room) {
    // The most letters that fit.
    let low = 1, high = left.length;
    while (low < high) { const middle = Math.ceil((low + high) / 2); if (weigh(left.slice(0, middle)) <= room) low = middle; else high = middle - 1; }
    const most = left.slice(0, low), ends = (at: RegExp) => { let end = 0; for (const found of most.matchAll(at)) end = found.index + found[0].length; return end; };
    // Not a scrap: a break in the first half would leave parts of a line or two.
    const end = [/\n+/g, /[.!?…。！？]["”’)\]]*\s*/g, /\s+/g].map(ends).find((at) => at > low / 2) ?? (/[\ud800-\udbff]$/.test(most) && low > 1 ? low - 1 : low);
    parts.push(left.slice(0, end).trim());
    left = left.slice(end).trimStart();
  }
  return [...parts, left.trim()].filter(Boolean);
}
