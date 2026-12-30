import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { users } from "@app-builder/core/schema";
import { KINDS } from "./kind-names";

export { KINDS, type Kind } from "./kind-names";

export const sources = sqliteTable("sources", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  kind: text("kind", { enum: KINDS }).notNull(),
  title: text("title").notNull(),
  /** Who made it: a book's author, or a podcast's show. */
  author: text("author").notNull(),
  url: text("url"),
  /** Its cover, one of the app's photos (`files`), whose parent is this source. */
  coverId: text("cover_id"),
  finishedAt: text("finished_at"),
  /** When the person last wrote about it, which decides what they're in the middle of. */
  usedAt: text("used_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("sources_used_idx").on(table.userId, table.usedAt)]);

/** One stretch of writing on the full page. It's open until `endedAt`, and one entry on the timeline. */
export const sittings = sqliteTable("sittings", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  sourceId: text("source_id").references(() => sources.id),
  startedAt: text("started_at").notNull(),
  /** The last time anything was written. */
  activeAt: text("active_at").notNull(),
  endedAt: text("ended_at"),
  /** Time spent, without the long breaks. */
  seconds: integer("seconds").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("sittings_active_idx").on(table.userId, table.activeAt)]);

/** A photo of a page, and what the person's model read in it. The picture is the file with the same id. */
export const pagePhotos = sqliteTable("page_photos", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  state: text("state", { enum: ["new", "reading", "done", "failed"] }).notNull(),
  words: text("words"),
  page: text("page"),
  error: text("error"),
  /** When reading began. A server that stopped halfway leaves it here, so the person can try again. */
  readAt: text("read_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * A note still being written, or changes to one that aren't saved yet, kept as they type. The id is the
 * note's own, so saving it and keeping it can never make two. It goes once the note has the words.
 */
export const drafts = sqliteTable("drafts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  /** The note's `updatedAt` when they began changing it. Null for a new note. */
  noteUpdatedAt: text("note_updated_at"),
  /** What it's about. A source deleted since leaves it a thought of their own. */
  sourceId: text("source_id"),
  mine: text("mine").notNull(),
  theirs: text("theirs").notNull(),
  quoting: integer("quoting", { mode: "boolean" }).notNull(),
  page: text("page"),
  photoId: text("photo_id"),
  /** When they pressed Save on a new note that hasn't reached the notes yet. */
  savedAt: text("saved_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("drafts_user_idx").on(table.userId, table.updatedAt)]);

export const notes = sqliteTable("notes", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  sourceId: text("source_id").references(() => sources.id),
  sittingId: text("sitting_id").references(() => sittings.id),
  /** Its place on the page it was written on. */
  position: real("position").notNull(),
  /** The person's own words. */
  mine: text("mine").notNull(),
  /** The source's words. */
  theirs: text("theirs").notNull(),
  page: text("page"),
  photoId: text("photo_id"),
  notedAt: text("noted_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("notes_noted_idx").on(table.userId, table.notedAt),
  index("notes_source_idx").on(table.sourceId, table.notedAt),
  index("notes_sitting_idx").on(table.sittingId, table.position),
]);
