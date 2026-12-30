import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { PendingSaves, useAppClient } from "@app-builder/core/react";
import { count, dayOf, useHere } from "./dates";
import { useDesk } from "./desk";
import { ChevronIcon, GearIcon } from "./icons";
import { NoteForm } from "./note-form";
import { NoteRow } from "./note-row";
import { Cover, Trouble, Words } from "./parts";
import { Search } from "./search";
import type { Entry } from "./store";
import { useKept } from "./use-kept";

type Slice = { entries: Entry[]; next: string | null };

/** Everything they've learned, newest first. */
export function Timeline() {
  const client = useAppClient(), here = useHere(), { fresh } = useDesk();
  const { data, error, loading, refresh } = useKept<Slice>("list_timeline");
  const [older, setOlder] = useState<Slice[]>([]);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  useEffect(() => client.setSection({ title: "Timeline", path: "/" }), [client.setSection]);
  const known = new Set((data?.entries ?? []).map((entry) => entry.id));
  const waiting: Entry[] = fresh.filter((note) => !known.has(note.id)).map((note) => ({ id: note.id, at: note.notedAt, source: note.source, sitting: null, notes: [note], more: 0 }));
  // A new first slice can push an entry into the second, so each shows once.
  const shown = new Set<string>();
  const entries = [...waiting, ...(data?.entries ?? []), ...older.flatMap((slice) => slice.entries)].filter((entry) => !shown.has(entry.id) && shown.add(entry.id));
  const next = older.length ? older[older.length - 1].next : data?.next;
  const more = async () => {
    setBusy(true); setProblem("");
    try { const slice = await client.call<Slice>("list_timeline", { before: next }); setOlder((all) => [...all, slice]); }
    catch (error) { setProblem((error as Error).message); } finally { setBusy(false); }
  };
  // A change may be to one further down.
  const loaded = useRef(older); loaded.current = older;
  useEffect(() => {
    const again = async () => {
      const before = loaded.current;
      if (!before.length || !data?.next) return;
      const slices: Slice[] = [];
      let from: string | null = data.next;
      while (from && slices.length < before.length) { const slice: Slice = await client.call<Slice>("list_timeline", { before: from }); slices.push(slice); from = slice.next; }
      if (loaded.current === before) setOlder(slices);
    };
    const update = () => { void again().catch(() => {}); };
    window.addEventListener("app-data-changed", update);
    return () => window.removeEventListener("app-data-changed", update);
  }, [client, data?.next]);
  let day = "";
  return <div className="screen">
    <header className="screen-head"><h1>Timeline</h1><Link to="/settings" className="round only-phone" aria-label="Settings"><GearIcon size={22} /></Link></header>
    <Search placeholder="Search your notes">
      <Composer />
      <div className="slow"><PendingSaves /></div>
      {error && !data && <Trouble retry={() => void refresh()}>{error}</Trouble>}
      {here && entries.map((entry) => { const on = dayOf(entry.at), first = on !== day; day = on; return <React.Fragment key={entry.id}>{first && <h2 className="day">{on}</h2>}<TimelineEntry entry={entry} /></React.Fragment>; })}
      {here && !loading && !error && !entries.length && <Start />}
      {problem && <Trouble retry={() => void more()}>{problem}</Trouble>}
      {here && next && <More busy={busy} onMore={() => void more()} />}
    </Search>
  </div>;
}
/** The next stretch loads as they near the end. The button is there for when it can't. */
function More({ busy, onMore }: { busy: boolean; onMore(): void }) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!button || busy) return;
    const watch = new IntersectionObserver(([seen]) => { if (seen.isIntersecting) onMore(); }, { rootMargin: "600px" });
    watch.observe(button);
    return () => watch.disconnect();
  }, [button, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  return <button type="button" className="more" ref={setButton} disabled={busy} onClick={onMore}>{busy ? "Loading…" : "Show older notes"}</button>;
}
function Start() {
  return <div className="start"><h2>What did you learn today?</h2><p>Write one thing from a book, a podcast or your own head. It’s here whenever you want it back.</p></div>;
}
function TimelineEntry({ entry }: { entry: Entry }) {
  const { page, showPage } = useDesk();
  if (!entry.sitting) return <NoteRow brief note={{ ...entry.notes[0], source: entry.source }} />;
  const { sitting, source, notes, more } = entry, open = page?.id === sitting.id;
  const inside = <><Cover source={source} /><div><p className="row-head"><b>{source?.title ?? "You"}</b><span>{open ? "Still open" : sitting.minutes ? count(sitting.minutes, "minute") : ""}</span></p>
    {notes.map((note) => <Words key={note.id} note={note} source={source} />)}
    {more > 0 && <p className="row-more">{more} more<ChevronIcon size={16} /></p>}</div></>;
  if (open) return <article className="entry tap glance" onClick={(event) => { if (!(event.target as HTMLElement).closest("button")) showPage(); }}>{inside}<button type="button" className="unseen" onClick={showPage}>Go back to this page</button></article>;
  // A page about nothing in particular has no other place, so it's all here, each note to open on its own.
  if (!source) return <article className="entry"><Cover source={null} /><div><p className="row-head"><b>You</b>{sitting.minutes && <span>{count(sitting.minutes, "minute")}</span>}</p>{notes.map((note) => <Inner key={note.id} note={note} />)}</div></article>;
  return <Link className="entry tap glance" to={`/sources/${source.id}`}>{inside}</Link>;
}
function Inner({ note }: { note: Entry["notes"][number] }) {
  const { editNote } = useDesk();
  return <div className="inner" onClick={(event) => { if (!(event.target as HTMLElement).closest("button") && !getSelection()?.toString()) editNote({ ...note, source: null }); }}><Words note={note} source={null} /><button type="button" className="unseen" onClick={() => editNote({ ...note, source: null })}>Open this note</button></div>;
}
/** On a computer there's room to write right here. A phone has the Note button. */
function Composer() {
  const { newDraft, library, resting } = useDesk(), here = useHere();
  const [start, setStart] = useState(() => resting.current ?? newDraft());
  const [turn, setTurn] = useState(0);
  // What it's about waits for the library, once.
  useEffect(() => { if (library && !resting.current) { setStart(newDraft()); setTurn((now) => now + 1); } }, [!library]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!here) return <div className="composer" />;
  return <div className="composer"><NoteForm key={turn} inline start={start} onDraft={(draft) => { resting.current = draft.mine.trim() || draft.theirs.trim() || draft.photoId ? draft : null; }} onSaved={() => { resting.current = null; setStart(newDraft()); setTurn((now) => now + 1); }} /></div>;
}
