import { test } from "node:test";
import assert from "node:assert/strict";
import { readOldNote } from "../scripts/old-notes";
import { looksLikeLink, publicLink } from "../src/lookup";
import { PageDoc } from "../src/page-doc";
import { parseReading } from "../src/page-photo";
import { NOTE_ROOM, pieces, weigh } from "../src/room";
import { roots, spellings } from "../src/roots";

test("what the model read is taken however it's wrapped", () => {
  assert.deepEqual(parseReading('{"words": "A field, she said.", "page": "119"}'), { words: "A field, she said.", page: "119" });
  assert.deepEqual(parseReading('Here it is:\n```json\n{"words": "Two\\nlines", "page": null}\n```'), { words: "Two\nlines", page: null });
  assert.deepEqual(parseReading('{"words": "He said "wait" and\nleft.", "page": 12}'), { words: 'He said "wait" and\nleft.', page: "12" });
  assert.equal(parseReading('{"words": "x", "page": "page one hundred"}').page, null);
  assert.equal(parseReading('{"words": "x", "page": "xiv"}').page, "xiv");
  assert.throws(() => parseReading("I can't read this photo."));
});

test("an old note comes apart into what it says, without the page's own furniture", () => {
  const note = readOldNote(["---", 'id: "n1"', "title: The Practise of Looking", "areaName: Books", 'createdAt: "2024-03-02T10:00:00.000Z"', "---", "", "<!-- Managed. -->", "# The Practise of Looking", "**Author:** Ada Example", "**Status:** Read", "---", "- **Logs**", "    ", "    [View: Reading Log](log.csv)", "<aside>", '<img src="pencil.svg" width="40px" /> **Overall Thoughts**', "---", "1. ", "2. ", "</aside>", "# Book Notes", "", "- Look twice", "    - then **once** more", "    - and see [this](https://example.com)", "- “Nothing is only itself.”", "> A quote in a block", "\t•\tA bullet pasted in", "3\\. A numbered heading", "![2.png](2.png)", "Plain words with a *star* or 2 * 3", "Would you like me to go deeper on any of these?"].join("\n"));
  assert.deepEqual([note?.id, note?.title, note?.at, note?.status, note?.author, note?.pictures], ["n1", "The Practise of Looking", "2024-03-02T10:00:00.000Z", "Read", "Ada Example", 1]);
  assert.deepEqual(note?.thoughts, [
    { mine: "Look twice\n• then once more\n• and see this", theirs: "" }, { mine: "", theirs: "Nothing is only itself." }, { mine: "", theirs: "A quote in a block" },
    { mine: "A bullet pasted in", theirs: "" }, { mine: "3. A numbered heading", theirs: "" }, { mine: "Plain words with a star or 2 * 3", theirs: "" }]);
  assert.equal(readOldNote("No facts at the top"), null);
});

test("only a public web page counts as a link", () => {
  assert.ok(looksLikeLink("https://example.com/a") && publicLink("https://example.com/a"));
  for (const link of ["http://127.0.0.1/", "https://localhost/a", "https://192.168.1.4/", "https://10.0.0.1/", "https://[::1]/", "file:///etc/hosts", "https://user:pass@example.com/", "https://printer.local/"]) assert.equal(publicLink(link), null, link);
});

test("the page keeps every word through a failed save, and what's typed meanwhile", async () => {
  const sent: { blocks: { id: string; mine: string }[]; removed: string[] }[] = [];
  let failing = true;
  const call = async <T>(_name: string, input: Record<string, unknown>) => { await new Promise((done) => setTimeout(done, 5)); if (failing) throw new Error("You're offline."); sent.push(input as never); return {} as T; };
  const doc = new PageDoc(call, "page", null);
  const [first] = doc.blocks;
  doc.write(first.id, "mine", "One");
  await assert.rejects(doc.save(), /offline/);
  assert.match(doc.trouble, /offline/);
  assert.ok(doc.waiting);
  failing = false;
  const saving = doc.save();
  doc.write(first.id, "mine", "One, and more");
  const second = doc.insert(1, { mine: "Two" });
  await saving;
  assert.deepEqual([doc.waiting, doc.trouble], [false, ""]);
  assert.equal(sent.flatMap((input) => input.blocks).filter((block) => block.id === first.id).at(-1)?.mine, "One, and more");
  // Emptied, it goes, once.
  doc.write(second.id, "mine", ""); await doc.save();
  assert.deepEqual(sent.at(-1), { id: "page", sourceId: null, removed: [second.id], blocks: [] });
  // A new one between two others takes a place between them.
  const between = doc.insert(1, { mine: "Between" });
  assert.ok(between.position > doc.blocks[0].position && between.position < doc.blocks[2].position);
  await doc.save(); doc.stop();
});

test("a long page goes in parts a host will take", async () => {
  const sizes: number[] = [];
  const doc = new PageDoc(async <T>(_name: string, input: Record<string, unknown>) => { sizes.push(JSON.stringify(input).length); return {} as T; }, "page", null, Array.from({ length: 90 }, (_, index) => ({ mine: `${index} ${"word ".repeat(300)}` })));
  await doc.save(); doc.stop();
  assert.ok(sizes.length >= 3 && sizes.every((size) => size < 64_000), sizes.join(" "));
});

/** What a host counts: bytes of JSON. */
const sizeOf = (input: unknown) => new TextEncoder().encode(JSON.stringify(input)).length;
type Sent = { blocks: { id: string; mine: string; theirs: string; position: number }[]; removed: string[] };

