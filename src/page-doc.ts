import { fits, pieces, weigh } from "./room";
import type { Note, Sitting, SourceBrief } from "./store";

/** One note on the full page: the source's words, the person's, or a photo whose words are on their way. */
export interface Block { id: string; mine: string; theirs: string; page: string | null; photoId: string | null; position: number; /** Meant for the source's words, even while it's blank. */ quoting: boolean; /** Grows when the words change some other way than by typing. */ rev: number }
export type Field = "mine" | "theirs";
export type OpenPage = { sitting: Sitting; source: SourceBrief | null; notes: Note[] };
type Call = <T>(name: string, input: Record<string, unknown>) => Promise<T>;

const STEP = 1024;
/** Hosts limit one call's size (Ri: 64 KiB), so a long page goes in parts. One note always fits in one. */
const PART = 56_000;
export const isQuote = (block: Block) => block.quoting || !!block.theirs || !!block.photoId;
const filled = (block: Block) => !!(block.mine.trim() || block.theirs.trim() || block.photoId);

/**
 * The page being written on. Typing changes it directly and React hears only about notes that come,
 * go or change some other way, so nothing ever redraws the words under the person's cursor. It saves
 * what changed shortly after each change, one save at a time, and keeps trying until they're all in.
 */
export class PageDoc {
  blocks: Block[] = [];
  version = 0;
  /** Why the latest words aren't saved yet, or empty. */
  trouble = "";
  private listeners = new Set<() => void>();
  private dirty = new Set<string>();
  private removed = new Set<string>();
  private stored = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | null = null;
  private lastFilled = false;
  /** A save was refused, so each note goes on its own until they're all in: one that can't be saved never holds up the rest. */
  private careful = false;
  /** The last note that grew too long and carries on in another. */
  split: { id: string; into: string } | null = null;

