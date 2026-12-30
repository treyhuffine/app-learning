import { and, asc, count, desc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import type { Context } from "@app-builder/core";
import { files } from "@app-builder/core/schema";
import { fetchCover } from "./lookup";
import { roots, spellings } from "./roots";
import { drafts, notes, pagePhotos, sittings, sources, type Kind } from "./schema";

/** Everything the app reads and writes, always as the person asking. */
export interface SourceBrief { id: string; kind: Kind; title: string; author: string; coverId: string | null }
export type SourceRow = typeof sources.$inferSelect;
export type NoteRow = typeof notes.$inferSelect;
export interface Note { id: string; mine: string; theirs: string; page: string | null; photoId: string | null; notedAt: string; updatedAt: string; sourceId: string | null; sittingId: string | null; position: number }
export interface Sitting { id: string; sourceId: string | null; startedAt: string; activeAt: string; open: boolean; minutes: number | null }
export interface Entry { id: string; at: string; source: SourceBrief | null; sitting: Sitting | null; notes: Note[]; more: number }

/** Unlikely to be more than this many covers on a screen, and small enough together for one answer. */
export const COVERS = 12;
const now = () => new Date().toISOString();
const later = (previous: string) => new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
/** As SQLite's own lower() does it, which leaves letters outside English as they are. */
const lowered = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const gone = (what: string) => new TRPCError({ code: "NOT_FOUND", message: `That ${what} is gone.` });
export const brief = (row: SourceRow): SourceBrief => ({ id: row.id, kind: row.kind, title: row.title, author: row.author, coverId: row.coverId });
export const note = (row: NoteRow): Note => ({ id: row.id, mine: row.mine, theirs: row.theirs, page: row.page, photoId: row.photoId, notedAt: row.notedAt, updatedAt: row.updatedAt, sourceId: row.sourceId, sittingId: row.sittingId, position: row.position });
const sitting = (row: typeof sittings.$inferSelect): Sitting => ({ id: row.id, sourceId: row.sourceId, startedAt: row.startedAt, activeAt: row.activeAt, open: !row.endedAt, minutes: row.seconds >= 60 ? Math.round(row.seconds / 60) : null });

/** A page nobody has written on for this long was left open, so it counts as done. */
const LEFT_OPEN_MS = 6 * 60 * 60_000;
/** A longer break than this between two notes isn't time spent reading. */
const BREAK_MS = 30 * 60_000;

// Sources

export async function ownSource(ctx: Context, id: string) {
  const [row] = await ctx.platform.db.select().from(sources).where(and(eq(sources.id, id), eq(sources.userId, ctx.viewer.id)));
  if (!row) throw gone("source");
  return row;
}
async function briefs(ctx: Context, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  const found = new Map<string, SourceBrief>();
  for (let start = 0; start < wanted.length; start += 80)
    for (const row of await ctx.platform.db.select().from(sources).where(and(eq(sources.userId, ctx.viewer.id), inArray(sources.id, wanted.slice(start, start + 80))))) found.set(row.id, brief(row));
  return found;
}
export interface NewSource { id: string; kind: Kind; title: string; author: string; url?: string | null; cover?: string | null; coverFile?: { bytes: Uint8Array; type: string } | null; usedAt?: string; finished?: boolean }
/** Add a source, or return the one they already have with that title. Its cover never holds it up for long. */
export async function addSource(ctx: Context, input: NewSource): Promise<SourceRow> {
  const db = ctx.platform.db, userId = ctx.viewer.id;
  const [known] = await db.select().from(sources).where(and(eq(sources.userId, userId), or(eq(sources.id, input.id),
    and(eq(sources.kind, input.kind), sql`lower(${sources.title}) = ${lowered(input.title)}`, input.author ? or(eq(sources.author, ""), sql`lower(${sources.author}) = ${lowered(input.author)}`) : undefined))));
  if (known) return known;
  const at = now();
  await db.insert(sources).values({ id: input.id, userId, kind: input.kind, title: input.title, author: input.author, url: input.url ?? null, coverId: null, finishedAt: input.finished ? input.usedAt ?? at : null, usedAt: input.usedAt ?? at, createdAt: at, updatedAt: at }).onConflictDoNothing();
  const row = await ownSource(ctx, input.id).catch(() => { throw new TRPCError({ code: "CONFLICT", message: "Choose a new record ID." }); });
  const cover = input.coverFile ?? (input.cover ? await fetchCover(input.cover) : null);
  if (!cover) return row;
  const coverId = crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(cover.bytes));
  const storageKey = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  await ctx.platform.storage.put(storageKey, cover.bytes, cover.type);
  await db.batch([
    db.insert(files).values({ id: coverId, storageKey, ownerId: userId, parentId: row.id, name: "cover", contentType: cover.type, size: cover.bytes.byteLength, createdAt: at }),
    db.update(sources).set({ coverId }).where(and(eq(sources.id, row.id), eq(sources.userId, userId))),
  ]);
  return { ...row, coverId };
}
export async function changeSource(ctx: Context, id: string, changes: Partial<Pick<SourceRow, "title" | "author" | "kind" | "url">> & { finished?: boolean }) {
  const row = await ownSource(ctx, id);
  const { finished, ...rest } = changes;
  const [updated] = await ctx.platform.db.update(sources).set({ ...rest, ...(finished === undefined ? {} : { finishedAt: finished ? row.finishedAt ?? now() : null }), updatedAt: later(row.updatedAt) })
    .where(and(eq(sources.id, id), eq(sources.userId, ctx.viewer.id))).returning();
  return updated;
}
/** Covers together, for a screen inside an assistant, where each picture asked for on its own is a round trip. */
export async function readCovers(ctx: Context, ids: string[]) {
  const rows = ids.length ? await ctx.platform.db.select({ id: files.id, key: files.storageKey, type: files.contentType }).from(files).where(and(eq(files.ownerId, ctx.viewer.id), inArray(files.id, ids.slice(0, COVERS)))) : [];
  const covers = await Promise.all(rows.map(async (row) => {
    const file = await ctx.platform.storage.get(row.key);
    if (!file) return [];
    const { bytes } = file;
    let text = "";
    for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
    return [{ id: row.id, url: `data:${row.type};base64,${btoa(text)}` }];
  }));
  return covers.flat();
}
/** Remove photos and covers, and their bytes when nothing else has the same picture. */
async function removeFiles(ctx: Context, parents: string[]) {
  const db = ctx.platform.db;
  for (let start = 0; start < parents.length; start += 80) {
    const rows = await db.select().from(files).where(and(eq(files.ownerId, ctx.viewer.id), inArray(files.parentId, parents.slice(start, start + 80))));
    for (const row of rows) {
      await db.delete(files).where(eq(files.id, row.id));
      const [same] = await db.select({ id: files.id }).from(files).where(eq(files.storageKey, row.storageKey)).limit(1);
      if (!same) await ctx.platform.storage.delete(row.storageKey);
    }
  }
}
export async function removePhotos(ctx: Context, ids: (string | null)[]) {
  const photos = ids.filter((id): id is string => !!id);
  await removeFiles(ctx, photos);
  for (let start = 0; start < photos.length; start += 80)
    await ctx.platform.db.delete(pagePhotos).where(and(eq(pagePhotos.userId, ctx.viewer.id), inArray(pagePhotos.id, photos.slice(start, start + 80))));
}
export async function deleteSource(ctx: Context, id: string, expectedNotes: number) {
  const db = ctx.platform.db;
  const [row] = await db.select().from(sources).where(and(eq(sources.id, id), eq(sources.userId, ctx.viewer.id)));
  if (!row) return;
  const own = await db.select({ photoId: notes.photoId }).from(notes).where(and(eq(notes.sourceId, id), eq(notes.userId, ctx.viewer.id)));
  // They agreed to delete a number of notes. More have come since, so ask again.
  if (own.length !== expectedNotes) throw new TRPCError({ code: "CONFLICT", message: `It has ${own.length} ${own.length === 1 ? "note" : "notes"} now. Check before deleting it.` });
  const pages = db.select({ id: sittings.id }).from(sittings).where(and(eq(sittings.sourceId, id), eq(sittings.userId, ctx.viewer.id)));
  await db.batch([
    db.delete(notes).where(and(eq(notes.sourceId, id), eq(notes.userId, ctx.viewer.id))),
    // One written on its page and then moved to something else stays, on its own.
    db.update(notes).set({ sittingId: null, position: 0 }).where(and(inArray(notes.sittingId, pages), eq(notes.userId, ctx.viewer.id))),
    db.delete(sittings).where(and(eq(sittings.sourceId, id), eq(sittings.userId, ctx.viewer.id))),
    db.delete(sources).where(and(eq(sources.id, id), eq(sources.userId, ctx.viewer.id))),
  ]);
  await removePhotos(ctx, own.map((item) => item.photoId));
  await removeFiles(ctx, [id]);
}

