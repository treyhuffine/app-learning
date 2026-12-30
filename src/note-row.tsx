import React from "react";
import { useDesk, useDrafts } from "./desk";
import { written, type Draft, type Drafts, type NoteWithSource } from "./drafts";
import { Cover, Trouble, Words } from "./parts";

/** One note in a list. Anywhere on it opens it, to read in full or change. */
export function NoteRow({ note, when, named = true, brief }: { note: NoteWithSource; when?: string; named?: boolean; brief?: boolean }) {
  const { editNote } = useDesk();
  const open = () => { if (!getSelection()?.toString()) editNote(note); };
  const about = [note.page ? `Page ${note.page}` : "", when ?? ""].filter(Boolean).join(", ");
  return <article className={`entry${named ? "" : " bare"}${brief ? " brief" : ""}`} onClick={(event) => { if (!(event.target as HTMLElement).closest("button, a")) open(); }}>
    {named && <Cover source={note.source} />}
    <div>{(named || about) && <p className="row-head">{named && <b>{note.source?.title ?? "You"}</b>}{about && <span>{about}</span>}</p>}
      <Words note={note} source={note.source} />
      <button type="button" className="unseen" onClick={open}>Open this note</button></div>
  </article>;
}

/** Notes they've saved that the app's own lists don't have yet, the latest first. */
export const onTheirWay = (drafts: Drafts): NoteWithSource[] => [
  ...drafts.list.filter((draft) => draft.savedAt && !draft.problem).map((draft) => ({ id: draft.id, mine: draft.mine, theirs: draft.theirs, page: draft.page, photoId: draft.photoId, notedAt: draft.savedAt!, updatedAt: draft.savedAt!, sourceId: draft.source?.id ?? null, sittingId: null, position: 0, source: draft.source })),
  ...drafts.fresh.filter((note) => !drafts.get(note.id)?.savedAt),
];
/** What they've written that isn't in the notes: one they didn't finish, or one that couldn't be saved. Everything, or what's about one source. */
export function NotSaved({ about }: { about?: string | null }) {
  const { writing } = useDesk(), drafts = useDrafts();
  const list = drafts.list.filter((draft) => written(draft) && (!draft.savedAt || draft.problem) && draft.id !== writing && (about === undefined || (draft.source?.id ?? null) === about));
  if (!list.length) return null;
  // On a computer the Timeline's own form shows the one they're on.
  return <section className="not-saved" aria-label="Not saved yet">{list.map((draft) => <NotSavedRow key={draft.id} draft={draft} here={about === undefined && draft === drafts.current} named={about === undefined} />)}</section>;
}
function NotSavedRow({ draft, here, named }: { draft: Draft; here: boolean; named: boolean }) {
  const { reopen, saveNote } = useDesk();
  return <article className={`entry brief${named ? "" : " bare"}${here ? " only-phone" : ""}`} onClick={(event) => { if (!(event.target as HTMLElement).closest("button, a")) reopen(draft); }}>
    {named && <Cover source={draft.source} />}
    <div><p className="row-head">{named && <b>{draft.source?.title ?? "You"}</b>}<span>{draft.savedAt ? "Couldn’t be saved" : draft.was ? "Changes not saved yet" : "Not saved yet"}</span></p>
      <Words note={draft} source={draft.source} />
      {draft.problem && <Trouble retry={draft.savedAt ? () => void saveNote(draft.id) : undefined}>{draft.problem}</Trouble>}
      <button type="button" className="unseen" onClick={() => reopen(draft)}>Keep writing this note</button></div>
  </article>;
}
