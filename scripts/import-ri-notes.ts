/**
 * Copy the notes about books that Ri keeps into Learning. It only reads the notes: they stay where
 * they are, as they are. Running it again adds nothing twice, and never undoes a change made here since.
 *
 *   pnpm import:ri-notes <folder of notes> --area Books [--books books.json] [--to http://127.0.0.1:4765] [--dry-run]
 *
 * books.json may correct a title or author, give a cover, or name lines to leave out, by the note's title:
 *   { "The Practise of Looking": { "title": "The Practice of Looking", "author": "Ada Example", "cover": "looking.jpg" } }
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { stableId } from "@app-builder/core";
import { readOldNote } from "./old-notes";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { area: { type: "string" }, books: { type: "string" }, to: { type: "string", default: "http://127.0.0.1:4765" }, "dry-run": { type: "boolean", default: false } } });
const folder = positionals[0];
if (!folder || !values.area) { console.error("Name the folder of notes, and the area they're in: pnpm import:ri-notes ~/ri/notes --area Books"); process.exit(1); }
const books = values.books ? JSON.parse(await fs.readFile(values.books, "utf8")) as Record<string, { title?: string; author?: string; cover?: string; skip?: string[] }> : {};

async function run<T>(name: string, input: unknown): Promise<T> {
  const response = await fetch(new URL("/api/trpc/run", values.to), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, input }) });
  const body = await response.json() as { result?: { data: T }; error?: { json?: { message?: string }; message?: string } };
  if (!response.ok || !body.result) throw new Error(body.error?.json?.message ?? body.error?.message ?? `Learning answered ${response.status}.`);
  return body.result.data;
}
let copied = 0, added = 0, pictures = 0;
const empty: string[] = [];
for (const name of (await fs.readdir(folder)).filter((file) => file.endsWith(".md")).sort()) {
  const file = await fs.readFile(path.join(folder, name), "utf8");
  if (!new RegExp(`^areaName: "?${values.area.replace(/[^\w ]/g, "\\$&")}"?\\s*$`, "m").test(file)) continue;
  const note = readOldNote(file);
  if (!note?.id || !note.at) throw new Error(`${name} isn't a note Ri wrote.`);
  const book = books[note.title] ?? {};
  if (book.skip) note.thoughts = note.thoughts.filter((thought) => !book.skip!.includes(thought.mine || thought.theirs));
  if (!note.thoughts.length) { empty.push(note.title); continue; }
  const cover = book.cover ? await fs.readFile(path.resolve(path.dirname(values.books!), book.cover)) : null;
  const input = {
    source: { id: await stableId(`ri-note-source:${note.id}`), kind: "book", title: book.title ?? note.title, author: book.author ?? note.author, finished: note.status === "Read",
      ...(cover ? { coverImage: { mimeType: /\.png$/i.test(book.cover!) ? "image/png" : "image/jpeg", base64: cover.toString("base64") } } : {}) },
    sitting: { id: await stableId(`ri-note-page:${note.id}`), at: note.at },
    notes: await Promise.all(note.thoughts.map(async (thought, index) => ({ id: await stableId(`ri-note:${note.id}:${index}`), ...thought }))),
  };
  const result = values["dry-run"] ? { added: 0 } : await run<{ added: number }>("import_notes", input);
  copied++; added += result.added; pictures += note.pictures;
  console.log(`${input.source.title}: ${note.thoughts.length} notes, ${note.thoughts.filter((thought) => thought.theirs).length} of them quotes${values["dry-run"] ? "" : `, ${result.added} new`}`);
  if (values["dry-run"]) for (const thought of note.thoughts) console.log(`   ${thought.theirs ? "“" : " "} ${(thought.theirs || thought.mine).replace(/\n/g, " / ").slice(0, 140)}`);
}
console.log(`\n${copied} books, ${added} notes added.${empty.length ? ` Nothing written yet in: ${empty.join(", ")}.` : ""}${pictures ? ` ${pictures} pictures inside the notes weren't copied.` : ""}`);