// Notes

/** Every word's root anywhere in the note, its source's title or its author. Curly and straight quotes are the same. */
const plain = (value: SQL | typeof notes.mine) => sql`replace(replace(replace(lower(${value}), '’', ''''), '“', '"'), '”', '"')`;
export function matching(query: string): SQL | undefined {
  const words = roots(query);
  const all = plain(sql`${notes.mine} || ' ' || ${notes.theirs} || ' ' || coalesce(${sources.title}, '') || ' ' || coalesce(${sources.author}, '')`);
  return words.length ? and(...words.map((word) => has(all, word))) : undefined;
}
const has = (text: SQL, word: string) => or(...spellings(word).map((spelling) => sql`instr(${text}, ${spelling}) > 0`));
export interface NoteSearch { query?: string; sourceId?: string; sourceless?: boolean; kind?: Kind; since?: string; until?: string; ids?: string[]; /** Also ones that are only a photo so far. */ unread?: boolean; limit: number }
export async function findNotes(ctx: Context, search: NoteSearch): Promise<{ notes: (Note & { source: SourceBrief | null })[]; more: boolean }> {
  const rows = await ctx.platform.db.select({ note: notes, source: sources }).from(notes).leftJoin(sources, eq(sources.id, notes.sourceId)).where(and(
    eq(notes.userId, ctx.viewer.id),
    search.unread ? undefined : or(sql`${notes.mine} <> ''`, sql`${notes.theirs} <> ''`),
    search.ids ? inArray(notes.id, search.ids) : undefined,
    search.sourceId ? eq(notes.sourceId, search.sourceId) : undefined,
    search.sourceless ? isNull(notes.sourceId) : undefined,
    search.kind ? eq(sources.kind, search.kind) : undefined,
    search.since ? sql`${notes.notedAt} >= ${search.since}` : undefined,
    search.until ? lt(notes.notedAt, search.until) : undefined,
    search.query ? matching(search.query) : undefined,
  )).orderBy(desc(notes.notedAt), asc(notes.position)).limit(search.limit + 1);
  return { notes: rows.slice(0, search.limit).map((row) => ({ ...note(row.note), source: row.source ? brief(row.source) : null })), more: rows.length > search.limit };
}
export async function findSources(ctx: Context, search: { query?: string; kind?: Kind; limit: number }) {
  const words = roots(search.query ?? "");
  const rows = await ctx.platform.db.select({ source: sources, notes: count(notes.id) }).from(sources).leftJoin(notes, eq(notes.sourceId, sources.id)).where(and(
    eq(sources.userId, ctx.viewer.id), search.kind ? eq(sources.kind, search.kind) : undefined,
    ...words.map((word) => has(plain(sql`${sources.title} || ' ' || ${sources.author}`), word)),
  )).groupBy(sources.id).orderBy(desc(sources.usedAt)).limit(search.limit);
  return rows.map((row) => ({ ...brief(row.source), url: row.source.url, finishedAt: row.source.finishedAt, usedAt: row.source.usedAt, updatedAt: row.source.updatedAt, notes: row.notes }));
}
/** A page photo's record. A note can be saved before its picture has arrived, so whichever comes first makes it. */
export async function ownPhoto(ctx: Context, id: string) {
  const db = ctx.platform.db, at = now();
  await db.insert(pagePhotos).values({ id, userId: ctx.viewer.id, state: "new", words: null, page: null, error: null, readAt: null, createdAt: at, updatedAt: at }).onConflictDoNothing();
  const [photo] = await db.select().from(pagePhotos).where(and(eq(pagePhotos.id, id), eq(pagePhotos.userId, ctx.viewer.id)));
  if (!photo) throw new TRPCError({ code: "CONFLICT", message: "Choose a new record ID." });
  return photo;
}
export interface NewNote { id: string; mine: string; theirs: string; page?: string | null; photoId?: string | null; sourceId?: string | null; notedAt?: string }
export async function addNote(ctx: Context, input: NewNote): Promise<Note> {
  const db = ctx.platform.db, userId = ctx.viewer.id, at = now();
  const [known] = await db.select().from(notes).where(eq(notes.id, input.id));
  if (known) {
    // Sent again, it's the same note, with whatever was changed since. Other words need an id of their own.
    const same = known.mine === input.mine.trim() && (known.theirs === input.theirs.trim() || (!!known.photoId && !input.theirs.trim()));
    if (known.userId !== userId || (!same && known.updatedAt === known.createdAt)) throw new TRPCError({ code: "CONFLICT", message: "Another note has this ID. Choose a new one." });
    return note(known);
  }
  if (input.sourceId) await ownSource(ctx, input.sourceId);
  // The model may have finished with the photo before the note was saved.
  const photo = input.photoId ? await ownPhoto(ctx, input.photoId) : null;
  const notedAt = input.notedAt ?? at;
  await db.insert(notes).values({ id: input.id, userId, sourceId: input.sourceId ?? null, sittingId: null, position: 0, mine: input.mine.trim(), theirs: input.theirs.trim() || (photo?.words ?? ""), page: input.page ?? photo?.page ?? null, photoId: input.photoId ?? null, notedAt, createdAt: at, updatedAt: at }).onConflictDoNothing();
  if (input.sourceId) await db.update(sources).set({ usedAt: sql`max(${sources.usedAt}, ${notedAt})` }).where(and(eq(sources.id, input.sourceId), eq(sources.userId, userId)));
  const [saved] = await db.select().from(notes).where(and(eq(notes.id, input.id), eq(notes.userId, userId)));
  if (!saved) throw new TRPCError({ code: "CONFLICT", message: "Choose a new record ID." });
  return note(saved);
}
export async function changeNote(ctx: Context, id: string, expectedUpdatedAt: string, changes: { mine?: string; theirs?: string; page?: string | null; sourceId?: string | null; photoId?: null }) {
  const db = ctx.platform.db;
  if (changes.sourceId) await ownSource(ctx, changes.sourceId);
  const [was] = await db.select().from(notes).where(and(eq(notes.id, id), eq(notes.userId, ctx.viewer.id)));
  // About something else now, it leaves the page it was written on.
  const moved = !!was?.sittingId && changes.sourceId !== undefined && changes.sourceId !== was.sourceId;
  const [updated] = await db.update(notes).set({ ...changes, ...(moved ? { sittingId: null, position: 0 } : {}), updatedAt: later(expectedUpdatedAt) })
    .where(and(eq(notes.id, id), eq(notes.userId, ctx.viewer.id), eq(notes.updatedAt, expectedUpdatedAt))).returning();
  if (!updated) throw new TRPCError({ code: "CONFLICT", message: "This note changed somewhere else. Open it again before saving." });
  if (moved) await dropEmpty(ctx, was.sittingId!);
  if (changes.photoId === null) await removePhotos(ctx, [was.photoId]);
  return note(updated);
}
export async function deleteNote(ctx: Context, id: string) {
  const db = ctx.platform.db;
  const [row] = await db.delete(notes).where(and(eq(notes.id, id), eq(notes.userId, ctx.viewer.id))).returning();
  if (!row) return;
  await removePhotos(ctx, [row.photoId]);
  if (row.sittingId) await dropEmpty(ctx, row.sittingId);
}

