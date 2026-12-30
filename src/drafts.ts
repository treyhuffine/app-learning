import { fits } from "./room";
import type { KeptDraft, Note, SourceBrief } from "./store";

export type NoteWithSource = Note & { source: SourceBrief | null };
/** A note being written, or one being changed (`was`). */
export interface Draft {
  id: string; was: Note | null; source: SourceBrief | null; mine: string; theirs: string; quoting: boolean; page: string | null; photoId: string | null;
  /** When they pressed Save on a new note: it's on its way, or waiting to be sent again. */
  savedAt: string | null;
  /** Why it isn't saved yet, or empty. */
  problem: string;
  /** Whether they chose what it's about, rather than the app. */
  chosen: boolean;
  /** Grows when the words change some other way than by typing. */
  rev: number;
}
type Call = <T>(name: string, input: Record<string, unknown>) => Promise<T>;
type Sent = { mine: string; theirs: string; sourceId: string | null };

const CHANGED = "This note changed somewhere else since you opened it. Save again to put these words in its place.";
/** How long a note just saved is shown from here, while the app's own lists catch up. */
const FRESH_MS = 20_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const problemOf = (error: unknown) => (error as Error).message || "Please try again.";
const sentOf = (draft: Draft): Sent => ({ mine: draft.mine.trim(), theirs: draft.theirs.trim(), sourceId: draft.source?.id ?? null });
/** A photo's words can reach the note before they reach this screen. */
const same = (note: Note, sent: Sent) => note.mine === sent.mine && (note.theirs === sent.theirs || (!!note.photoId && !sent.theirs)) && note.sourceId === sent.sourceId;
export const filled = (draft: Pick<Draft, "mine" | "theirs" | "photoId">) => !!(draft.mine.trim() || draft.theirs.trim() || draft.photoId);
/** Whether there's anything here that isn't in their notes. */
export const written = (draft: Draft) => filled(draft) && (!draft.was || !same(draft.was, sentOf(draft)) || draft.was.photoId !== draft.photoId);
/** The note they changed isn't what it was any more. `now` is what it says today. */
class Changed extends Error { constructor(public now: Note) { super(CHANGED); } }

/**
 * Everything written that isn't in the notes yet. It's kept in the app as they type, so closing the
 * screen or losing the connection loses nothing, and one that can't be saved waits here and tries
 * again without touching whatever they're writing now. Forms read a draft from here and change it here.
 */
export class Drafts {
  /** The latest first. A blank one is here too, once a form is showing it. */
  list: Draft[] = [];
  /** Notes just saved, shown until the app's own lists have them. */
  fresh: NoteWithSource[] = [];
  /** Grows when a draft comes, goes, or changes in a way a list shows. Typing isn't one. */
  version = 0;
  private listeners = new Set<() => void>();
  private dirty = new Set<string>();
  private gone = new Set<string>();
  /** What the app is keeping. */
  private stored = new Set<string>();
  /** What Save last sent. It may have arrived even when the answer didn't. */
  private sent = new Map<string, Sent>();
  private saving = new Map<string, Promise<boolean>>();
  /** Moved to the full page, which is still being saved. */
  private moving = new Set<string>();
  private touched = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private again: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private stopped = false;
  private keeping: Promise<void> | null = null;

  constructor(private call: Call, private options: {
    /** A browser's own list of things to send, which keeps a new note on the device until it can. Without one, a save is sent right away. */
    queue?(input: Record<string, unknown>): Promise<void>;
    onSaved?(note: NoteWithSource, isNew: boolean): void;
  } = {}) {}

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.version;
  private tell(listed: boolean) { if (listed) this.version++; for (const listener of this.listeners) listener(); }
  get(id: string | null) { return this.list.find((draft) => draft.id === id); }
  /** The new note they're on, blank or not. The Note button and the computer's Timeline both write in it. */
  get current() { return this.list.find((draft) => !draft.was && !draft.savedAt); }
  /** Whether anything hasn't reached the app. */
  get waiting() { return this.dirty.size > 0 || this.gone.size > 0 || !!this.keeping || this.saving.size > 0; }

  // Writing

