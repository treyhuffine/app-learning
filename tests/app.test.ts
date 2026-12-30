import { test } from "node:test";
import assert from "node:assert/strict";
import { openToolName } from "@app-builder/core";
import type { Entry, KeptDraft, Note } from "../src/store";
import { learning, open, origin } from "./open-app";

const uuid = () => crypto.randomUUID();
const looking = { kind: "book", title: "The Practice of Looking", author: "Ada Example" };
type Page = { sitting: { id: string; open: boolean; minutes: number | null }; notes: Note[] } | null;
type Timeline = { entries: Entry[]; next: string | null };

test("a note saved twice is one note, and an assistant can find it", () => open(async ({ run, mcp }) => {
  const source = await run<{ id: string }>("save_source", { id: uuid(), ...looking });
  // The same book again is the one they have, whatever id it's sent with and however it's typed.
  assert.equal((await run<{ id: string }>("save_source", { id: uuid(), kind: "book", title: "the practice of looking" })).id, source.id);
  const id = uuid();
  for (let turn = 0; turn < 2; turn++) await run("save_note", { id, mine: "Look twice.", theirs: "“We don’t see what’s in front of us.”", sourceId: source.id });
  await run("save_note", { id: uuid(), mine: "Something of my own." });
  const found = await mcp("tools/call", { name: "list_notes", arguments: { query: "don't twice practice" } }) as unknown as { structuredContent: { result: { notes: Note[] } } };
  assert.deepEqual(found.structuredContent.result.notes.map((note) => note.id), [id], "words from the note, the quote and the title together, with either kind of apostrophe");
  assert.equal((await run<{ notes: Note[] }>("list_notes", { sourceless: true })).notes.length, 1);
  const finds = async (query: string) => (await run<{ notes: Note[] }>("list_notes", { query })).notes.length;
  for (const query of ["looked", "looks twice", "practices,", "\"twice\""]) assert.equal(await finds(query), 1, query);
  assert.equal(await finds("lookout"), 0);
}));

test("an assistant sees the notes and can add one, and never the screens' own tools", () => open(async ({ mcp }) => {
  const { tools } = await mcp("tools/list", {}) as unknown as { tools: { name: string; _meta?: { ui?: { visibility?: string[] } } }[] };
  const model = tools.filter((tool) => (tool._meta?.ui?.visibility ?? ["model"]).includes("model")).map((tool) => tool.name);
  for (const name of ["list_notes", "list_sources", "read_source", "save_note", "save_source", "update_note", "import_notes", "show_notes", openToolName(learning.config)]) assert.ok(model.includes(name), name);
  for (const name of ["save_page", "delete_note", "delete_source", "update_source", "read_page_photo", "find_new_sources"]) assert.ok(!model.includes(name), name);
}));

test("the full page saves what changed, and counts as one entry", () => open(async ({ run }) => {
  const source = await run<{ id: string }>("save_source", { id: uuid(), ...looking });
  const page = uuid(), one = uuid(), two = uuid(), three = uuid();
  const save = (blocks: unknown[], removed: string[] = []) => run("save_page", { id: page, sourceId: source.id, blocks, removed });
  await save([{ id: one, mine: "First", position: 1024 }]);
  await save([{ id: two, mine: "Third", position: 2048 }, { id: three, mine: "", theirs: "Second, theirs", page: "12", position: 1536 }]);
  await save([{ id: one, mine: "First, better", position: 1024 }]);
  const open = await run<Page>("read_page");
  assert.deepEqual(open?.notes.map((note) => note.mine || note.theirs), ["First, better", "Second, theirs", "Third"]);
  assert.equal(open?.sitting.open, true);
  const { entries } = await run<Timeline>("list_timeline");
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0].notes.length, entries[0].more], [2, 1]);
  await save([], [two]);
  const done = await run<Page>("end_page", { id: page, done: true });
  assert.deepEqual([done?.notes.length, done?.sitting.open], [2, false]);
  assert.equal(await run<Page>("read_page"), null, "nothing is open any more");
  assert.equal((await run<Page>("end_page", { id: page, done: false }))?.sitting.open, true, "and it can be picked up again");
}));

