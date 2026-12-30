import React from "react";
import { useDesk, type NoteWithSource } from "./desk";
import { Cover, Words } from "./parts";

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
