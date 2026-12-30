import type { Kind } from "./schema";

/**
 * Finding what the person means by a few typed words or a pasted link, so they never pick a type or
 * fill in a form. Books and podcasts come from Apple's public search, which needs no account and is
 * sent only the words typed. A link is opened once for its title.
 */
export interface Found { kind: Kind; title: string; author: string; url: string | null; cover: string | null }

const AGENT = { "user-agent": "Mozilla/5.0 (compatible; personal-notes)" };
const get = (url: string, accept: string) => fetch(url, { headers: { ...AGENT, accept }, signal: AbortSignal.timeout(6000) });
type AppleResult = { trackName?: string; artistName?: string; collectionName?: string; trackViewUrl?: string; artworkUrl100?: string; artworkUrl160?: string; artworkUrl600?: string };

async function apple(entity: "ebook" | "podcastEpisode", term: string): Promise<AppleResult[]> {
  const response = await get("https://itunes.apple.com/search?" + new URLSearchParams({ term, entity, limit: "6" }), "application/json");
  if (!response.ok) return [];
  return ((await response.json()) as { results?: AppleResult[] }).results ?? [];
}
/** A cover at the size the app draws, from the address Apple gives for a small one. */
const sized = (address: string | undefined, size: string) => address?.replace(/\/\d+x\d+(bb)?(\.\w+)$/, `/${size}$2`) ?? null;
/** "The Practice of Looking: Notes on Attention" is "The Practice of Looking" on a shelf. */
const short = (title: string) => title.replace(/\s*\((?:[^()]*edition|unabridged)[^()]*\)\s*$/i, "").split(/:\s/)[0].trim() || title;

export async function findByWords(words: string): Promise<Found[]> {
  const [books, episodes] = await Promise.all([apple("ebook", words).catch(() => []), apple("podcastEpisode", words).catch(() => [])]);
  const seen = new Set<string>();
  const once = (found: Found) => { const key = [found.kind, found.title, found.author].join("\n").toLowerCase(); return seen.has(key) ? false : !!seen.add(key); };
  return [
    ...books.filter((item) => item.trackName).map((item): Found => ({ kind: "book", title: short(item.trackName!), author: item.artistName ?? "", url: null, cover: sized(item.artworkUrl100, "300x450bb") })).filter(once).slice(0, 4),
    ...episodes.filter((item) => item.trackName).map((item): Found => ({ kind: "podcast", title: item.trackName!, author: item.collectionName ?? "", url: item.trackViewUrl ?? null, cover: sized(item.artworkUrl600 ?? item.artworkUrl160, "300x300bb") })).filter(once).slice(0, 4),
  ];
}

const HOSTS: [RegExp, Kind][] = [
  [/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|ted\.com)$/, "video"],
  [/(^|\.)(podcasts\.apple\.com|open\.spotify\.com|overcast\.fm|pca\.st|pocketcasts\.com|snipd\.com|castro\.fm)$/, "podcast"],
  [/(^|\.)(claude\.ai|chatgpt\.com|chat\.openai\.com|gemini\.google\.com|perplexity\.ai|grok\.com)$/, "chat"],
];
/** An https page on the public internet: no address on this network, and nothing with a port or a password. */
export function publicLink(text: string): URL | null {
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text); } catch { return null; }
  if (url.protocol === "http:") url.protocol = "https:";
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(url.hostname) || url.port || url.username || /\.(local|internal|lan|home|test|localhost)$/i.test(url.hostname)) return null;
  return url;
}
export const looksLikeLink = (text: string) => !/\s/.test(text.trim()) && (/^https?:\/\//i.test(text.trim()) || /^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S+$/i.test(text.trim()));

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => name[0] === "#"
  ? String.fromCodePoint(Math.min(0x10ffff, name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1))) || 32) : entities[name.toLowerCase()] ?? whole).replace(/\s+/g, " ").trim();
function meta(html: string, name: string) {
  const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, "i"))?.[0];
  return decode(tag?.match(/content=(?:"([^"]*)"|'([^']*)')/i)?.slice(1).find(Boolean) ?? "");
}
export async function describeLink(url: URL): Promise<Found> {
  const host = url.hostname.replace(/^www\./, "");
  const kind = HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? "article";
  const plain: Found = { kind, title: decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "").replace(/\.\w+$/, "").replace(/[-_]+/g, " ").trim() || host, author: host, url: url.href, cover: null };
  try {
    if (/youtu\.?be/.test(host)) {
      const video = await (await get("https://www.youtube.com/oembed?" + new URLSearchParams({ url: url.href, format: "json" }), "application/json")).json() as { title?: string; author_name?: string };
      return video.title ? { ...plain, title: video.title, author: video.author_name ?? host } : plain;
    }
    let at = url;
    for (let hop = 0; hop < 4; hop++) {
      const response = await fetch(at, { headers: { ...AGENT, accept: "text/html" }, redirect: "manual", signal: AbortSignal.timeout(6000) });
      const next = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && next) {
        const moved = publicLink(new URL(next, at).href);
        if (!moved) return plain;
        at = moved; continue;
      }
      if (!response.ok || !response.headers.get("content-type")?.includes("html")) return plain;
      const html = await start(response);
      const title = meta(html, "og:title") || decode(html.match(/<title[^>]*>([^<]*)</i)?.[1] ?? "");
      return { ...plain, title: title.slice(0, 240) || plain.title, author: (meta(html, "og:site_name") || meta(html, "author") || host).slice(0, 160) };
    }
  } catch { /* It couldn't be opened. Its address says enough. */ }
  return plain;
}
/** A page's title is near its start, so no more than that is read. */
async function start(response: Response, limit = 400_000) {
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  let text = "";
  while (text.length < limit) { const { done, value } = await reader.read(); if (done) return text; text += decoder.decode(value, { stream: true }); }
  void reader.cancel();
  return text;
}
/** A cover, only from where the search above found it. */
export async function fetchCover(address: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const url = publicLink(address);
  if (!url || !url.hostname.endsWith(".mzstatic.com")) return null;
  const response = await get(url.href, "image/jpeg,image/png,image/webp").catch(() => null);
  const type = response?.headers.get("content-type")?.split(";")[0] ?? "";
  if (!response?.ok || !["image/jpeg", "image/png", "image/webp"].includes(type)) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  return bytes.byteLength && bytes.byteLength < 1024 * 1024 ? { bytes, type } : null;
}
