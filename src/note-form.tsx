import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAppClient } from "@app-builder/core/react";
import { inTheMiddle, useDesk, useDrafts } from "./desk";
import { written, type Draft } from "./drafts";
import { CameraIcon, FullIcon, PenIcon, PlusIcon, QuoteIcon } from "./icons";
import { usePhotoPicker } from "./mark-photo";
import { Cover, Editable, PhotoWords, Talk, Trouble, joined, placeCaret, stay, takesPhotos } from "./parts";
import { fits } from "./room";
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

/** Writing one note. The sheet and the computer's Timeline both use it, and what's written lives in Drafts, not here. */
export function NoteForm({ id, inline, onPicking, header }: {
  id: string; inline?: boolean; onPicking?(picking: boolean): void;
  /** Draws the top of the sheet around the Save button. */
  header?(save: React.ReactNode, fullPage: React.ReactNode): React.ReactNode;
}) {
  const client = useAppClient(), { drafts, saveNote, deleteNote, toFullPage, addPhoto, photos, listening } = useDesk();
  const now = useCallback(() => drafts.get(id), [drafts, id]);
  const draft = useSyncExternalStore(drafts.subscribe, now, now);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [deleting, setDeleting] = useState(false);
  const mine = useRef<HTMLElement>(null), theirs = useRef<HTMLElement>(null), last = useRef<"mine" | "theirs">("mine");
  const change = (changes: Partial<Draft>, words = false) => { setProblem(""); drafts.change(id, changes, words); };
  const pick = (open: boolean) => { setPicking(open); onPicking?.(open); };
  const camera = usePhotoPicker((file) => { change({ photoId: addPhoto(file), quoting: true, page: null }); requestAnimationFrame(() => mine.current && placeCaret(mine.current, "end")); });
  if (!draft) return null;
  const photo = draft.photoId ? photos[draft.photoId] : undefined, long = !fits(draft);
  const ready = !long && !listening && !!(draft.mine.trim() || draft.theirs.trim() || (draft.photoId && photo?.state !== "failed"));
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true); setProblem("");
    // A change that can't be saved says why on the note itself.
    try { await saveNote(id); } catch { /* it's in draft.problem */ } finally { setBusy(false); }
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
  if (picking) return <SourcePicker title="What’s it about?" onBack={() => pick(false)} onPick={(source) => { change({ source, chosen: true }); pick(false); }} />;
  const waiting = !!draft.photoId && !draft.theirs.trim();
  const saveButton = <button type="button" className="pill save" {...stay} disabled={!ready || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>;
  const fullButton = draft.was ? null : <button type="button" className="tool" disabled={listening} onClick={() => toFullPage(id)}><FullIcon size={17} />Full page</button>;
  return <div className={inline ? "note-form inline" : "note-form"} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } }}>
    {header?.(saveButton, fullButton)}
    <About source={draft.source} onPick={(source) => change({ source, chosen: true })} onElse={() => pick(true)} />
    <div className="note-words" onClick={(event) => { if (event.target === event.currentTarget && mine.current) placeCaret(mine.current, "end"); }}>
      {draft.quoting && (waiting ? <PhotoWords id={draft.photoId!} onRemove={() => change({ photoId: null, quoting: false, page: null })} />
        : <div className="quoted"><blockquote className="theirs"><p><Editable ref={theirs} as="mark" value={draft.theirs} rev={draft.rev} label="The source’s words" placeholder={draft.source ? `From ${draft.source.title}` : "Their words"} onFocus={() => { last.current = "theirs"; }} onText={(text) => change({ theirs: text })} /></p></blockquote>{draft.page && <em>p. {draft.page}</em>}</div>)}
      <Editable ref={mine} className="mine" value={draft.mine} rev={draft.rev} autoFocus={!inline} label="Your note" placeholder={draft.quoting ? "What do you make of it?" : "What did you learn?"} onFocus={() => { last.current = "mine"; }} onText={(text) => change({ mine: text })} />
    </div>
    {long ? <Trouble>{draft.was ? "This is more than one note can hold. Move some of it to another note." : "This is more than one note can hold. Full page keeps it as several."}</Trouble> : (problem || draft.problem) && <Trouble>{problem || draft.problem}</Trouble>}
    <div className="tools">
      <Talk onText={(text) => {
        // They may have typed while they talked, so it joins what's there now.
        drafts.change(id, (now) => { const to = last.current === "theirs" && now.quoting && (now.theirs.trim() || !now.photoId) ? "theirs" : "mine"; last.current = to; return { [to]: joined(now[to], text) }; }, true);
        requestAnimationFrame(() => { const words = last.current === "mine" ? mine.current : theirs.current; if (words) placeCaret(words, "end"); });
      }} />
      {takesPhotos(client) && !draft.was && !draft.photoId && !draft.theirs.trim() && <button type="button" className="tool" onClick={camera.choose}><CameraIcon />Photo</button>}
      {!draft.photoId && <button type="button" className="tool" {...stay} aria-pressed={draft.quoting} onClick={quote}><QuoteIcon />Their words</button>}
      {draft.was && (deleting ? <span className="sure"><button type="button" className="tool danger" disabled={busy} onClick={async () => { setBusy(true); try { await deleteNote(draft.was!); } catch (error) { setProblem((error as Error).message); setBusy(false); } }}>Delete it</button><button type="button" className="tool" onClick={() => setDeleting(false)}>Keep it</button></span>
        : <button type="button" className="tool last" onClick={() => setDeleting(true)}>Delete</button>)}
      {inline && <span className="last">{fullButton}{saveButton}</span>}
    </div>
    {camera.screen}
  </div>;
}