  /** The new note to write in: the one they haven't finished, or a blank one about this. */
  begin(source: SourceBrief | null) {
    const on = this.current;
    if (on && written(on)) return on.id;
    if (on) { if (on.source?.id !== source?.id || on.chosen) this.set(on.id, { source, chosen: false }); return on.id; }
    return this.add({ was: null, source });
  }
  /** Go on with one. If it was on its way, or didn't get there, it's being written again. */
  reopen(id: string) {
    if (this.get(id)?.savedAt) this.set(id, { savedAt: null });
    return id;
  }
  /** Change a note: what they'd already begun, or as it is now. */
  edit({ source, ...note }: NoteWithSource) {
    if (this.get(note.id)) return this.reopen(note.id);
    return this.add({ id: note.id, was: note, source, mine: note.mine, theirs: note.theirs, quoting: !!note.theirs || !!note.photoId, page: note.page, photoId: note.photoId });
  }
  private add(draft: Partial<Draft>) {
    const made: Draft = { id: crypto.randomUUID(), was: null, source: null, mine: "", theirs: "", quoting: false, page: null, photoId: null, savedAt: null, problem: "", chosen: false, rev: 0, ...draft };
    this.list = [made, ...this.list];
    this.tell(true);
    return made.id;
  }
  /** What they typed or chose. `words` says the words changed some other way: talking, a photo, or moving them. */
  change(id: string, changes: Partial<Draft> | ((now: Draft) => Partial<Draft>), words = false) {
    const now = this.get(id);
    if (!now) return;
    const next = typeof changes === "function" ? changes(now) : changes;
    this.set(id, { problem: "", ...next, ...(words ? { rev: now.rev + 1 } : {}) });
    this.mark(id);
  }
  private set(id: string, changes: Partial<Draft>) {
    const now = this.get(id);
    if (!now) return;
    const next = { ...now, ...changes };
    this.touched.add(id);
    this.list = this.list.map((draft) => draft.id === id ? next : draft);
    this.tell(written(now) !== written(next) || now.savedAt !== next.savedAt || now.problem !== next.problem || now.source !== next.source || now.was !== next.was || now.photoId !== next.photoId || now.rev !== next.rev);
  }
  /** The photo's words, where they can be corrected before saving. */
  photoRead(photoId: string, words: string, page: string | null) {
    // One on its way gets them in the app.
    for (const draft of this.list) if (draft.photoId === photoId && !draft.theirs.trim() && !draft.savedAt)
      this.change(draft.id, { theirs: words, page, problem: draft.problem, was: draft.was && { ...draft.was, theirs: draft.was.theirs || words, page: draft.was.page ?? page } }, true);
  }
  /** A source that's been deleted leaves what's half written about it a thought of their own. */
  forgetSource(sourceId: string) { for (const draft of this.list) if (draft.source?.id === sourceId) this.change(draft.id, { source: null }); }
  /** The form closed. What's written stays, to come back to. */
  close(id: string) {
    const draft = this.get(id);
    if (!draft) return;
    // Another form may be showing it, with the words it had before.
    if (written(draft)) this.set(id, { rev: draft.rev + 1 }); else this.drop(id);
  }
  /** Saved, or thrown away. */
  drop(id: string) {
    this.remove(id);
    if (this.stored.has(id) || this.keeping) { this.gone.add(id); this.later(0); }
  }
  /** Moved to the full page. It's forgotten here once the page has it. */
  moveTo(id: string, saved: Promise<unknown>) {
    this.moving.add(id); this.remove(id);
    void saved.then(() => { this.moving.delete(id); this.drop(id); }, () => { this.moving.delete(id); });
  }
  private remove(id: string) {
    this.list = this.list.filter((draft) => draft.id !== id);
    this.dirty.delete(id); this.sent.delete(id); this.touched.add(id);
    this.tell(true);
  }

  // Keeping what's written

