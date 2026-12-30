import React, { useEffect, useRef, useState } from "react";
import { useAppClient } from "@app-builder/core/react";
import { inTheMiddle, useDesk, type Draft } from "./desk";
import { CameraIcon, FullIcon, PenIcon, PlusIcon, QuoteIcon } from "./icons";
import { usePhotoPicker } from "./mark-photo";
import { Cover, Editable, PhotoWords, Talk, Trouble, joined, placeCaret, stay } from "./parts";
import { SourcePicker } from "./source-picker";
import type { SourceBrief } from "./store";

/** What a note is about: what they're in the middle of, their own thoughts, or anything else. */
function About({ source, onPick, onElse }: { source: SourceBrief | null; onPick(source: SourceBrief | null): void; onElse(): void }) {
  const { library } = useDesk();
  const near: SourceBrief[] = library?.sources.filter(inTheMiddle).slice(0, 4) ?? [];
  // In place, so the chips don't jump when another is tapped. One from further back goes first.
  const chips = source && !near.some((item) => item.id === source.id) ? [source, ...near] : near;
  return <div className="about" role="group" aria-label="What it’s about">
    {chips.map((item) => <button type="button" key={item.id} {...stay} aria-pressed={item.id === source?.id} onClick={() => onPick(item)}><Cover source={item} size="chip" /><span>{item.title}</span></button>)}
    <button type="button" {...stay} aria-pressed={!source} onClick={() => onPick(null)}><PenIcon size={17} />My thoughts</button>
    <button type="button" onClick={onElse}><PlusIcon size={17} />Something else</button>
  </div>;
}

