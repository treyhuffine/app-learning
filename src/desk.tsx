import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAppClient } from "@app-builder/core/react";
import { PageDoc, type Block, type OpenPage } from "./page-doc";
import type { PhotoState } from "./page-photo";
import type { Kind } from "./schema";
import type { Note, SourceBrief } from "./store";
import { refreshAll, useKept } from "./use-kept";

/** A source as the library lists it. */
export type Listed = SourceBrief & { url: string | null; finishedAt: string | null; usedAt: string; updatedAt: string; notes: number };
export type Library = { sources: Listed[]; thoughts: { notes: number; last: string | null } };
export type NoteWithSource = Note & { source: SourceBrief | null };
export type Found = { kind: Kind; title: string; author: string; url: string | null; cover: string | null };
/** A note being written, or one being changed (`was`). */
export interface Draft { id: string; was: Note | null; source: SourceBrief | null; mine: string; theirs: string; quoting: boolean; page: string | null; photoId: string | null; problem: string }

const DAY = 86_400_000;
/** What they're in the middle of: a book not finished lately, or anything else from the last week. */
export const inTheMiddle = (source: Listed) => !source.finishedAt && Date.now() - Date.parse(source.usedAt) < (source.kind === "book" ? 45 : 7) * DAY;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const problemOf = (error: unknown) => (error as Error).message || "Please try again.";

interface Desk {
  library: Library | undefined;
  /** The source on screen, which a new note is about: null on their own thoughts, undefined anywhere else. */
  setHere(source: SourceBrief | null | undefined): void;
  draft: Draft | null;
  newDraft(source?: SourceBrief | null): Draft;
  /** What's half written on the computer's Timeline while they look elsewhere. */
  resting: React.RefObject<Draft | null>;
  openNote(source?: SourceBrief | null): void;
  editNote(note: NoteWithSource): void;
  closeNote(): void;
  saveNote(draft: Draft): Promise<void>;
  deleteNote(note: Note): Promise<void>;
  /** Notes just saved, shown until the app's own list has them. */
  fresh: NoteWithSource[];
  page: PageDoc | null;
  pageShown: boolean;
  startPage(source: SourceBrief | null, words?: Partial<Block>[]): void;
  putAway(): void;
  showPage(): void;
  finishPage(): Promise<void>;
  /** The page just finished, until it's closed. */
  finished: OpenPage | null;
  keepWriting(): Promise<void>;
  closeFinished(): void;
  /** Add a source, answering the one they already have if it's there. */
  addSource(found: Pick<Found, "kind" | "title" | "author"> & Partial<Found>): Promise<SourceBrief>;
  photos: Record<string, PhotoState>;
  addPhoto(photo: File): string;
  readPhoto(id: string, again?: boolean): Promise<void>;
  toast: string;
  say(text: string): void;
}
const DeskContext = createContext<Desk | null>(null);
export function useDesk() {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error("Wrap this screen in Desk.");
  return desk;
}