  private mark(id: string) {
    const draft = this.get(id);
    if (draft && written(draft)) { this.dirty.add(id); this.gone.delete(id); this.later(); }
    else { this.dirty.delete(id); if (this.stored.has(id)) { this.gone.add(id); this.later(); } }
  }
  private later(ms = 600) { if (!this.timer && !this.stopped) this.timer = setTimeout(() => { this.timer = undefined; void this.keep().catch(() => {}); }, ms); }
  /** The app's screens are gone. Opening them again starts with `load`. */
  stop() { this.stopped = true; clearTimeout(this.timer); clearTimeout(this.again); this.timer = this.again = undefined; }
  /** Keep everything now. Throws when it can't, and tries again by itself. */
  async keep(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined;
    while (this.keeping) await this.keeping.catch(() => {});
    if (!this.dirty.size && !this.gone.size) return;
    this.keeping = this.send();
    try { await this.keeping; } catch (error) { this.later(4000); throw error; } finally { this.keeping = null; }
    if (this.dirty.size || this.gone.size) return this.keep();
  }
  private async send() {
    let failed: unknown;
    for (const id of [...this.gone]) {
      this.gone.delete(id);
      try { await this.call("drop_draft", { id }); this.stored.delete(id); } catch (error) { this.gone.add(id); failed ??= error; }
    }
    for (const id of [...this.dirty]) {
      const draft = this.get(id);
      // Taken off before it's sent, so what's typed meanwhile counts as new.
      this.dirty.delete(id);
      // Too long to send in one call. The form says so.
      if (!draft || !fits(draft)) continue;
      const { source, was, mine, theirs, quoting, page, photoId, savedAt } = draft;
      try {
        const { note } = await this.call<{ note: Note | null }>("save_draft", { id, changing: !!was, sourceId: source?.id ?? null, mine, theirs, quoting, page, photoId, savedAt });
        if (note) this.arrived(id, note); else this.stored.add(id);
      } catch (error) { if (this.get(id)) this.dirty.add(id); failed ??= error; }
    }
    if (failed) throw failed;
  }
  /** It turns out to be in the notes already: the save got there and its answer didn't, or another device saved it. */
  private arrived(id: string, note: Note) {
    const draft = this.get(id), sent = this.sent.get(id);
    this.stored.delete(id);
    if (!draft || draft.was || this.saving.has(id)) return;
    if (draft.savedAt && same(note, sentOf(draft))) { this.done(id, { ...note, source: draft.source }, true); return; }
    this.became(id, note, sent);
  }
  /** What they're writing is a change to this note now. */
  private became(id: string, note: Note, sent: Sent | undefined) {
    const draft = this.get(id);
    this.set(id, { was: note, savedAt: null, problem: draft && [sent, sentOf(draft)].some((words) => words && same(note, words)) ? "" : CHANGED });
    this.mark(id);
  }
  /** What the app is keeping, from before this screen opened or from another device. */
  async load() {
    this.stopped = false;
    await this.keep().catch(() => {});
    const before = new Set(this.stored);
    this.touched.clear();
    const found = await this.call<KeptDraft[]>("read_drafts", {}).catch(() => undefined);
    if (!found) return;
    const there = new Set(found.map((kept) => kept.id));
    for (const { changed, ...kept } of found) {
      const here = this.get(kept.id);
      if ([this.touched, this.dirty, this.gone, this.saving, this.moving].some((busy) => busy.has(kept.id))) continue;
      this.stored.add(kept.id);
      if (here && here.mine === kept.mine && here.theirs === kept.theirs && here.source?.id === kept.source?.id && here.savedAt === kept.savedAt) continue;
      const draft: Draft = { ...kept, problem: changed ? CHANGED : kept.savedAt ? "It didn’t get there." : "", chosen: true, rev: (here?.rev ?? 0) + 1 };
      if (here) this.list = this.list.map((item) => item.id === draft.id ? draft : item);
      // Before a blank one, so it's what they go on with, and after one they've begun here.
      else { const at = this.list.findIndex((item) => !written(item)), end = at < 0 ? this.list.length : at; this.list = [...this.list.slice(0, end), draft, ...this.list.slice(end)]; }
    }
    // Saved or thrown away on another device.
    for (const id of before) if (!there.has(id) && !this.touched.has(id) && !this.dirty.has(id) && !this.saving.has(id)) { this.stored.delete(id); this.list = this.list.filter((draft) => draft.id !== id); }
    this.tell(true);
    this.retry();
  }

  // Saving

