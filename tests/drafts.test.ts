import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { Drafts, written, type NoteWithSource } from "../src/drafts";
import type { KeptDraft, Note } from "../src/store";
import { open } from "./open-app";

type Run = <T = never>(name: string, input?: unknown) => Promise<T>;
const screens: Drafts[] = [];
afterEach(() => { for (const drafts of screens.splice(0)) drafts.stop(); });
/** One device with the app open, on the app's own answers. `lost` is what goes wrong with a call. */
function device(run: Run, lost: { before?(name: string): boolean; after?(name: string): boolean } = {}) {
  const calls: string[] = [];
  const drafts = new Drafts(async (name, input) => {
    calls.push(name);
    if (lost.before?.(name)) throw new Error("You're offline.");
    const answer = await run(name, input) as never;
    if (lost.after?.(name)) throw new Error("The answer never came.");
    return answer;
  });
  screens.push(drafts);
  return { drafts, calls };
}
const everyNote = async (run: Run) => (await run<{ entries: { notes: Note[] }[] }>("list_timeline")).entries.flatMap((entry) => entry.notes.map((note) => note.mine));
const uuid = () => crypto.randomUUID();
const opened = (note: Note): NoteWithSource => ({ ...note, source: null });

test("closing the app halfway through a note loses nothing", () => open(async ({ run }) => {
  const source = await run<{ id: string; kind: "book"; title: string; author: string; coverId: null }>("save_source", { id: uuid(), kind: "book", title: "The Practice of Looking", author: "Ada Example" });
  const { drafts, calls } = device(run);
  const id = drafts.begin(source);
  drafts.change(id, { mine: "Half a thou" });
  await drafts.keep();
  drafts.change(id, { mine: "Half a thought" });
  await drafts.keep(); drafts.stop();

  const later = device(run).drafts;
  await later.load();
  assert.deepEqual([later.current?.id, later.current?.mine, later.current?.source?.title], [id, "Half a thought", source.title]);
  assert.equal(later.begin(null), id, "Note goes on with it, wherever it's pressed");
  assert.equal(await later.save(id), true);
  await later.keep(); later.stop();
  assert.deepEqual(await everyNote(run), ["Half a thought"]);
  assert.deepEqual(await run("read_drafts"), []);
  assert.ok(!calls.includes("save_note"));
  // The first device was still open. It hears the note is saved, and has nothing left to say.
  await drafts.load(); drafts.stop();
  assert.equal(drafts.list.length, 0);
}));

test("a save that fails leaves the next note alone, and goes in by itself", () => open(async ({ run }) => {
  let offline = false;
  const { drafts } = device(run, { before: () => offline });
  const first = drafts.begin(null);
  drafts.change(first, { mine: "The first" });
  offline = true;
  const saving = drafts.save(first);
  const second = drafts.begin(null);
  assert.notEqual(second, first, "a new one while the first is on its way");
  drafts.change(second, { mine: "The second, half wri" });
  await assert.rejects(saving, /offline/);
  drafts.change(second, { mine: "The second, half written" });
  assert.deepEqual([drafts.get(first)?.mine, drafts.get(first)?.problem, drafts.get(second)?.mine, drafts.get(second)?.problem], ["The first", "You're offline.", "The second, half written", ""]);
  assert.equal(drafts.current?.id, second);
  offline = false;
  drafts.retry();
  while (drafts.get(first)) await new Promise((done) => setTimeout(done, 10));
  await drafts.keep(); drafts.stop();
  assert.deepEqual(await everyNote(run), ["The first"]);
  assert.deepEqual((await run<KeptDraft[]>("read_drafts")).map((kept) => kept.mine), ["The second, half written"]);
}));

test("one that couldn't be saved is still there, and still to be saved, after the app closes", () => open(async ({ run }) => {
  const { drafts } = device(run, { before: (name) => name === "save_note" });
  const id = drafts.begin(null);
  drafts.change(id, { mine: "Kept for later" });
  await assert.rejects(drafts.save(id));
  await drafts.keep(); drafts.stop();
  const pressed = drafts.get(id)!.savedAt!;
  const later = device(run).drafts;
  await later.load();
  while (later.get(id)) await new Promise((done) => setTimeout(done, 10));
  later.stop();
  assert.deepEqual(await everyNote(run), ["Kept for later"]);
  assert.equal((await run<{ notes: Note[] }>("list_notes", { ids: [id] })).notes[0].notedAt, pressed, "dated when they pressed Save");
}));

test("when a save got there and its answer didn't, what's written since isn't dropped", () => open(async ({ run }) => {
  let deaf = true;
  const { drafts } = device(run, { after: (name) => deaf && name === "save_note", before: (name) => deaf && name === "list_notes" });
  const id = drafts.begin(null);
  drafts.change(id, { mine: "First words" });
  await assert.rejects(drafts.save(id));
  // They open it, add to it and save again, with the same ID.
  drafts.reopen(id);
  drafts.change(id, { mine: "First words, and the point of them" });
  deaf = false;
  assert.equal(await drafts.save(id), true);
  await drafts.keep(); drafts.stop();
  assert.deepEqual(await everyNote(run), ["First words, and the point of them"]);
  assert.deepEqual(await run("read_drafts"), []);
}));