test("a passage too long for one note becomes several, with every word in order", async () => {
  // Russian takes two bytes a letter, which is what a host counts.
  const sentence = "Мы видим то, что ожидаем увидеть. ", passage = Array.from({ length: 40 }, (_, index) => `${index}. ${sentence.repeat(40)}`.trim()).join("\n");
  assert.ok(weigh(passage) > NOTE_ROOM * 1.5);
  const parts = pieces(passage);
  assert.ok(parts.length > 1 && parts.every((part) => weigh(part) <= NOTE_ROOM));
  assert.equal(parts.join("\n"), passage, "cut between paragraphs");
  const words = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");
  // With no paragraphs, sentences or spaces to cut at, still nothing is lost.
  for (const text of ["word ".repeat(30_000), "x".repeat(120_000), "🙂".repeat(30_000)]) { const cut = pieces(text); assert.ok(cut.every((part) => weigh(part) <= NOTE_ROOM && !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(part))); assert.equal(words(cut.join(text.includes(" ") ? " " : "")), words(text)); }

  const saved = new Map<string, { theirs: string; mine: string; position: number }>();
  const doc = new PageDoc(async <T>(_name: string, input: Record<string, unknown>) => { assert.ok(sizeOf(input) < 64 * 1024, String(sizeOf(input))); for (const block of (input as Sent).blocks) saved.set(block.id, block); return {} as T; }, "page", null);
  doc.write(doc.blocks[0].id, "mine", "Before it");
  const quote = doc.insert(1, { theirs: "Short" });
  doc.insert(2, { mine: "After it" });
  doc.write(quote.id, "theirs", passage);
  await doc.save(); doc.stop();
  const inOrder = [...saved.values()].sort((a, b) => a.position - b.position);
  assert.equal(inOrder.map((block) => block.theirs).filter(Boolean).join("\n"), passage);
  assert.deepEqual([inOrder[0].mine, inOrder.at(-1)?.mine], ["Before it", "After it"]);
  assert.equal(doc.split?.id, quote.id, "so the cursor can follow");
});

test("a note the app won't take doesn't hold back the others", async () => {
  const saved = new Set<string>();
  const doc = new PageDoc(async <T>(_name: string, input: Record<string, unknown>) => {
    const { blocks } = input as Sent;
    if (blocks.some((block) => block.mine.startsWith("refused"))) throw new Error("Not that one.");
    for (const block of blocks) saved.add(block.mine);
    return {} as T;
  }, "page", null, ["refused 1", "refused 2", "refused 3", "refused 4", "one", "two"].map((mine) => ({ mine })));
  await assert.rejects(doc.save(), /Not that one/);
  await assert.rejects(doc.save()); await assert.rejects(doc.save());
  assert.deepEqual([...saved].sort(), ["one", "two"], "even behind several that are refused");
  assert.match(doc.trouble, /Not that one/);
  doc.write(doc.blocks[0].id, "mine", "fine now");
  await assert.rejects(doc.save()); await assert.rejects(doc.save());
  assert.ok(saved.has("fine now"));
  for (const block of doc.blocks.slice(1, 4)) doc.write(block.id, "mine", "fine too");
  await doc.save(); doc.stop();
  assert.deepEqual([doc.waiting, doc.trouble], [false, ""]);
});

test("news from the server leaves the line they're about to write", () => {
  const doc = new PageDoc(async <T>() => ({}) as T, "page", null);
  doc.take({ sitting: { id: "page", sourceId: null, startedAt: "", activeAt: "", open: true, minutes: null }, source: null, notes: [{ id: "a", mine: "One", theirs: "", page: null, photoId: null, notedAt: "", updatedAt: "", sourceId: null, sittingId: "page", position: 500 }] });
  assert.deepEqual(doc.blocks.map((block) => block.mine), ["One", ""]);
  const { version } = doc;
  doc.take({ sitting: { id: "page", sourceId: null, startedAt: "", activeAt: "", open: true, minutes: null }, source: null, notes: [{ id: "a", mine: "One", theirs: "", page: null, photoId: null, notedAt: "", updatedAt: "", sourceId: null, sittingId: "page", position: 500 }] });
  assert.equal(doc.version, version, "the same news redraws nothing");
  doc.stop();
});

test("a search looks for a word's root, which is always the start of the word", () => {
  assert.deepEqual(roots("incentives incentive"), ["incentiv", "incentiv"]);
  assert.deepEqual(roots("Learned learning"), ["learn", "learn"]);
  assert.deepEqual(roots("companies company"), ["compan", "compan"]);
  assert.deepEqual(roots("less is king"), ["less", "is", "king"], "short words, and ones that only look like a plural, stay whole");
  assert.deepEqual(roots("“Don’t,” she said."), ["don't", "she", "said"]);
  assert.deepEqual(roots("C++ 10% #1"), ["c++", "10%", "#1"]);
  assert.deepEqual([roots("?"), roots("  ")], [["?"], []]);
});

test("a word from outside English is looked for with its capitals too", () => {
  assert.deepEqual(spellings("привычк"), ["привычк", "Привычк", "ПРИВЫЧК"]);
  assert.deepEqual(spellings("école"), ["école", "École"], "SQLite lowercases the English letters itself");
  assert.deepEqual(spellings("naïve"), ["naïve", "naÏve"]);
  assert.deepEqual(spellings("plain"), ["plain"]);
  assert.deepEqual(spellings("straße"), ["straße"]);
});