  /**
   * Put it in the notes. When that fails it stays here with the reason, and a new note is sent again
   * by itself. True once there's nothing left to save: what they typed while it was on its way counts.
   */
  async save(id: string, quietly = false): Promise<boolean> {
    const on = this.saving.get(id);
    if (on) {
      // Written in again while the last save was on its way.
      await on.catch(() => {});
      const left = this.get(id);
      return !left || !written(left) || this.save(id, quietly);
    }
    const saving = this.put(id, quietly).finally(() => { if (this.saving.get(id) === saving) this.saving.delete(id); });
    this.saving.set(id, saving);
    return saving;
  }
  private async put(id: string, quietly: boolean): Promise<boolean> {
    const draft = this.get(id);
    if (!draft) return true;
    const { was } = draft, sent = sentOf(draft), before = this.sent.get(id), at = draft.savedAt ?? new Date().toISOString();
    this.sent.set(id, sent);
    this.set(id, { ...(was ? {} : { savedAt: at }), ...(quietly ? {} : { problem: "" }) });
    try {
      const saved = was ? await this.update(draft, was, sent) : await this.create(draft, sent, at, before);
      const note: NoteWithSource = { ...(saved ?? { id, ...sent, page: draft.page, photoId: draft.photoId, notedAt: at, updatedAt: at, sittingId: null, position: 0 }), source: draft.source };
      this.tries = 0;
      return this.done(id, note, !was);
    } catch (error) {
      if (error instanceof Changed) this.became(id, error.now, undefined);
      else { this.set(id, { problem: problemOf(error) }); this.mark(id); if (!was) this.sendAgain(); }
      throw error;
    }
  }
  private done(id: string, note: NoteWithSource, isNew: boolean) {
    // A changed one is in the lists already, where it belongs.
    this.fresh = isNew ? [note, ...this.fresh.filter((item) => item.id !== id)] : this.fresh.map((item) => item.id === id ? note : item);
    const now = this.get(id);
    const { source: _source, ...was } = note;
    // They pressed Save on a new one and let go, or it's a change and nothing was typed since.
    const over = !now || (same(was, sentOf(now)) && (!isNew || !!now.savedAt));
    if (over) this.drop(id);
    else { this.set(id, { was, savedAt: null, problem: "" }); this.mark(id); this.tell(true); }
    this.options.onSaved?.(note, isNew);
    return over;
  }
  private find = async (id: string) => (await this.call<{ notes: Note[] }>("list_notes", { ids: [id] })).notes[0] as Note | undefined;
  private async create(draft: Draft, sent: Sent, at: string, before: Sent | undefined): Promise<Note | null> {
    const { id, page, photoId } = draft, input = { id, ...sent, page, photoId, notedAt: at };
    if (this.options.queue) { await this.options.queue(input); return null; }
    let note: Note | undefined;
    try { note = await this.call<Note>("save_note", input); }
    catch (error) { note = await this.find(id).catch(() => undefined); if (!note) throw error; }
    if (same(note, sent)) return note;
    // It got there the time before, and they've written more since.
    if (before && same(note, before)) return this.update(draft, note, sent);
    throw new Changed(note);
  }
  private async update(draft: Draft, was: Note, sent: Sent): Promise<Note> {
    const { id, page, photoId } = draft;
    const change = { mine: sent.mine, page, sourceId: sent.sourceId, ...(sent.theirs || !photoId ? { theirs: sent.theirs } : {}), ...(was.photoId && !photoId ? { photoId: null } : {}) };
    const send = (expectedUpdatedAt: string) => this.call<Note>("update_note", { id, expectedUpdatedAt, ...change });
    try { return await send(was.updatedAt); }
    catch (error) {
      // One saved a moment ago may still be on its way, and carries this device's time until it's read back.
      // A photo's words may have arrived too. Only different words are someone else's change.
      for (let turn = 0; ; turn++) {
        const now = await this.find(id).catch(() => { throw error; });
        if (now) { if (now.mine !== was.mine || (now.theirs !== was.theirs && (was.theirs || !was.photoId))) throw new Changed(now); return send(now.updatedAt); }
        const coming = this.fresh.some((note) => note.id === id);
        // Deleted on another device. They're writing in it here, so it comes back.
        if (!coming) return this.call<Note>("save_note", { id, ...sent, page, photoId, notedAt: was.notedAt });
        if (turn > 8) throw error;
        await wait(500);
      }
    }
  }
  /** Send what's waiting to be saved again. */
  retry() {
    clearTimeout(this.again); this.again = undefined;
    for (const draft of this.list) if (draft.savedAt && draft.problem) void this.save(draft.id, true).catch(() => {});
  }
  private sendAgain() { if (!this.again && !this.stopped) this.again = setTimeout(() => { this.again = undefined; this.retry(); }, Math.min(60_000, 4000 * 2 ** this.tries++)); }

  /** The app's own lists have the ones from a while ago. */
  settle(online: boolean) {
    if (!online) return;
    const left = this.fresh.filter((note) => Date.now() - Date.parse(note.updatedAt) < FRESH_MS);
    if (left.length !== this.fresh.length) { this.fresh = left; this.tell(true); }
  }
  forgetNote(id: string) { this.fresh = this.fresh.filter((note) => note.id !== id); this.drop(id); }
}