test("words typed while a save is on its way are still theirs to save", () => open(async ({ run }) => {
  const { drafts } = device(run);
  const id = drafts.begin(null);
  drafts.change(id, { mine: "One" });
  const saving = drafts.save(id);
  drafts.edit(opened({ id, mine: "One", theirs: "", page: null, photoId: null, notedAt: "", updatedAt: "", sourceId: null, sittingId: null, position: 0 }));
  drafts.change(id, { mine: "One, and two" });
  // Pressed again before the first is done.
  assert.equal(await drafts.save(id), true);
  await saving; await drafts.keep(); drafts.stop();
  assert.deepEqual([drafts.list.length, await everyNote(run)], [0, ["One, and two"]]);
}));

test("a change someone else got to first is asked about, never written over quietly", () => open(async ({ run }) => {
  const note = await run<Note>("save_note", { id: uuid(), mine: "As it was" });
  const { drafts } = device(run);
  const id = drafts.edit(opened(note));
  assert.equal(written(drafts.get(id)!), false);
  drafts.change(id, { mine: "Changed here" });
  await run("update_note", { id, expectedUpdatedAt: note.updatedAt, mine: "Changed there" });
  await assert.rejects(drafts.save(id), /changed somewhere else/);
  assert.deepEqual([drafts.get(id)?.mine, drafts.get(id)?.was?.mine], ["Changed here", "Changed there"]);
  assert.match(drafts.get(id)!.problem, /Save again/);
  assert.deepEqual(await everyNote(run), ["Changed there"]);
  // Asked, and they said so again.
  assert.equal(await drafts.save(id), true);
  await drafts.keep(); drafts.stop();
  assert.deepEqual(await everyNote(run), ["Changed here"]);
}));

test("thrown away is gone everywhere, and a blank one was never there", () => open(async ({ run }) => {
  const { drafts, calls } = device(run);
  drafts.close(drafts.begin(null));
  await drafts.keep();
  assert.deepEqual([drafts.list.length, calls.length], [0, 0]);
  const id = drafts.begin(null);
  drafts.change(id, { mine: "Never mind" });
  await drafts.keep();
  assert.equal((await run<KeptDraft[]>("read_drafts")).length, 1);
  drafts.close(id);
  assert.equal(drafts.get(id)?.mine, "Never mind", "closing keeps it");
  drafts.drop(id);
  await drafts.keep(); await drafts.load(); drafts.stop();
  assert.deepEqual([drafts.list.length, await run("read_drafts")], [0, []]);
}));

test("moved to the full page, it's forgotten only once the page has it", () => open(async ({ run }) => {
  const { drafts } = device(run);
  const id = drafts.begin(null);
  drafts.change(id, { mine: "Longer than I thought" });
  await drafts.keep();
  let has!: () => void;
  drafts.moveTo(id, new Promise<void>((done) => { has = done; }));
  await drafts.load();
  assert.deepEqual([drafts.list.length, (await run<KeptDraft[]>("read_drafts")).length], [0, 1]);
  has(); await new Promise((done) => setTimeout(done)); await drafts.keep(); drafts.stop();
  assert.deepEqual(await run("read_drafts"), []);
}));

test("news from the app never takes words from under their fingers", () => open(async ({ run }) => {
  const { drafts } = device(run);
  const id = drafts.begin(null);
  drafts.change(id, { mine: "One" });
  await drafts.keep();
  const loading = drafts.load();
  drafts.change(id, { mine: "One two" });
  await loading;
  assert.deepEqual([drafts.get(id)?.mine, drafts.get(id)?.rev], ["One two", 0]);
  // Written further on another device while this one sat idle.
  await drafts.keep();
  await run("save_draft", { id, changing: false, sourceId: null, mine: "One two three", theirs: "", quoting: false, page: null, photoId: null, savedAt: null });
  await drafts.load(); drafts.stop();
  assert.deepEqual([drafts.get(id)?.mine, drafts.get(id)?.rev], ["One two three", 1]);
}));

test("in a browser a save waits on the device, and changing it right after still lands", () => open(async ({ run }) => {
  const queued: Record<string, unknown>[] = [];
  const drafts = new Drafts((name, input) => run(name, input) as never, { queue: async (input) => { queued.push(input); } });
  screens.push(drafts);
  const id = drafts.begin(null);
  drafts.change(id, { mine: "On the device" });
  assert.equal(await drafts.save(id), true);
  assert.deepEqual(drafts.fresh.map((note) => note.mine), ["On the device"]);
  drafts.edit(drafts.fresh[0]);
  drafts.change(id, { mine: "On the device, changed" });
  const saving = drafts.save(id);
  await new Promise((done) => setTimeout(done, 100));
  await run("save_note", queued[0]);
  assert.equal(await saving, true);
  drafts.stop();
  assert.deepEqual([await everyNote(run), drafts.fresh.map((note) => note.mine)], [["On the device, changed"], ["On the device, changed"]]);
}));