test("a page with nothing on it leaves no trace, and starting another finishes the last", () => open(async ({ run }) => {
  const first = uuid(), second = uuid(), note = uuid();
  await run("save_page", { id: first, sourceId: null, blocks: [{ id: note, mine: "Only this", position: 1 }] });
  await run("save_page", { id: first, sourceId: null, blocks: [], removed: [note] });
  assert.equal(await run<Page>("end_page", { id: first, done: true }), null);
  assert.equal((await run<Timeline>("list_timeline")).entries.length, 0);
  await run("save_page", { id: first, sourceId: null, blocks: [{ id: uuid(), mine: "A page", position: 1 }] });
  await run("save_page", { id: second, sourceId: null, blocks: [{ id: uuid(), mine: "Another", position: 1 }] });
  assert.equal((await run<Page>("read_page"))?.sitting.id, second);
  assert.equal((await run<Page>("read_page", { id: first }))?.sitting.open, false);
}));

test("the timeline reads on without missing or repeating anything", () => open(async ({ run }) => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 5, 9, minute)).toISOString();
  // Several at the same moment, which is where a page break goes wrong.
  for (let index = 0; index < 9; index++) await run("save_note", { id: uuid(), mine: `Note ${index}`, notedAt: at(Math.floor(index / 4)) });
  const seen: string[] = [];
  let before: string | undefined;
  do { const slice: Timeline = await run<Timeline>("list_timeline", { limit: 2, ...(before ? { before } : {}) }); seen.push(...slice.entries.map((entry) => entry.id)); before = slice.next ?? undefined; } while (before);
  assert.equal(seen.length, 9);
  assert.equal(new Set(seen).size, 9);
}));

test("older notes copy in once, dated when they were written, and later changes stay", () => open(async ({ run }) => {
  const batch = { source: { id: uuid(), ...looking, finished: true }, sitting: { id: uuid(), at: "2024-03-02T10:00:00.000Z" }, notes: [{ id: uuid(), mine: "One" }, { id: uuid(), theirs: "Two, theirs" }, { id: uuid(), mine: "Three" }] };
  assert.equal((await run<{ added: number }>("import_notes", batch)).added, 3);
  const { notes } = await run<{ notes: Note[] }>("read_source", { id: batch.source.id });
  assert.deepEqual(notes.map((note) => [note.mine || note.theirs, note.notedAt]), [["One", batch.sitting.at], ["Two, theirs", batch.sitting.at], ["Three", batch.sitting.at]]);
  await run("update_note", { id: notes[0].id, expectedUpdatedAt: notes[0].updatedAt, mine: "One, better" });
  assert.equal((await run<{ added: number }>("import_notes", batch)).added, 0);
  assert.equal((await run<{ notes: Note[] }>("read_source", { id: batch.source.id })).notes[0].mine, "One, better");
  assert.match(await (await run<{ sources: { finishedAt: string }[] }>("list_library")).sources[0].finishedAt, /^2024-03-02/);
}));

test("deleting a book asks again when more was written since", () => open(async ({ run, refuse }) => {
  const source = await run<{ id: string }>("save_source", { id: uuid(), ...looking });
  await run("save_note", { id: uuid(), mine: "One", sourceId: source.id });
  assert.match(await refuse("delete_source", { id: source.id, notes: 0 }), /has 1 note now/);
  await run("delete_source", { id: source.id, notes: 1 });
  assert.deepEqual(await run<{ sources: unknown[] }>("list_library"), { sources: [], thoughts: { notes: 0, last: null } });
}));