  constructor(private call: Call, public id: string, public source: SourceBrief | null, blocks: Partial<Block>[] = []) {
    this.blocks = (blocks.length ? blocks.flatMap(inParts) : [{}]).map((block, index) => this.make({ position: (index + 1) * STEP, ...block }));
    for (const block of this.blocks) if (filled(block)) this.dirty.add(block.id);
    this.lastFilled = this.filled;
    if (this.dirty.size) this.later();
  }
  static from(call: Call, page: OpenPage) {
    const doc = new PageDoc(call, page.sitting.id, page.source);
    doc.blocks = [];
    doc.take(page);
    return doc;
  }
  /** Show what the server has, when nothing here is waiting to be saved. */
  take(page: OpenPage) {
    if (this.waiting) return;
    this.source = page.source;
    const before = new Map(this.blocks.map((block) => [block.id, block]));
    const next = page.notes.map((note) => {
      const old = before.get(note.id);
      const same = old && old.mine.trim() === note.mine && old.theirs.trim() === note.theirs;
      return { id: note.id, mine: same ? old.mine : note.mine, theirs: same ? old.theirs : note.theirs, page: note.page, photoId: note.photoId, position: note.position, quoting: !!note.theirs || (!!old?.quoting && !!same), rev: old ? old.rev + (same ? 0 : 1) : 0 };
    });
    this.stored = new Set(next.map((block) => block.id));
    // The note they're about to write stays where it is.
    const begun = this.blocks.filter((block) => !filled(block) && !this.stored.has(block.id));
    const blocks = [...next, ...begun].sort((a, b) => a.position - b.position);
    const same = blocks.length === this.blocks.length && blocks.every((block, index) => { const old = this.blocks[index]; return old.id === block.id && old.rev === block.rev && old.page === block.page && old.photoId === block.photoId; });
    if (same) return;
    this.blocks = blocks.length ? blocks : [this.make({ position: STEP })];
    this.changed();
  }
  private make(block: Partial<Block>): Block {
    return { id: crypto.randomUUID(), mine: "", theirs: "", page: null, photoId: null, position: STEP, quoting: !!block.theirs, rev: 0, ...block };
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.version;
  changed() { this.version++; this.lastFilled = this.filled; for (const listener of this.listeners) listener(); }

  get filled() { return this.blocks.some(filled); }
  get waiting() { return this.dirty.size > 0 || this.removed.size > 0 || !!this.saving; }
  /** Whether anything on it has reached the app. */
  get kept() { return this.stored.size > 0; }
  at(id: string) { return this.blocks.findIndex((block) => block.id === id); }

  /** The person typed. */
  write(id: string, field: Field, text: string) {
    const block = this.blocks[this.at(id)];
    if (!block || block[field] === text) return;
    block[field] = text;
    this.mark(block);
    if (this.filled !== this.lastFilled) this.changed();
  }
  /** Words that came some other way: talking, or a photo. */
  put(id: string, words: Partial<Pick<Block, "mine" | "theirs" | "page" | "photoId" | "quoting">>) {
    const block = this.blocks[this.at(id)];
    if (!block) return;
    Object.assign(block, words); block.rev++;
    this.mark(block); this.changed();
  }
  /** Put a note in, as several when it's long. Answers with the last of them. */
  add(index: number, block: Partial<Block>) {
    let last!: Block;
    inParts(block).forEach((part, offset) => { last = this.insert(index + offset, part); });
    return last;
  }
  insert(index: number, block: Partial<Block> = {}) {
    const before = this.blocks[index - 1]?.position ?? (this.blocks[index]?.position ?? STEP * 2) - STEP * 2;
    const after = this.blocks[index]?.position ?? before + STEP * 2;
    const made = this.make({ ...block, position: (before + after) / 2 });
    this.blocks.splice(index, 0, made);
    if (filled(made)) this.mark(made);
    this.changed();
    return made;
  }
  remove(id: string) {
    const index = this.at(id);
    if (index < 0) return;
    this.blocks.splice(index, 1);
    this.dirty.delete(id);
    if (this.stored.has(id)) { this.removed.add(id); this.later(); }
    if (!this.blocks.length) this.blocks.push(this.make({ position: STEP }));
    this.changed();
  }
  changeSource(source: SourceBrief | null) {
    this.source = source;
    if (this.kept) { const first = this.blocks.find(filled); if (first) this.mark(first); }
    this.changed();
  }
  private mark(block: Block) {
    // An emptied note goes. Its place stays on the page while it's open.
    if (filled(block)) { this.dirty.add(block.id); this.removed.delete(block.id); }
    else { this.dirty.delete(block.id); if (this.stored.has(block.id)) this.removed.add(block.id); }
    this.later();
  }
  private later(wait = 700) {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.save().catch(() => {}); }, wait);
  }
  stop() { clearTimeout(this.timer); this.timer = undefined; }
  /** Save everything now. Throws when it can't, and tries again by itself. */
  async save(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined;
    while (this.saving) await this.saving.catch(() => {});
    if (!this.dirty.size && !this.removed.size) return;
    this.saving = this.send();
    try { await this.saving; }
    catch (error) {
      const said = (error as Error).message;
      if (this.trouble !== said) { this.trouble = said; this.changed(); }
      this.later(4000);
      throw error;
    } finally { this.saving = null; }
    if (this.trouble) { this.trouble = ""; this.changed(); }
    if (this.dirty.size || this.removed.size) return this.save();
  }
  private async send() {
    for (const block of this.blocks.filter((block) => this.dirty.has(block.id) && !fits(block))) this.fit(block);
    if (this.careful) return this.sendEach();
    const blocks: Block[] = [];
    let size = 0;
    for (const block of this.blocks) {
      if (!this.dirty.has(block.id)) continue;
      size += weigh(block.mine) + weigh(block.theirs) + 300;
      if (blocks.length && (size > PART || blocks.length >= 60)) break;
      blocks.push(block);
    }
    try { await this.sendSome(blocks, [...this.removed].slice(0, 60)); }
    catch (error) { this.careful = true; throw error; }
  }
  private async sendEach() {
    let failed: unknown, inARow = 0;
    const each = async (blocks: Block[], removed: string[]) => {
      try { await this.sendSome(blocks, removed); inARow = 0; } catch (error) { failed ??= error; inARow++; }
    };
    for (const id of [...this.removed]) if (inARow < 3) await each([], [id]);
    // In the order they were last tried, since one that fails goes to the back. Several in a row means it isn't the notes.
    for (const id of [...this.dirty]) { const block = this.blocks[this.at(id)]; if (block && inARow < 3) await each([block], []); }
    if (failed) throw failed;
    this.careful = false;
  }
  private async sendSome(blocks: Block[], removed: string[]) {
    // Taken off before it's sent, so what's typed meanwhile counts as new.
    for (const block of blocks) this.dirty.delete(block.id);
    for (const id of removed) this.removed.delete(id);
    try {
      await this.call("save_page", { id: this.id, sourceId: this.source?.id ?? null, removed,
        blocks: blocks.map(({ rev: _rev, quoting: _quoting, ...block }) => ({ ...block, ...(block.page === null ? { page: undefined } : {}) })) });
      for (const block of blocks) this.stored.add(block.id);
      for (const id of removed) this.stored.delete(id);
    } catch (error) {
      for (const { id } of blocks) if (this.at(id) >= 0 && filled(this.blocks[this.at(id)])) this.dirty.add(id);
      for (const id of removed) this.removed.add(id);
      throw error;
    }
  }
  /** One that grew too long carries on in the next note. */
  private fit(block: Block) {
    const [first, ...rest] = inParts(block), index = this.at(block.id);
    Object.assign(block, { mine: "", theirs: "", ...first }); block.rev++;
    rest.forEach((part, offset) => { this.split = { id: block.id, into: this.insert(index + 1 + offset, part).id }; });
    this.changed();
  }
}

/** A note as one or more that fit, the source's words first. The photo and page number stay with the first. */
function inParts(block: Partial<Block>): Partial<Block>[] {
  const { mine = "", theirs = "", ...rest } = block;
  if (fits({ mine, theirs })) return [block];
  const [first, ...others] = [...pieces(theirs).map((part) => ({ theirs: part, mine: "" })), ...pieces(mine).map((part) => ({ theirs: "", mine: part }))];
  return [{ ...rest, ...first }, ...others];
}
