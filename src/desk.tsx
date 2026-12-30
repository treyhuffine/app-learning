import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAppClient } from "@app-builder/core/react";
import { Drafts, filled, type Draft, type NoteWithSource } from "./drafts";
import { PageDoc, type Block, type OpenPage } from "./page-doc";
import type { PhotoState } from "./page-photo";
import type { Kind } from "./schema";
import type { Note, SourceBrief } from "./store";
import { refreshAll, useKept } from "./use-kept";

/** A source as the library lists it. */
export type Listed = SourceBrief & { url: string | null; finishedAt: string | null; usedAt: string; updatedAt: string; notes: number };
export type Library = { sources: Listed[]; thoughts: { notes: number; last: string | null } };
export type Found = { kind: Kind; title: string; author: string; url: string | null; cover: string | null };

const DAY = 86_400_000;
/** What they're in the middle of: a book not finished lately, or anything else from the last week. */
export const inTheMiddle = (source: Listed) => !source.finishedAt && Date.now() - Date.parse(source.usedAt) < (source.kind === "book" ? 45 : 7) * DAY;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const problemOf = (error: unknown) => (error as Error).message || "Please try again.";

interface Desk {
  library: Library | undefined;
  /** The source on screen, which a new note is about: null on their own thoughts, undefined anywhere else. */
  setHere(source: SourceBrief | null | undefined): void;
  /** What's written and not in the notes yet. */
  drafts: Drafts;
  /** What a new note is about unless they say otherwise. */
  about: SourceBrief | null;
  /** The note open on the sheet. */
  writing: string | null;
  openNote(source?: SourceBrief | null): void;
  editNote(note: NoteWithSource): void;
  /** Go on with one that isn't saved yet. */
  reopen(draft: Draft): void;
  closeNote(): void;
  throwAway(id: string): void;
  saveNote(id: string): Promise<void>;
  deleteNote(note: Note): Promise<void>;
  /** Carry on with a note on the full page. */
  toFullPage(id: string): void;
  /** Whether the host is listening to them talk. The words aren't here yet, so nothing is saved until they are. */
  listening: boolean;
  setListening(listening: boolean): void;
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
  /** It's been deleted, so nothing here is about it any more. */
  forgetSource(id: string): void;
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

/** Redraws when what's not saved yet changes. Typing doesn't count, so no list redraws with every letter. */
export function useDrafts() {
  const { drafts } = useDesk();
  useSyncExternalStore(drafts.subscribe, drafts.snapshot, drafts.snapshot);
  return drafts;
}

/** What outlives any one screen: the note being written, the open page, and photos still being read. */
export function Desk({ children }: { children: React.ReactNode }) {
  const client = useAppClient();
  const { call } = client;
  const { data: library } = useKept<Library>("list_library");
  const here = useRef<SourceBrief | null | undefined>(undefined);
  const [writing, setWriting] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [page, setPage] = useState<PageDoc | null>(null);
  const [pageShown, setPageShown] = useState(false);
  const [finished, setFinished] = useState<OpenPage | null>(null);
  const [toast, setToast] = useState("");
  const pageNow = useRef(page); pageNow.current = page;
  const writingNow = useRef(writing); writingNow.current = writing;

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
  const latest = middle[0];
  // What they're on, or what they've been in the middle of these two weeks. Otherwise a thought of their own.
  const about = latest && Date.now() - Date.parse(latest.usedAt) < 14 * DAY ? latest : null;
  const now = useRef({ client, call, say }); now.current = { client, call, say };
  const [drafts] = useState(() => new Drafts((name, input) => now.current.call(name, input), {
    // In a browser a new note waits on the device until it can go. Inside an assistant there's nowhere to keep it, so it's sent now.
    queue: client.embedded ? undefined : (input) => now.current.client.save("save_note", input),
    onSaved: ({ source }, isNew) => {
      const { client, say } = now.current;
      if (isNew) { client.didChange(source ? `Saved a note from “${source.title}”` : "Saved a thought"); say("Saved"); }
      if (client.embedded || !isNew) refreshAll();
    },
  }));
  useEffect(() => {
    void drafts.load();
    // Coming back to it, perhaps from another device. Leaving, the last words go too.
    const seen = () => { if (document.visibilityState === "visible") void drafts.load(); else void drafts.keep().catch(() => {}); };
    const leaving = () => { void drafts.keep().catch(() => {}); };
    const asking = (event: BeforeUnloadEvent) => { if (drafts.waiting) { leaving(); event.preventDefault(); } };
    const online = () => drafts.retry();
    // The app's own lists have what was saved a while ago.
    const settling = setInterval(() => drafts.settle(navigator.onLine), 5000);
    document.addEventListener("visibilitychange", seen); window.addEventListener("pagehide", leaving); window.addEventListener("beforeunload", asking); window.addEventListener("online", online);
    return () => { clearInterval(settling); drafts.stop(); document.removeEventListener("visibilitychange", seen); window.removeEventListener("pagehide", leaving); window.removeEventListener("beforeunload", asking); window.removeEventListener("online", online); };
  }, [drafts]);
  useEffect(() => { for (const photo of Object.values(photos)) if (photo.state === "done") drafts.photoRead(photo.id, photo.words, photo.page); }, [drafts, photos, writing]);

  const openNote = useCallback<Desk["openNote"]>((source) => setWriting(drafts.begin(source !== undefined ? source : here.current !== undefined ? here.current : about)), [drafts, about]);
  const editNote = useCallback<Desk["editNote"]>((note) => setWriting(drafts.edit(note)), [drafts]);
  const reopen = useCallback<Desk["reopen"]>((draft) => setWriting(drafts.reopen(draft.id)), [drafts]);
  const closeNote = useCallback(() => { if (writingNow.current) drafts.close(writingNow.current); setWriting(null); }, [drafts]);
  const throwAway = useCallback<Desk["throwAway"]>((id) => {
    const draft = drafts.get(id);
    drafts.drop(id);
    // A photo only this one had goes with it.
    if (draft?.photoId && !draft.was) { unsent.current.delete(draft.photoId); void call("drop_page_photo", { id: draft.photoId }).catch(() => {}); }
    if (writingNow.current === id) setWriting(null);
  }, [drafts, call]);
  const saveNote = useCallback<Desk["saveNote"]>(async (id) => {
    const isNew = !drafts.get(id)?.was;
    const saving = drafts.save(id);
    // A new one is on its way, so they can go on. If it can't be saved it says so in the list. A change stays here until it's in.
    if (isNew) { if (writingNow.current === id) setWriting(null); await saving.catch(() => {}); return; }
    if (await saving && writingNow.current === id) setWriting(null);
  }, [drafts]);
  const deleteNote = useCallback<Desk["deleteNote"]>(async (note) => {
    await call("delete_note", { id: note.id });
    drafts.forgetNote(note.id);
    setWriting(null); refreshAll(); say("Deleted");
  }, [drafts, call, say]);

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
  const startPage = useCallback((source: SourceBrief | null, words: Partial<Block>[] = []): PageDoc => {
    const now = pageNow.current;
    setFinished(null); setPageShown(true);
    if (now && now.source?.id === source?.id) {
      const last = now.blocks[now.blocks.length - 1];
      if (words.length && !last.mine && !last.theirs && !last.photoId) now.remove(last.id);
      for (const block of words) now.add(now.blocks.length, block);
      return now;
    }
    // Starting another finishes this one, once its last words are in.
    if (now?.waiting) void now.save().catch(() => {});
    const next = new PageDoc(call, crypto.randomUUID(), source, words);
    pageNow.current = next; setPage(next);
    return next;
  }, [call]);
  const toFullPage = useCallback<Desk["toFullPage"]>((id) => {
    const draft = drafts.get(id);
    if (!draft) return;
    const { mine, theirs, page, photoId } = draft, words: Partial<Block>[] = [];
    if (theirs.trim() || photoId) words.push({ theirs, page, photoId });
    if (mine.trim() || words.length) words.push({ mine });
    const doc = startPage(draft.source, filled(draft) ? words : []);
    // It's only forgotten here once the page has it.
    const saved = async () => { for (;;) try { await doc.save(); return; } catch { await wait(4000); } };
    if (filled(draft)) drafts.moveTo(id, saved()); else drafts.drop(id);
    setWriting(null);
  }, [drafts, startPage]);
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
  const forgetSource = useCallback<Desk["forgetSource"]>((id) => {
    drafts.forgetSource(id);
    if (pageNow.current?.source?.id === id) { pageNow.current.stop(); setPage(null); setPageShown(false); }
  }, [drafts]);

  const value = useMemo<Desk>(() => ({
    library, setHere: (source) => { here.current = source; }, drafts, about, writing, openNote, editNote, reopen, closeNote, throwAway, saveNote, deleteNote, toFullPage, listening, setListening,
    page, pageShown, startPage, putAway, showPage, finishPage, finished, keepWriting, closeFinished, forgetSource, addSource, photos, addPhoto, readPhoto, toast, say,
  }), [library, drafts, about, writing, openNote, editNote, reopen, closeNote, throwAway, saveNote, deleteNote, toFullPage, listening, page, pageShown, startPage, putAway, showPage, finishPage, finished, keepWriting, closeFinished, forgetSource, addSource, photos, addPhoto, readPhoto, toast, say]);
  return <DeskContext.Provider value={value}>{children}</DeskContext.Provider>;
}