/** Writing one note. The sheet and the computer's Timeline both use it. */
export function NoteForm({ start, onSaved, onDraft, inline, header }: {
  start: Draft; onSaved?(): void; inline?: boolean;
  /** Every change, so what's written survives leaving the screen. */
  onDraft?(draft: Draft): void;
  /** Draws the top of the sheet around the Save button. */
  header?(save: React.ReactNode, fullPage: React.ReactNode): React.ReactNode;
}) {
  const client = useAppClient(), { saveNote, deleteNote, startPage, addPhoto, photos } = useDesk();
  const [draft, setDraft] = useState(start);
  const [rev, setRev] = useState(0);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(start.problem);
  const [deleting, setDeleting] = useState(false);
  const mine = useRef<HTMLElement>(null), theirs = useRef<HTMLElement>(null), last = useRef<"mine" | "theirs">("mine");
  const change = (changes: Partial<Draft>, words = false) => { setDraft((now) => ({ ...now, ...changes })); setProblem(""); if (words) setRev((now) => now + 1); };
  const photo = draft.photoId ? photos[draft.photoId] : undefined;
  // A photo's words come in where they can be corrected before saving.
  useEffect(() => {
    if (photo?.state !== "done") return;
    setDraft((now) => now.photoId === photo.id && !now.theirs.trim() ? { ...now, theirs: photo.words, page: photo.page } : now);
    setRev((now) => now + 1);
  }, [photo]);
  const told = useRef(onDraft); told.current = onDraft;
  useEffect(() => { told.current?.(draft); }, [draft]);
  const pick = usePhotoPicker((file) => { change({ photoId: addPhoto(file), quoting: true, page: null }); requestAnimationFrame(() => mine.current && placeCaret(mine.current, "end")); });
  const ready = !!(draft.mine.trim() || draft.theirs.trim() || (draft.photoId && photo?.state !== "failed"));
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setProblem("");
    try { await saveNote(draft); onSaved?.(); }
    catch (error) { setProblem((error as Error).message || "Please try again."); }
    finally { setBusy(false); }
  };
  const fullPage = () => {
    const words = [];
    if (draft.theirs.trim() || draft.photoId) words.push({ theirs: draft.theirs, page: draft.page, photoId: draft.photoId });
    words.push({ mine: draft.mine });
    startPage(draft.source, draft.mine.trim() || words.length > 1 ? words : []);
    onSaved?.();
  };
  const quote = () => {
    // What they've typed turns out to be the source's words, or the other way around.
    if (!draft.quoting) change({ quoting: true, theirs: draft.mine, mine: "" }, true);
    else if (!draft.mine.trim()) change({ quoting: false, mine: draft.theirs, theirs: "" }, true);
    else if (!draft.theirs.trim()) change({ quoting: false });
    else return;
    last.current = draft.quoting ? "mine" : "theirs";
    requestAnimationFrame(() => { const to = last.current === "theirs" ? theirs.current : mine.current; if (to) placeCaret(to, "end"); });
  };
  if (picking) return <SourcePicker title="What’s it about?" onBack={() => setPicking(false)} onPick={(source) => { change({ source }); setPicking(false); }} />;
  const waiting = !!draft.photoId && !draft.theirs.trim();
  const saveButton = <button type="button" className="pill save" {...stay} disabled={!ready || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>;
  const fullButton = draft.was ? null : <button type="button" className="tool" onClick={fullPage}><FullIcon size={17} />Full page</button>;
  return <div className={inline ? "note-form inline" : "note-form"} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } }}>
    {header?.(saveButton, fullButton)}
    <About source={draft.source} onPick={(source) => change({ source })} onElse={() => setPicking(true)} />
    <div className="note-words" onClick={(event) => { if (event.target === event.currentTarget && mine.current) placeCaret(mine.current, "end"); }}>
      {draft.quoting && (waiting ? <PhotoWords id={draft.photoId!} onRemove={() => change({ photoId: null, quoting: false, page: null })} />
        : <div className="quoted"><blockquote className="theirs"><p><Editable ref={theirs} as="mark" value={draft.theirs} rev={rev} label="The source’s words" placeholder={draft.source ? `From ${draft.source.title}` : "Their words"} onFocus={() => { last.current = "theirs"; }} onText={(text) => change({ theirs: text })} /></p></blockquote>{draft.page && <em>p. {draft.page}</em>}</div>)}
      <Editable ref={mine} className="mine" value={draft.mine} rev={rev} autoFocus={!inline} label="Your note" placeholder={draft.quoting ? "What do you make of it?" : "What did you learn?"} onFocus={() => { last.current = "mine"; }} onText={(text) => change({ mine: text })} />
    </div>
    {problem && <Trouble>{problem}</Trouble>}
    <div className="tools">
      <Talk onText={(text) => { const to = last.current === "theirs" && draft.quoting && !waiting ? "theirs" : "mine"; change({ [to]: joined(draft[to], text) }, true); requestAnimationFrame(() => { const words = to === "mine" ? mine.current : theirs.current; if (words) placeCaret(words, "end"); }); }} />
      {client.can.addPhotos && !draft.was && !draft.photoId && !draft.theirs.trim() && <button type="button" className="tool" onClick={pick.choose}><CameraIcon />Photo</button>}
      {!draft.photoId && <button type="button" className="tool" {...stay} aria-pressed={draft.quoting} onClick={quote}><QuoteIcon />Their words</button>}
      {draft.was && (deleting ? <span className="sure"><button type="button" className="tool danger" disabled={busy} onClick={async () => { setBusy(true); try { await deleteNote(draft.was!); onSaved?.(); } catch (error) { setProblem((error as Error).message); setBusy(false); } }}>Delete it</button><button type="button" className="tool" onClick={() => setDeleting(false)}>Keep it</button></span>
        : <button type="button" className="tool last" onClick={() => setDeleting(true)}>Delete</button>)}
      {inline && <span className="last">{fullButton}{saveButton}</span>}
    </div>
    {pick.screen}
  </div>;
}

/** The sheet a note is written on: over whatever they're looking at, and gone when it's saved. */
export function NoteSheet() {
  const { draft, closeNote } = useDesk();
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!draft) return;
    const from = document.activeElement as HTMLElement | null;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") closeNote(); };
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("keydown", escape); from?.isConnected && from.focus({ preventScroll: true }); };
  }, [draft?.id, closeNote]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!draft) return null;
  return <div className="over"><div className="dim" onClick={(event) => {
    // A stray tap beside it never loses what they wrote.
    if (!sheet.current?.querySelector(".editable")?.closest(".note-form")?.querySelector(".note-words")?.textContent?.trim()) { event.stopPropagation(); closeNote(); }
  }} /><div className="sheet" ref={sheet} role="dialog" aria-modal="true" aria-label={draft.was ? "Change this note" : "New note"}>
    <NoteForm key={draft.id + draft.problem} start={draft} header={(save, full) => <div className="sheet-head"><button type="button" className="cancel" onClick={closeNote}>Cancel</button>{full}{save}</div>} />
  </div></div>;
}