// Notes still being written

export interface DraftWords { id: string; sourceId: string | null; mine: string; theirs: string; quoting: boolean; page: string | null; photoId: string | null; savedAt: string | null }
/** One as the screens get it back: the note it changes when there is one, and whether that note has changed since. */
export interface KeptDraft extends Omit<DraftWords, "sourceId"> { source: SourceBrief | null; was: Note | null; changed: boolean }
/**
 * Keep what's written so far. A new note that's in the notes already isn't half written any more, so
 * it's answered with the note: a keep can arrive after the save it was sent before.
 */
export async function saveDraft(ctx: Context, input: DraftWords & { changing: boolean }): Promise<{ note: Note | null }> {
  const db = ctx.platform.db, userId = ctx.viewer.id, at = now(), { changing, ...words } = input;
  const [known] = await db.select().from(notes).where(and(eq(notes.id, input.id), eq(notes.userId, userId)));
  if (known && !changing) { await dropDraft(ctx, input.id); return { note: note(known) }; }
  const [old] = await db.select().from(drafts).where(eq(drafts.id, input.id));
  if (old && old.userId !== userId) throw new TRPCError({ code: "CONFLICT", message: "Choose a new record ID." });
  const next = { ...words, noteUpdatedAt: known ? old?.noteUpdatedAt ?? known.updatedAt : null, updatedAt: at };
  await db.insert(drafts).values({ ...next, userId, createdAt: at }).onConflictDoUpdate({ target: drafts.id, set: next, setWhere: eq(drafts.userId, userId) });
  return { note: null };
}
export async function dropDraft(ctx: Context, id: string) {
  await ctx.platform.db.delete(drafts).where(and(eq(drafts.id, id), eq(drafts.userId, ctx.viewer.id)));
}
export async function readDrafts(ctx: Context): Promise<KeptDraft[]> {
  const db = ctx.platform.db, userId = ctx.viewer.id;
  const rows = await db.select().from(drafts).where(eq(drafts.userId, userId)).orderBy(desc(drafts.updatedAt)).limit(30);
  const known = new Map((rows.length ? await db.select().from(notes).where(and(eq(notes.userId, userId), inArray(notes.id, rows.map((row) => row.id)))) : []).map((row) => [row.id, row]));
  const about = await briefs(ctx, rows.map((row) => row.sourceId));
  const found: KeptDraft[] = [];
  for (const row of rows) {
    const was = known.get(row.id), source = about.get(row.sourceId ?? "") ?? null;
    // Saved, and nothing written since.
    if (was && was.mine === row.mine.trim() && (was.theirs === row.theirs.trim() || (!!was.photoId && !row.theirs.trim())) && was.sourceId === (source?.id ?? null) && was.photoId === row.photoId) { await dropDraft(ctx, row.id); continue; }
    found.push({
      id: row.id, mine: row.mine, theirs: row.theirs, quoting: row.quoting, page: row.page, photoId: row.photoId, savedAt: was ? null : row.savedAt, source, was: was ? note(was) : null,
      // The words of its photo arriving isn't someone's change.
      changed: !!was && was.updatedAt !== row.noteUpdatedAt && !(was.photoId && !row.theirs.trim()),
    });
  }
  return found;
}