test("a photo's record can come before or after its note, and without Ri it says what's missing", () => open(async ({ run, request }) => {
  const photo = uuid(), page = uuid(), note = uuid();
  type State = { state: string; needsRi: boolean };
  assert.equal((await run<State>("read_page_photo", { id: photo })).state, "waiting", "neither is here yet");
  await run("save_page", { id: page, sourceId: null, blocks: [{ id: note, photoId: photo, position: 1 }] });
  await run("add_page_photo", { id: photo });
  assert.equal((await run<State>("read_page_photo", { id: photo })).state, "waiting", "the picture isn't");
  const form = new FormData();
  form.set("id", photo); form.set("parentId", photo); form.set("file", new File([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (letter) => letter.charCodeAt(0))], "page.png", { type: "image/png" }));
  const sent = await request(`${origin}/api/files`, { method: "POST", body: form, headers: { origin } });
  assert.equal(sent.status, 200, await sent.text());
  const failed = await run<State>("read_page_photo", { id: photo });
  assert.deepEqual([failed.state, failed.needsRi], ["failed", true]);
  assert.equal((await request(`${origin}/api/files/${photo}`)).status, 200);
  await run("delete_note", { id: note });
  assert.equal((await request(`${origin}/api/files/${photo}`)).status, 404, "a deleted note's photo goes with it");
}));

test("a note's own ID can't be used for other words, and sending it again changes nothing", () => open(async ({ run, refuse }) => {
  const id = uuid();
  await run("save_note", { id, mine: "First words" });
  assert.equal((await run<Note>("save_note", { id, mine: "First words " })).mine, "First words");
  // Two notes given one ID by mistake: neither is lost without a word.
  assert.match(await refuse("save_note", { id, mine: "Something else entirely" }), /another note has this id/i);
  const [note] = (await run<{ notes: Note[] }>("list_notes", { ids: [id] })).notes;
  await run("update_note", { id, expectedUpdatedAt: note.updatedAt, mine: "First words, better" });
  assert.equal((await run<Note>("save_note", { id, mine: "First words" })).mine, "First words, better", "a late repeat leaves what was changed since");
}));

test("what's half written is kept, and never brings back a note that's saved", () => open(async ({ run }) => {
  const id = uuid(), source = await run<{ id: string }>("save_source", { id: uuid(), ...looking });
  const draft = { id, changing: false, sourceId: source.id, mine: "Half a thou", theirs: "", quoting: false, page: null, photoId: null, savedAt: null };
  await run("save_draft", draft);
  await run("save_draft", { ...draft, mine: "Half a thought " });
  const [kept, ...rest] = await run<KeptDraft[]>("read_drafts");
  assert.deepEqual([rest.length, kept.mine, kept.source?.title, kept.was], [0, "Half a thought ", looking.title, null]);
  assert.equal((await run<Timeline>("list_timeline")).entries.length, 0, "it isn't a note yet");
  await run("save_note", { id, mine: "Half a thought", sourceId: source.id });
  // The last keep arrives after the save.
  assert.equal((await run<{ note: Note }>("save_draft", { ...draft, mine: "Half a thought" })).note.id, id);
  assert.deepEqual(await run("read_drafts"), []);
  // Changes to it are kept against the note as it was, and say so when it has changed since.
  await run("save_draft", { ...draft, changing: true, mine: "A whole thought" });
  assert.deepEqual((await run<KeptDraft[]>("read_drafts")).map((item) => [item.mine, item.was?.mine, item.changed]), [["A whole thought", "Half a thought", false]]);
  await run("update_note", { id, expectedUpdatedAt: (await run<KeptDraft[]>("read_drafts"))[0].was!.updatedAt, mine: "Changed by another device" });
  assert.deepEqual((await run<KeptDraft[]>("read_drafts")).map((item) => [item.mine, item.was?.mine, item.changed]), [["A whole thought", "Changed by another device", true]]);
  await run("drop_draft", { id });
  assert.deepEqual(await run("read_drafts"), []);
  // What it was about can go first. The words don't.
  await run("save_draft", { ...draft, id: uuid() });
  await run("delete_source", { id: source.id, notes: 1 });
  assert.deepEqual((await run<KeptDraft[]>("read_drafts")).map((item) => [item.mine, item.source]), [["Half a thou", null]]);
}));