/** The sheet a note is written on: over whatever they're looking at, and gone when it's saved. */
export function NoteSheet() {
  const { writing } = useDesk();
  return writing ? <Sheet key={writing} id={writing} /> : null;
}
function Sheet({ id }: { id: string }) {
  const { closeNote, throwAway } = useDesk(), drafts = useDrafts();
  const sheet = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const [picking, setPicking] = useState(false), [turn, setTurn] = useState(0);
  const draft = drafts.get(id);
  // Closing with words on it asks first. Blank, or as it was, it just closes.
  const leave = () => { const draft = drafts.get(id); if (draft && written(draft)) { (document.activeElement as HTMLElement | null)?.blur(); setAsking(true); } else closeNote(); };
  const escape = useRef(() => {});
  // Escape goes back one step at a time.
  escape.current = () => { if (picking) { setPicking(false); setTurn((now) => now + 1); } else if (asking) setAsking(false); else leave(); };
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") escape.current(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); from?.isConnected && from.focus({ preventScroll: true }); };
  }, []);
  // Saved from somewhere else, or thrown away there.
  useEffect(() => { if (!draft) closeNote(); }, [!draft, closeNote]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!draft) return null;
  return <div className="over"><div className="dim" onClick={(event) => {
    // A stray tap beside it never loses what they wrote.
    if (!written(draft)) { event.stopPropagation(); closeNote(); }
  }} /><div className="sheet" ref={sheet} role="dialog" aria-modal="true" aria-label={draft.was ? "Change this note" : "New note"}>
    <NoteForm key={turn} id={id} onPicking={setPicking} header={(save, full) => asking
      ? <div className="sheet-head asking" role="group" aria-label="Not saved yet"><b>{draft.was ? "Undo your changes?" : "Throw this note away?"}</b><button type="button" className="tool danger" onClick={() => throwAway(id)}>{draft.was ? "Undo them" : "Throw away"}</button><button type="button" className="tool" autoFocus onClick={() => setAsking(false)}>Keep writing</button></div>
      : <div className="sheet-head"><button type="button" className="cancel" onClick={leave}>Cancel</button>{full}{save}</div>} />
  </div></div>;
}