// The full page

const ownSitting = (ctx: Context, id: string) => and(eq(sittings.id, id), eq(sittings.userId, ctx.viewer.id));
async function dropEmpty(ctx: Context, id: string) {
  const [left] = await ctx.platform.db.select({ id: notes.id }).from(notes).where(and(eq(notes.sittingId, id), eq(notes.userId, ctx.viewer.id))).limit(1);
  if (!left) await ctx.platform.db.delete(sittings).where(and(ownSitting(ctx, id), sql`${sittings.endedAt} IS NOT NULL`));
  return !left;
}
/** End pages left open: ones nobody wrote on for hours, or all but the one being written on. */
async function endPages(ctx: Context, except?: string) {
  const db = ctx.platform.db, stale = new Date(Date.now() - LEFT_OPEN_MS).toISOString();
  const ended = await db.update(sittings).set({ endedAt: sql`${sittings.activeAt}`, updatedAt: now() }).where(and(
    eq(sittings.userId, ctx.viewer.id), isNull(sittings.endedAt), except ? sql`${sittings.id} <> ${except}` : lt(sittings.activeAt, stale))).returning({ id: sittings.id });
  for (const row of ended) await dropEmpty(ctx, row.id);
}
export interface Block { id: string; mine: string; theirs: string; position: number; photoId?: string | null; page?: string | null }
/** Save what changed on the page: only those notes, so two devices never undo each other. */
export async function savePage(ctx: Context, input: { id: string; sourceId: string | null; blocks: Block[]; removed: string[] }) {
  const db = ctx.platform.db, userId = ctx.viewer.id, at = now();
  let [page] = await db.select().from(sittings).where(eq(sittings.id, input.id));
  if (page && page.userId !== userId) throw new TRPCError({ code: "CONFLICT", message: "Choose a new record ID." });
  // Their words outlast what they're about, which may have been deleted on another device.
  const [about] = input.sourceId ? await db.select({ id: sources.id }).from(sources).where(and(eq(sources.id, input.sourceId), eq(sources.userId, userId))) : [];
  const sourceId = about?.id ?? null;
  if (!page) {
    await db.insert(sittings).values({ id: input.id, userId, sourceId, startedAt: at, activeAt: at, endedAt: null, seconds: 0, createdAt: at, updatedAt: at }).onConflictDoNothing();
    [page] = await db.select().from(sittings).where(ownSitting(ctx, input.id));
    await endPages(ctx, input.id);
  } else {
    // They changed what they're reading.
    if (page.sourceId !== sourceId) {
      await db.batch([
        db.update(sittings).set({ sourceId }).where(ownSitting(ctx, input.id)),
        db.update(notes).set({ sourceId }).where(and(eq(notes.sittingId, input.id), eq(notes.userId, userId))),
      ]);
      page = { ...page, sourceId };
    }
    const gap = Date.now() - Date.parse(page.activeAt);
    await db.update(sittings).set({ activeAt: at, updatedAt: at, seconds: page.seconds + (gap > 0 && gap <= BREAK_MS ? Math.round(gap / 1000) : 0) }).where(ownSitting(ctx, input.id));
  }
  const known = new Map((input.blocks.length ? await db.select().from(notes).where(inArray(notes.id, input.blocks.map((block) => block.id))) : []).map((row) => [row.id, row]));
  for (const block of input.blocks) {
    const row = known.get(block.id);
    if (row && row.userId !== userId) throw new TRPCError({ code: "CONFLICT", message: "Choose a new record ID." });
    // One that has left this page since keeps its new place, and what they wrote here.
    const words = { mine: block.mine.trim(), theirs: block.theirs.trim(), position: row && row.sittingId !== input.id ? row.position : block.position };
    if (row) {
      // A photo's words may have arrived here first.
      if (row.photoId && !words.theirs) words.theirs = row.theirs;
      await db.update(notes).set({ ...words, page: block.page ?? row.page, updatedAt: later(row.updatedAt) }).where(and(eq(notes.id, block.id), eq(notes.userId, userId)));
    } else {
      const photo = block.photoId ? await ownPhoto(ctx, block.photoId) : null;
      await db.insert(notes).values({ id: block.id, userId, sourceId: page.sourceId, sittingId: input.id, ...words, theirs: words.theirs || (photo?.words ?? ""), page: block.page ?? photo?.page ?? null, photoId: photo ? photo.id : null, notedAt: at, createdAt: at, updatedAt: at }).onConflictDoNothing();
    }
  }
  if (input.removed.length) {
    const removed = await db.delete(notes).where(and(eq(notes.userId, userId), eq(notes.sittingId, input.id), inArray(notes.id, input.removed))).returning({ photoId: notes.photoId });
    await removePhotos(ctx, removed.map((row) => row.photoId));
  }
  if (page.sourceId) await db.update(sources).set({ usedAt: at }).where(and(eq(sources.id, page.sourceId), eq(sources.userId, userId)));
  return { id: input.id, savedAt: at };
}
export async function readPage(ctx: Context, id?: string): Promise<{ sitting: Sitting; source: SourceBrief | null; notes: Note[] } | null> {
  const db = ctx.platform.db;
  if (!id) await endPages(ctx);
  const [row] = await db.select().from(sittings).where(id ? ownSitting(ctx, id) : and(eq(sittings.userId, ctx.viewer.id), isNull(sittings.endedAt))).orderBy(desc(sittings.activeAt)).limit(1);
  if (!row) return null;
  const list = await db.select().from(notes).where(and(eq(notes.sittingId, row.id), eq(notes.userId, ctx.viewer.id))).orderBy(asc(notes.position)).limit(1000);
  return { sitting: sitting(row), source: (await briefs(ctx, [row.sourceId])).get(row.sourceId ?? "") ?? null, notes: list.map(note) };
}
/** Done, or not after all. A page with nothing on it leaves no trace. */
export async function endPage(ctx: Context, id: string, done: boolean) {
  const db = ctx.platform.db;
  const [row] = await db.select().from(sittings).where(ownSitting(ctx, id));
  if (!row) return null;
  if (!done) {
    await endPages(ctx, id);
    await db.update(sittings).set({ endedAt: null, activeAt: now(), updatedAt: now() }).where(ownSitting(ctx, id));
  } else {
    if (!row.endedAt) await db.update(sittings).set({ endedAt: now(), updatedAt: now() }).where(ownSitting(ctx, id));
    await db.delete(notes).where(and(eq(notes.sittingId, id), eq(notes.userId, ctx.viewer.id), eq(notes.mine, ""), eq(notes.theirs, ""), isNull(notes.photoId)));
    if (await dropEmpty(ctx, id)) return null;
  }
  return readPage(ctx, id);
}