test("a note moved to another book leaves its page, and either book can go", () => open(async ({ run }) => {
  const one = await run<{ id: string }>("save_source", { id: uuid(), ...looking }), two = await run<{ id: string }>("save_source", { id: uuid(), ...looking, title: "Another Book" });
  const page = uuid(), moving = uuid(), staying = uuid();
  await run("save_page", { id: page, sourceId: one.id, blocks: [{ id: moving, mine: "Really about the other", position: 1 }, { id: staying, mine: "About this one", position: 2 }] });
  const [note] = (await run<{ notes: Note[] }>("list_notes", { ids: [moving] })).notes;
  const moved = await run<Note>("update_note", { id: moving, expectedUpdatedAt: note.updatedAt, sourceId: two.id });
  assert.deepEqual([moved.sittingId, moved.sourceId], [null, two.id]);
  assert.deepEqual((await run<Page>("read_page"))?.notes.map((item) => item.id), [staying]);
  // Written on from a device where it's still on the page, it keeps its new place and the new words.
  await run("save_page", { id: page, sourceId: one.id, blocks: [{ id: moving, mine: "Really about the other, and more", position: 1 }] });
  assert.deepEqual((await run<{ notes: Note[] }>("list_notes", { ids: [moving] })).notes.map((item) => [item.mine, item.sourceId, item.sittingId]), [["Really about the other, and more", two.id, null]]);
  await run("delete_source", { id: one.id, notes: 1 });
  assert.deepEqual((await run<Timeline>("list_timeline")).entries.map((entry) => entry.notes.map((item) => item.id)), [[moving]]);
  // The page was still open somewhere. What's written there next is kept, as a thought of their own.
  const late = uuid();
  await run("save_page", { id: page, sourceId: one.id, blocks: [{ id: late, mine: "Written after", position: 3 }] });
  assert.equal((await run<{ notes: Note[] }>("list_notes", { ids: [late] })).notes[0].sourceId, null);
}));

test("a note that left its page before this version doesn't stop its old book from being deleted", () => open(async ({ run, platform }) => {
  const one = await run<{ id: string }>("save_source", { id: uuid(), ...looking }), two = await run<{ id: string }>("save_source", { id: uuid(), ...looking, title: "Another Book" });
  const page = uuid(), id = uuid();
  await run("save_page", { id: page, sourceId: one.id, blocks: [{ id, mine: "Moved long ago", position: 1 }] });
  await platform.driver.query({ sql: "UPDATE notes SET source_id=? WHERE id=?", params: [two.id, id], method: "run" });
  await run("delete_source", { id: one.id, notes: 0 });
  assert.equal((await run<{ notes: Note[] }>("list_notes", { ids: [id] })).notes[0].sittingId, null);
}));

test("search finds a word in any language, however it's capitalized", () => open(async ({ run }) => {
  await run("save_note", { id: uuid(), mine: "Привычки сильнее нас" });
  await run("save_note", { id: uuid(), mine: "ÉCOLE du regard, à Paris" });
  await run("save_source", { id: uuid(), kind: "book", title: "Новые привычки", author: "Анна Пример" });
  for (const query of ["привычки", "Привычки", "ПРИВЫЧКИ", "école", "ÉCOLE", "École paris"]) assert.equal((await run<{ notes: Note[] }>("list_notes", { query })).notes.length, 1, query);
  assert.equal((await run<unknown[]>("list_sources", { query: "анна" })).length, 1);
  await run("save_source", { id: uuid(), kind: "book", title: "Новые привычки", author: "Анна Пример" });
  assert.equal((await run<unknown[]>("list_sources")).length, 1, "the same book, not a second one");
}));

test("a photo taken off a saved note goes for good", () => open(async ({ run, request }) => {
  const photo = uuid(), id = uuid();
  await run("add_page_photo", { id: photo });
  const form = new FormData();
  form.set("id", photo); form.set("parentId", photo); form.set("file", new File([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (letter) => letter.charCodeAt(0))], "page.png", { type: "image/png" }));
  await request(`${origin}/api/files`, { method: "POST", body: form, headers: { origin } });
  const note = await run<Note>("save_note", { id, mine: "With a photo", photoId: photo });
  assert.equal((await run<Note>("update_note", { id, expectedUpdatedAt: note.updatedAt, photoId: null })).photoId, null);
  assert.equal((await request(`${origin}/api/files/${photo}`)).status, 404);
}));
