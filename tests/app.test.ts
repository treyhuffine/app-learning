import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp, openToolName } from "@app-builder/core";
import { createTestConnection, openNodePlatform } from "@app-builder/core/node";
import { application } from "../src/app";
import type { Entry, Note } from "../src/store";

const origin = "http://127.0.0.1:4310";
// Assistants are only offered the screens once there's a built one to draw.
const learning = { ...application, viewHTML: "<!doctype html><html><body>view</body></html>" };
/** The app on a data folder of its own, and what its screens and an assistant would call. */
async function open(work: (app: { run<T = never>(name: string, input?: unknown): Promise<T>; refuse(name: string, input?: unknown): Promise<string>; mcp(method: string, params: unknown): Promise<Record<string, never>>; platform: Awaited<ReturnType<typeof openNodePlatform>>["platform"]; request: ReturnType<typeof createApp>["request"] }) => Promise<void>) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "learning-test-"));
  const opened = await openNodePlatform(learning, { dataDir, localOwner: true, baseURL: origin });
  try {
    const app = createApp(learning, () => opened.platform);
    const send = async (name: string, input: unknown = {}) => {
      const response = await app.request(`${origin}/api/trpc/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, input }) });
      return { status: response.status, body: await response.json() as { result?: { data: unknown }; error?: { json?: { message: string }; message?: string } } };
    };
    const { accessToken } = await createTestConnection(opened.platform);
    await work({
      platform: opened.platform, request: app.request.bind(app) as never,
      async run<T>(name: string, input?: unknown) { const { status, body } = await send(name, input); assert.equal(status, 200, JSON.stringify(body)); return body.result!.data as T; },
      async refuse(name, input) { const { status, body } = await send(name, input); assert.notEqual(status, 200); return body.error?.json?.message ?? body.error?.message ?? ""; },
      async mcp(method, params) {
        const response = await app.request(`${origin}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + accessToken }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        return (await response.json() as { result: Record<string, never> }).result;
      },
    });
  } finally { opened.close(); await fs.rm(dataDir, { recursive: true, force: true }); }
}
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