/** What outlives any one screen: the note being written, the open page, and photos still being read. */
export function Desk({ children }: { children: React.ReactNode }) {
  const client = useAppClient();
  const { call } = client;
  const { data: library } = useKept<Library>("list_library");
  const here = useRef<SourceBrief | null | undefined>(undefined);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fresh, setFresh] = useState<NoteWithSource[]>([]);
  const [page, setPage] = useState<PageDoc | null>(null);
  const [pageShown, setPageShown] = useState(false);
  const [finished, setFinished] = useState<OpenPage | null>(null);
  const [toast, setToast] = useState("");
  const pageNow = useRef(page); pageNow.current = page;
  const freshNow = useRef(fresh); freshNow.current = fresh;
  const resting = useRef<Draft | null>(null);

  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((text: string) => { setToast(text); clearTimeout(quiet.current); quiet.current = setTimeout(() => setToast(""), 2600); }, []);

  // Photos

  const [photos, setPhotos] = useState<Record<string, PhotoState>>({});
  const reading = useRef(new Set<string>());
  /** Photos that didn't reach the app, to send again. */
  const unsent = useRef(new Map<string, File>());
  const setPhoto = useCallback((id: string, state: Partial<PhotoState>) => setPhotos((all) => ({ ...all, [id]: { id, state: "reading", words: "", page: null, error: null, needsRi: false, ...state } })), []);
  const readPhoto = useCallback(async (id: string, again = false) => {
    if (reading.current.has(id)) return;
    reading.current.add(id);
    try {
      setPhoto(id, {});
      const file = unsent.current.get(id);
      if (file) {
        try { await client.save("add_page_photo", { id, title: "A photo of a page" }, [{ id, parentId: id, file }]); unsent.current.delete(id); }
        catch (error) { setPhoto(id, { state: "failed", error: problemOf(error) }); return; }
      }
      // Reading takes the model a few seconds, and goes on in the app if this call gives up first.
      let ask = again;
      for (const started = Date.now(); ;) {
        const waited = Date.now() - started;
        try {
          const now = await call<PhotoState>("read_page_photo", { id, ...(ask ? { again: true } : {}) });
          ask = false;
          if (now.state === "done" || now.state === "failed") {
            setPhoto(id, now);
            if (now.state === "done") refreshAll();
            return;
          }
          if (now.state === "waiting" && waited > 60_000) { setPhoto(id, { state: "failed", error: "The photo hasn’t arrived yet." }); return; }
        } catch (error) { if (waited > 180_000) { setPhoto(id, { state: "failed", error: problemOf(error) }); return; } }
        await wait(1500);
      }
    } finally { reading.current.delete(id); }
  }, [client, call, setPhoto]);
  const addPhoto = useCallback((photo: File) => {
    const id = crypto.randomUUID();
    unsent.current.set(id, photo);
    void readPhoto(id);
    return id;
  }, [readPhoto]);

  // Sources and notes

  const addSource = useCallback<Desk["addSource"]>(async ({ kind, title, author, url, cover }) => {
    const source = await call<SourceBrief>("save_source", { id: crypto.randomUUID(), kind, title: title.trim(), author: author.trim(), url: url ?? null, cover: cover ?? null });
    refreshAll();
    return source;
  }, [call]);

  const middle = useMemo(() => library?.sources.filter(inTheMiddle) ?? [], [library]);
  const newDraft = useCallback<Desk["newDraft"]>((source) => {
    const latest = middle[0];
    // What they're on, or what they've been in the middle of these two weeks. Otherwise a thought of their own.
    const about = source !== undefined ? source : here.current !== undefined ? here.current : latest && Date.now() - Date.parse(latest.usedAt) < 14 * DAY ? latest : null;
    return { id: crypto.randomUUID(), was: null, source: about, mine: "", theirs: "", quoting: false, page: null, photoId: null, problem: "" };
  }, [middle]);
  const openNote = useCallback<Desk["openNote"]>((source) => setDraft(newDraft(source)), [newDraft]);
  const editNote = useCallback<Desk["editNote"]>(({ source, ...note }) => setDraft({ id: note.id, was: note, source, mine: note.mine, theirs: note.theirs, quoting: !!note.theirs || !!note.photoId, page: note.page, photoId: note.photoId, problem: "" }), []);
  const saveNote = useCallback<Desk["saveNote"]>(async (written) => {
    const { was, source, photoId } = written;
    const words = { mine: written.mine.trim(), theirs: written.theirs.trim(), page: written.page };
    if (was) {
      // Changed in place, so it's still here to fix if the app says no.
      const latest = photoId && !was.theirs ? photos[photoId]?.words : undefined;
      const change = { mine: words.mine, theirs: words.theirs || latest || "", page: words.page, sourceId: source?.id ?? null };
      const send = (expectedUpdatedAt: string) => call<Note>("update_note", { id: was.id, expectedUpdatedAt, ...change });
      await send(was.updatedAt).catch(async (error) => {
        // One saved a moment ago may still be on its way, and carries this device's time until it's read back.
        // A photo's words may have arrived too. Only different words are someone else's change.
        for (let turn = 0; ; turn++) {
          const [now] = (await call<{ notes: Note[] }>("list_notes", { ids: [was.id] })).notes;
          if (now) { if (now.mine !== was.mine || (now.theirs !== was.theirs && (was.theirs || !photoId))) throw error; return send(now.updatedAt); }
          if (turn > 8 || !freshNow.current.some((note) => note.id === was.id)) throw error;
          await wait(500);
        }
      });
      setFresh((all) => all.map((note) => note.id === was.id ? { ...note, ...change, source } : note));
      setDraft(null); refreshAll();
      return;
    }
    const at = new Date().toISOString();
    const shown: NoteWithSource = { id: written.id, ...words, photoId, notedAt: at, updatedAt: at, sourceId: source?.id ?? null, sittingId: null, position: 0, source };
    setFresh((all) => [shown, ...all.filter((note) => note.id !== shown.id)]);
    setDraft(null);
    try {
      await client.save("save_note", { id: written.id, ...words, sourceId: source?.id ?? null, photoId, notedAt: at });
      client.didChange(source ? `Saved a note from “${source.title}”` : "Saved a thought");
      if (client.embedded) refreshAll();
      say("Saved");
    } catch (error) {
      setFresh((all) => all.filter((note) => note.id !== shown.id));
      setDraft({ ...written, problem: problemOf(error) });
    }
  }, [call, client, photos, say]);
  const deleteNote = useCallback<Desk["deleteNote"]>(async (note) => {
    await call("delete_note", { id: note.id });
    setFresh((all) => all.filter((item) => item.id !== note.id));
    setDraft(null); refreshAll(); say("Deleted");
  }, [call, say]);
  // The app's own lists have it by now.
  useEffect(() => {
    if (!fresh.length) return;
    const timer = setTimeout(() => { if (navigator.onLine) setFresh((all) => all.filter((note) => Date.now() - Date.parse(note.updatedAt) < 20_000)); }, 21_000);
    return () => clearTimeout(timer);
  }, [fresh]);

  // The full page

  const readOpen = useCallback(async () => {
    const now = pageNow.current;
    if (now?.waiting) return;
    const open = await call<OpenPage | null>("read_page", {}).catch(() => undefined);
    if (open === undefined || pageNow.current !== now || now?.waiting) return;
    if (!open) { if (now?.kept) { setPage(null); setPageShown(false); } return; }
    if (now?.id === open.sitting.id) now.take(open);
    else if (!now?.filled) setPage(PageDoc.from(call, open));
  }, [call]);
  useEffect(() => {
    void readOpen();
    // Coming back to it, perhaps from another device.
    const back = () => { if (document.visibilityState === "visible") void readOpen(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [readOpen]);
  useEffect(() => {
    if (!page) return;
    const leaving = () => { if (page.waiting) void page.save().catch(() => {}); };
    const hidden = () => { if (document.visibilityState === "hidden") leaving(); };
    const asking = (event: BeforeUnloadEvent) => { if (page.waiting) { leaving(); event.preventDefault(); } };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leaving);
    window.addEventListener("beforeunload", asking);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", leaving); window.removeEventListener("beforeunload", asking); };
  }, [page]);
  const startPage = useCallback<Desk["startPage"]>((source, words = []) => {
    const now = pageNow.current;
    setDraft(null); setFinished(null); setPageShown(true);
    if (now && now.source?.id === source?.id) {
      const last = now.blocks[now.blocks.length - 1];
      if (words.length && !last.mine && !last.theirs && !last.photoId) now.remove(last.id);
      for (const block of words) now.insert(now.blocks.length, block);
      return;
    }
    // Starting another finishes this one, once its last words are in.
    if (now?.waiting) void now.save().catch(() => {});
    setPage(new PageDoc(call, crypto.randomUUID(), source, words));
  }, [call]);
  const putAway = useCallback(() => {
    const now = pageNow.current;
    setPageShown(false);
    if (!now) return;
    if (!now.filled && !now.waiting && !now.kept) { setPage(null); return; }
    void now.save().then(refreshAll, () => {});
  }, []);
  const showPage = useCallback(() => { setPageShown(true); void readOpen(); }, [readOpen]);
  const finishPage = useCallback(async () => {
    const now = pageNow.current;
    if (!now) return;
    await now.save();
    const done = await call<OpenPage | null>("end_page", { id: now.id, done: true });
    now.stop();
    setPage(null); setFinished(done);
    if (!done) setPageShown(false);
    else client.didChange(`Finished a page of ${done.notes.length} ${done.notes.length === 1 ? "note" : "notes"}${done.source ? ` on “${done.source.title}”` : ""}`);
    refreshAll();
  }, [call, client]);
  const keepWriting = useCallback(async () => {
    if (!finished) return;
    const open = await call<OpenPage | null>("end_page", { id: finished.sitting.id, done: false });
    setFinished(null);
    if (open) setPage(PageDoc.from(call, open)); else setPageShown(false);
    refreshAll();
  }, [call, finished]);
  const closeFinished = useCallback(() => { setFinished(null); setPageShown(false); }, []);

  const value = useMemo<Desk>(() => ({
    library, setHere: (source) => { here.current = source; }, draft, newDraft, resting, openNote, editNote, closeNote: () => setDraft(null), saveNote, deleteNote, fresh,
    page, pageShown, startPage, putAway, showPage, finishPage, finished, keepWriting, closeFinished, addSource, photos, addPhoto, readPhoto, toast, say,
  }), [library, draft, newDraft, openNote, editNote, saveNote, deleteNote, fresh, page, pageShown, startPage, putAway, showPage, finishPage, finished, keepWriting, closeFinished, addSource, photos, addPhoto, readPhoto, toast, say]);
  return <DeskContext.Provider value={value}>{children}</DeskContext.Provider>;
}