// Looking back

const cursorOf = (entry: { at: string; id: string }) => entry.at + "|" + entry.id;
/** Everything, newest first. A sitting is one entry, with its first notes. */
export async function timeline(ctx: Context, before: string | undefined, limit: number): Promise<{ entries: Entry[]; next: string | null }> {
  const db = ctx.platform.db, userId = ctx.viewer.id;
  if (!before) await endPages(ctx);
  const [at, id] = before?.split("|") ?? [];
  const [single, pages] = await Promise.all([
    db.select().from(notes).where(and(eq(notes.userId, userId), isNull(notes.sittingId), at ? or(lt(notes.notedAt, at), and(eq(notes.notedAt, at), lt(notes.id, id))) : undefined)).orderBy(desc(notes.notedAt), desc(notes.id)).limit(limit + 1),
    db.select().from(sittings).where(and(eq(sittings.userId, userId), at ? or(lt(sittings.activeAt, at), and(eq(sittings.activeAt, at), lt(sittings.id, id))) : undefined)).orderBy(desc(sittings.activeAt), desc(sittings.id)).limit(limit + 1),
  ]);
  const all = [...single.map((row) => ({ id: row.id, at: row.notedAt, sourceId: row.sourceId, note: row, page: null })), ...pages.map((row) => ({ id: row.id, at: row.activeAt, sourceId: row.sourceId, note: null, page: row }))]
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  const shown = all.slice(0, limit);
  const open = shown.flatMap((entry) => entry.page ? [entry.page.id] : []);
  const written = new Map<string, NoteRow[]>();
  for (let start = 0; start < open.length; start += 80)
    for (const row of await db.select().from(notes).where(and(eq(notes.userId, userId), inArray(notes.sittingId, open.slice(start, start + 80)))).orderBy(asc(notes.position))) written.set(row.sittingId!, [...written.get(row.sittingId!) ?? [], row]);
  const names = await briefs(ctx, shown.map((entry) => entry.sourceId));
  const entries = shown.map((entry): Entry => {
    const list = entry.note ? [entry.note] : written.get(entry.page!.id) ?? [];
    // One about a book opens the book, so two notes say enough. One about nothing has nowhere else to be read.
    const first = entry.page && entry.sourceId ? list.slice(0, 2) : list;
    return { id: entry.id, at: entry.at, source: names.get(entry.sourceId ?? "") ?? null, sitting: entry.page ? sitting(entry.page) : null, notes: first.map(note), more: list.length - first.length };
  });
  return { entries: entries.filter((entry) => entry.notes.length), next: all.length > limit ? cursorOf(shown[shown.length - 1]) : null };
}
export async function library(ctx: Context) {
  const list = await findSources(ctx, { limit: 1000 });
  const [thoughts] = await ctx.platform.db.select({ notes: count(notes.id), last: sql<string | null>`max(${notes.notedAt})` }).from(notes).where(and(eq(notes.userId, ctx.viewer.id), isNull(notes.sourceId)));
  return { sources: list, thoughts };
}
/** One source, or the person's own thoughts, and everything kept from it: the newest day first, each in the order it was written. */
export async function readSource(ctx: Context, id: string | null, limit: number) {
  const db = ctx.platform.db;
  const row = id ? await ownSource(ctx, id) : null;
  const where = and(eq(notes.userId, ctx.viewer.id), id ? eq(notes.sourceId, id) : isNull(notes.sourceId));
  const [[{ total }], list, pages] = await Promise.all([
    db.select({ total: count(notes.id) }).from(notes).where(where),
    db.select().from(notes).where(where).orderBy(desc(notes.notedAt), asc(notes.position)).limit(limit),
    db.select().from(sittings).where(and(eq(sittings.userId, ctx.viewer.id), id ? eq(sittings.sourceId, id) : isNull(sittings.sourceId))).orderBy(desc(sittings.activeAt)).limit(1000),
  ]);
  return { source: row ? { ...brief(row), url: row.url, finishedAt: row.finishedAt, usedAt: row.usedAt, updatedAt: row.updatedAt } : null, notes: list.map(note), sittings: pages.map(sitting), total };
}

