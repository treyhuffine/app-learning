import { z } from "zod/v3";
import { and, desc, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { defineAction, defineView, type Application } from "@app-builder/core";
import { files } from "@app-builder/core/schema";
import { appConfig } from "../app.config";
import { describeLink, findByWords, looksLikeLink, publicLink } from "./lookup";
import { readPagePhoto } from "./page-photo";
import { KINDS, drafts, notes, pagePhotos, sittings, sources } from "./schema";
import { COVERS, addNote, addSource, changeNote, changeSource, deleteNote, deleteSource, dropDraft, endPage, findNotes, findSources, importNotes, library, ownPhoto, readCovers, readDrafts, readPage, readSource, removePhotos, saveDraft, savePage, timeline } from "./store";

const id = z.string().uuid();
/** A little more than the screens ever send at once (src/room.ts). */
const words = z.string().max(50_000);
const page = z.string().trim().max(12).nullable();
const kind = z.enum(KINDS);
const brief = z.object({ id: z.string(), kind, title: z.string(), author: z.string(), coverId: z.string().nullable() });
const note = z.object({
  id: z.string(), mine: z.string().describe("The person's own words."), theirs: z.string().describe("The source's words."),
  page: z.string().nullable(), photoId: z.string().nullable(), notedAt: z.string(), updatedAt: z.string(),
  sourceId: z.string().nullable(), sittingId: z.string().nullable(), position: z.number(),
});
const noteWithSource = note.extend({ source: brief.nullable() });
const listed = brief.extend({ url: z.string().nullable(), finishedAt: z.string().nullable(), usedAt: z.string(), updatedAt: z.string(), notes: z.number() });
const sitting = z.object({ id: z.string(), sourceId: z.string().nullable(), startedAt: z.string(), activeAt: z.string(), open: z.boolean(), minutes: z.number().nullable() });
const draft = { id, mine: words, theirs: words, quoting: z.boolean(), page, photoId: id.nullable(), savedAt: z.string().datetime().nullable() };
const openPage = z.object({ sitting, source: brief.nullable(), notes: z.array(note) }).nullable();
const photo = z.object({ id: z.string(), state: z.enum(["waiting", "reading", "done", "failed"]), words: z.string(), page: z.string().nullable(), error: z.string().nullable(), needsRi: z.boolean() });
const newSource = {
  id: id.describe("A new UUID, kept when retrying."),
  kind: kind.describe("Use chat for a conversation with an AI."),
  title: z.string().trim().min(1).max(240), author: z.string().trim().max(160).default("").describe("The author, or a podcast's show."),
  url: z.string().url().max(2000).nullable().optional(),
};
const both = ["user", "agent"] as const;
/** What only the app's own screens call: the person's own writing, choices and deletions. */
const screens = { audience: [...both] as ("user" | "agent")[], visibility: ["app"] as ["app"], retry: "safe" as const };
const attribution = "`mine` is the person's own words. `theirs` is the source's words, copied exactly.";

/** One line about a note, for the model. */
const line = (item: { mine: string; theirs: string; source: { title: string } | null }) => {
  const text = (item.mine || item.theirs).replace(/\s+/g, " ");
  return `${text.length > 80 ? text.slice(0, 79) + "…" : text}${item.source ? ` (${item.source.title})` : ""}`;
};
const asMarkdown = (item: { mine: string; theirs: string; page: string | null }) =>
  [item.theirs && item.theirs.split("\n").map((part) => "> " + part).join("\n") + (item.page ? `\n> (page ${item.page})` : ""), item.mine].filter(Boolean).join("\n\n");

export const application: Application = {
  config: appConfig,
  // Learning reads photos of pages with the person's own model, through Ri.
  connectors: { purpose: "to copy the words you highlight in a photo of a page", capabilities: [], tools: ["ri__read_image"] },
  views: [
    defineView({
      name: "show_notes", title: "Show notes",
      description: "Show the person notes from what they've learned, in a card. Pass ids for particular notes, such as ones you found or just saved, or search by words or source. Use it when seeing their own words helps. To read notes yourself, use list_notes.",
      input: z.object({
        title: z.string().max(80).optional().describe('A short heading, such as "On pricing".'),
        ids: z.array(id).max(30).optional().describe("Show exactly these notes."),
        query: z.string().max(200).optional(), sourceId: id.optional(),
        limit: z.number().int().min(1).max(30).default(8),
      }),
      output: z.object({ title: z.string(), notes: z.array(noteWithSource), more: z.boolean() }),
      invoking: "Getting your notes", invoked: "Your notes",
      handler: async (ctx, input) => {
        const found = await findNotes(ctx, input.ids?.length ? { ids: input.ids, limit: 30 } : input);
        if (input.ids?.length) found.notes.sort((a, b) => input.ids!.indexOf(a.id) - input.ids!.indexOf(b.id));
        return {
          summary: found.notes.length ? `Showed ${found.notes.length} ${found.notes.length === 1 ? "note" : "notes"}: ${found.notes.slice(0, 6).map(line).join("; ")}${found.notes.length > 6 ? "; …" : ""}` : "No notes match, so the card says so.",
          data: { title: input.title ?? (input.query ? `“${input.query}”` : "Your notes"), notes: found.notes, more: found.more },
        };
      },
    }),
  ],
  records: {
    paths: "/sources/<id> opens a book, podcast, article or other source with everything kept from it, /library lists them, and / is the timeline",
    search: async (ctx, query) => (await findSources(ctx, { query, limit: 20 })).map((source) => ({ path: `/sources/${source.id}`, title: source.title, description: [source.author, `${source.notes} ${source.notes === 1 ? "note" : "notes"}`].filter(Boolean).join(", ") })),
    read: async (ctx, path) => {
      const sourceId = /^\/sources\/([0-9a-f-]{36})$/.exec(path)?.[1];
      if (!sourceId) return null;
      const found = await readSource(ctx, sourceId, 500).catch((error) => { if (error instanceof TRPCError && error.code === "NOT_FOUND") return null; throw error; });
      if (!found?.source) return null;
      return { title: found.source.title, text: [`Source id: ${found.source.id}`, `Kind: ${found.source.kind}`, `By: ${found.source.author || "unknown"}`, "", "Quoted lines are the source's words. The rest is the person's own.", "", ...found.notes.map((item) => `${item.notedAt.slice(0, 10)}\n${asMarkdown(item)}\n`)].join("\n") };
    },
  },
  async authorizeFile(ctx, file) {
    if (file.ownerId !== ctx.viewer.id) return false;
    // A page photo's record, or the source a cover belongs to.
    const [photo] = await ctx.platform.db.select({ id: pagePhotos.id }).from(pagePhotos).where(and(eq(pagePhotos.id, file.parentId), eq(pagePhotos.userId, ctx.viewer.id)));
    if (photo) return true;
    const [source] = await ctx.platform.db.select({ id: sources.id }).from(sources).where(and(eq(sources.id, file.parentId), eq(sources.userId, ctx.viewer.id)));
    return !!source;
  },
  async exportData(ctx) {
    const db = ctx.platform.db, me = ctx.viewer.id;
    const [allNotes, allSources, allSittings, allDrafts, photos] = await Promise.all([
      db.select().from(notes).where(eq(notes.userId, me)).orderBy(desc(notes.notedAt)), db.select().from(sources).where(eq(sources.userId, me)),
      db.select().from(sittings).where(eq(sittings.userId, me)), db.select().from(drafts).where(eq(drafts.userId, me)), db.select({ id: files.id }).from(files).where(eq(files.ownerId, me)),
    ]);
    return { records: { notes: allNotes, sources: allSources, sittings: allSittings, unsaved: allDrafts }, fileIds: photos.map((item) => item.id) };
  },
  migrations: [{
    id: "app-0001",
    sql: `CREATE TABLE sources (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL,
      url TEXT, cover_id TEXT, finished_at TEXT, used_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      -- statement-breakpoint
      CREATE INDEX sources_used_idx ON sources(user_id, used_at);
      -- statement-breakpoint
      CREATE TABLE sittings (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), source_id TEXT REFERENCES sources(id), started_at TEXT NOT NULL,
      active_at TEXT NOT NULL, ended_at TEXT, seconds INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      -- statement-breakpoint
      CREATE INDEX sittings_active_idx ON sittings(user_id, active_at);
      -- statement-breakpoint
      CREATE TABLE page_photos (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), state TEXT NOT NULL, words TEXT, page TEXT, error TEXT,
      read_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      -- statement-breakpoint
      CREATE TABLE notes (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), source_id TEXT REFERENCES sources(id), sitting_id TEXT REFERENCES sittings(id),
      position REAL NOT NULL, mine TEXT NOT NULL, theirs TEXT NOT NULL, page TEXT, photo_id TEXT, noted_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      -- statement-breakpoint
      CREATE INDEX notes_noted_idx ON notes(user_id, noted_at);
      -- statement-breakpoint
      CREATE INDEX notes_source_idx ON notes(source_id, noted_at);
      -- statement-breakpoint
      CREATE INDEX notes_sitting_idx ON notes(sitting_id, position);`,
  }, {
    // Notes still being written.
    id: "app-0002",
    sql: `CREATE TABLE drafts (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), note_updated_at TEXT, source_id TEXT, mine TEXT NOT NULL, theirs TEXT NOT NULL,
      quoting INTEGER NOT NULL, page TEXT, photo_id TEXT, saved_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      -- statement-breakpoint
      CREATE INDEX drafts_user_idx ON drafts(user_id, updated_at);`,
  }],
  actions: [
    defineAction({
      name: "list_notes", title: "Find notes", description: `Find the person's notes, newest first, by words, source, kind or date. Every word in query must appear somewhere in the note, its source's title or its author, so use few words and try others when nothing matches. ${attribution}`,
      input: z.object({
        query: z.string().max(200).optional(), sourceId: id.optional(), kind: kind.optional(),
        sourceless: z.boolean().optional().describe("Only the person's own thoughts, from no source."),
        ids: z.array(id).max(100).optional().describe("Only these notes."),
        since: z.string().datetime().optional(), until: z.string().datetime().optional(), limit: z.number().int().min(1).max(100).default(30),
      }),
      output: z.object({ notes: z.array(noteWithSource), more: z.boolean() }), effect: "read", retry: "safe", audience: [...both],
      handler: (ctx, input) => findNotes(ctx, { ...input, unread: !!input.ids }),
    }),
    defineAction({
      name: "list_sources", title: "Books and other sources", description: "List what the person has notes from: books, podcast episodes, articles, videos and AI chats, the most recently used first.",
      input: z.object({ query: z.string().max(200).optional(), kind: kind.optional(), limit: z.number().int().min(1).max(200).default(50) }),
      output: z.array(listed), effect: "read", retry: "safe", audience: [...both], handler: findSources,
    }),
    defineAction({
      name: "read_source", title: "Open a source", description: `Everything kept from one source, or with no id the person's own thoughts. ${attribution}`,
      input: z.object({ id: id.nullable(), limit: z.number().int().min(1).max(1000).default(500) }),
      output: z.object({ source: listed.omit({ notes: true }).nullable(), notes: z.array(note), sittings: z.array(sitting), total: z.number() }),
      effect: "read", retry: "safe", audience: [...both], handler: (ctx, input) => readSource(ctx, input.id, input.limit),
    }),
    defineAction({
      name: "save_source", title: "Add a source", description: "Add a book, podcast episode, article, video or AI chat to keep notes from. One they already have with the same title and author is returned instead.",
      input: z.object({ ...newSource, cover: z.string().url().max(1000).nullable().optional().describe("Leave out. The app's own search fills it in.") }),
      output: brief, effect: "write", retry: "safe", audience: [...both],
      handler: async (ctx, input) => { const row = await addSource(ctx, input); return { id: row.id, kind: row.kind, title: row.title, author: row.author, coverId: row.coverId }; },
    }),
    defineAction({
      name: "save_note", title: "Save a note", description: `Keep one thing the person learned or thought. ${attribution} Give sourceId from list_sources or save_source, or leave it out for a thought of their own. Save what they said as they said it, one idea a note. Keep the same id when retrying.`,
      input: z.object({ id, mine: words.default(""), theirs: words.default(""), page: page.optional(), sourceId: id.nullable().optional(), notedAt: z.string().datetime().optional().describe("When it was noted, if not now."), photoId: id.nullable().optional().describe("Leave out. The app's own screens use it.") }),
      output: note, effect: "write", retry: "safe", audience: [...both],
      handler: async (ctx, input) => {
        if (!input.mine.trim() && !input.theirs.trim() && !input.photoId) throw new TRPCError({ code: "BAD_REQUEST", message: "Write something first." });
        return addNote(ctx, input);
      },
    }),
    defineAction({
      name: "update_note", title: "Change a note", description: "Change a note's words, page or source. Only the fields you send change. Use its current updatedAt. Change the person's own words only when they ask.",
      input: z.object({ id, expectedUpdatedAt: z.string().datetime(), mine: words.optional(), theirs: words.optional(), page: page.optional(), sourceId: id.nullable().optional(), photoId: z.null().optional().describe("Leave out. The app's own screens use it to remove a photo.") }),
      output: note, effect: "write", retry: "unsafe", audience: [...both],
      handler: (ctx, { id, expectedUpdatedAt, ...changes }) => changeNote(ctx, id, expectedUpdatedAt, changes),
    }),
    defineAction({
      name: "import_notes", title: "Copy in older notes", description: `Copy notes the person already has somewhere else, about one source, dated when they were written. ${attribution} They show as one entry on the timeline. Make each id from where the note came from, so copying again adds nothing twice. What's already here stays as it is.`,
      input: z.object({
        source: z.object({ ...newSource, finished: z.boolean().optional(), coverImage: z.object({ mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]), base64: z.string().max(400_000) }).optional() }),
        sitting: z.object({ id, at: z.string().datetime() }),
        notes: z.array(z.object({ id, mine: words.default(""), theirs: words.default("") })).min(1).max(500),
      }),
      output: z.object({ sourceId: z.string(), added: z.number() }), effect: "write", retry: "safe", audience: [...both],
      handler: (ctx, { source: { coverImage, ...source }, ...rest }) => importNotes(ctx, { ...rest, source: { ...source, coverFile: coverImage ? { type: coverImage.mimeType, bytes: Uint8Array.from(atob(coverImage.base64), (letter) => letter.charCodeAt(0)) } : null } }),
    }),

    // The app's own screens.
    defineAction({
      name: "list_timeline", title: "Timeline", description: "Everything noted, newest first, for the app's timeline.", ...screens, effect: "read",
      input: z.object({ before: z.string().max(80).optional(), limit: z.number().int().min(1).max(60).default(30) }),
      output: z.object({ entries: z.array(z.object({ id: z.string(), at: z.string(), source: brief.nullable(), sitting: sitting.nullable(), notes: z.array(note), more: z.number() })), next: z.string().nullable() }),
      handler: (ctx, input) => timeline(ctx, input.before, input.limit),
    }),
    defineAction({
      name: "list_library", title: "Library", description: "Every source and how much was kept from each, for the app's library.", ...screens, effect: "read",
      input: z.object({}), output: z.object({ sources: z.array(listed), thoughts: z.object({ notes: z.number(), last: z.string().nullable() }) }), handler: library,
    }),
    defineAction({
      name: "read_covers", title: "Covers", description: "Several covers at once, for the app's screens inside an assistant.", ...screens, effect: "read",
      input: z.object({ ids: z.array(id).max(COVERS) }), output: z.array(z.object({ id: z.string(), url: z.string() })), handler: (ctx, input) => readCovers(ctx, input.ids),
    }),
    defineAction({
      name: "find_new_sources", title: "Look up a title", description: "Find the book or podcast episode someone means, or what a link is, for the app's own search. Sends only the words typed.", ...screens, effect: "read",
      input: z.object({ query: z.string().trim().min(1).max(500) }),
      output: z.array(z.object({ kind, title: z.string(), author: z.string(), url: z.string().nullable(), cover: z.string().nullable() })),
      handler: async (_ctx, { query }) => {
        if (!looksLikeLink(query)) return findByWords(query.slice(0, 120));
        const link = publicLink(query);
        return link ? [await describeLink(link)] : [];
      },
    }),
    defineAction({
      name: "update_source", title: "Change a source", description: "Correct a source's title, author or kind, or mark it finished.", ...screens, effect: "write",
      input: z.object({ id, title: z.string().trim().min(1).max(240).optional(), author: z.string().trim().max(160).optional(), kind: kind.optional(), finished: z.boolean().optional() }),
      output: brief, handler: async (ctx, { id, ...changes }) => { const row = await changeSource(ctx, id, changes); return { id: row.id, kind: row.kind, title: row.title, author: row.author, coverId: row.coverId }; },
    }),
    defineAction({
      name: "delete_source", title: "Delete a source", description: "Delete a source and the notes kept from it, as many as the person agreed to.", ...screens, effect: "delete",
      input: z.object({ id, notes: z.number().int().min(0) }), output: z.object({ id: z.string() }),
      handler: async (ctx, input) => { await deleteSource(ctx, input.id, input.notes); return { id: input.id }; },
    }),
    defineAction({
      name: "delete_note", title: "Delete a note", description: "Delete one note, and its photo.", ...screens, effect: "delete",
      input: z.object({ id }), output: z.object({ id: z.string() }), handler: async (ctx, input) => { await deleteNote(ctx, input.id); return input; },
    }),
    defineAction({
      name: "read_drafts", title: "Notes being written", description: "What the person has written and not saved yet.", ...screens, effect: "read",
      input: z.object({}), output: z.array(z.object({ ...draft, source: brief.nullable(), was: note.nullable(), changed: z.boolean() })), handler: (ctx) => readDrafts(ctx),
    }),
    defineAction({
      name: "save_draft", title: "Keep what's written", description: "Keep a note as the person writes it, before they save it. Answers with the note when it's saved already.", ...screens, effect: "write",
      input: z.object({ ...draft, sourceId: id.nullable(), changing: z.boolean().describe("Whether it changes a note they have.") }), output: z.object({ note: note.nullable() }), handler: saveDraft,
    }),
    defineAction({
      name: "drop_draft", title: "Forget what's written", description: "Forget a note that was being written, once it's saved or thrown away.", ...screens, effect: "delete",
      input: z.object({ id }), output: z.object({ id: z.string() }), handler: async (ctx, input) => { await dropDraft(ctx, input.id); return input; },
    }),
    defineAction({
      name: "read_page", title: "Open the page", description: "The full page that's open, or one by id.", ...screens, effect: "read",
      input: z.object({ id: id.optional() }), output: openPage, handler: (ctx, input) => readPage(ctx, input.id),
    }),
    defineAction({
      name: "save_page", title: "Save the page", description: "Save what changed on the full page as the person writes.", ...screens, effect: "write",
      input: z.object({
        id, sourceId: id.nullable(),
        blocks: z.array(z.object({ id, mine: words.default(""), theirs: words.default(""), position: z.number().finite(), photoId: id.nullable().optional(), page: page.optional() })).max(80),
        removed: z.array(id).max(80).default([]),
      }),
      output: z.object({ id: z.string(), savedAt: z.string() }), handler: savePage,
    }),
    defineAction({
      name: "end_page", title: "Finish the page", description: "Finish the full page, or keep writing on it.", ...screens, effect: "write",
      input: z.object({ id, done: z.boolean() }), output: openPage, handler: (ctx, input) => endPage(ctx, input.id, input.done),
    }),
    defineAction({
      name: "add_page_photo", title: "Add a page photo", description: "Start a photo of a page. The picture follows it.", ...screens, effect: "write",
      input: z.object({ id, title: z.string().max(200).optional() }), output: z.object({ id: z.string() }),
      handler: async (ctx, input) => ({ id: (await ownPhoto(ctx, input.id)).id }),
    }),
    defineAction({
      name: "read_page_photo", title: "Read a page photo", description: "Copy the highlighted words in a photo of a page.", ...screens, effect: "write",
      input: z.object({ id, again: z.boolean().optional().describe("Try one that failed again.") }), output: photo, handler: (ctx, input) => readPagePhoto(ctx, application, input.id, input.again),
    }),
    defineAction({
      name: "drop_page_photo", title: "Remove a page photo", description: "Remove a photo the person decided not to keep.", ...screens, effect: "delete",
      input: z.object({ id }), output: z.object({ id: z.string() }),
      handler: async (ctx, input) => {
        const own = await ctx.platform.db.select({ id: notes.id }).from(notes).where(and(eq(notes.userId, ctx.viewer.id), inArray(notes.photoId, [input.id])));
        if (!own.length) await removePhotos(ctx, [input.id]);
        return input;
      },
    }),
  ],
};