/** Copy in one batch of older notes, dated when they were written. Safe to repeat: what's already here stays as it is. */
export async function importNotes(ctx: Context, input: { source: NewSource; sitting: { id: string; at: string }; notes: { id: string; mine: string; theirs: string }[] }) {
  const db = ctx.platform.db, userId = ctx.viewer.id, at = now(), when = input.sitting.at;
  const source = await addSource(ctx, { ...input.source, usedAt: when });
  await db.insert(sittings).values({ id: input.sitting.id, userId, sourceId: source.id, startedAt: when, activeAt: when, endedAt: when, seconds: 0, createdAt: at, updatedAt: at }).onConflictDoNothing();
  if (!(await db.select().from(sittings).where(ownSitting(ctx, input.sitting.id))).length) throw new TRPCError({ code: "CONFLICT", message: "Choose a new record ID." });
  let added = 0;
  for (let start = 0; start < input.notes.length; start += 5) {
    const rows = input.notes.slice(start, start + 5).map((item, index) => ({ id: item.id, userId, sourceId: source.id, sittingId: input.sitting.id, position: (start + index + 1) * 1024, mine: item.mine.trim(), theirs: item.theirs.trim(), page: null, photoId: null, notedAt: when, createdAt: at, updatedAt: at }));
    added += (await db.insert(notes).values(rows).onConflictDoNothing().returning({ id: notes.id })).length;
  }
  return { sourceId: source.id, added };
}
