import React, { useEffect, useState } from "react";
import { ViewCard, useAppClient } from "@app-builder/core/react";
import { dayOf } from "./dates";
import { Desk } from "./desk";
import type { NoteWithSource } from "./drafts";
import { Cover, Words } from "./parts";

/** The card show_notes draws in a chat. A note opens its book, full screen. */
export function NotesCard({ data }: { data: { title: string; notes: NoteWithSource[]; more: boolean } }) {
  const client = useAppClient();
  const [all, setAll] = useState(false);
  useEffect(() => () => client.select(null), [client.select]);
  const shown = all ? data.notes : data.notes.slice(0, 6);
  return <Desk><ViewCard title={data.title} count={data.notes.length ? `${data.notes.length}${data.more ? "+" : ""}` : undefined}>
    {shown.map((note) => <article className="entry" key={note.id}><Cover source={note.source} /><div>
      <p className="row-head"><b>{note.source?.title ?? "You"}</b><span>{[note.page ? `Page ${note.page}` : "", dayOf(note.notedAt)].filter(Boolean).join(", ")}</span></p><Words note={note} source={note.source} />
      {client.view?.canFullscreen && note.source && <button type="button" className="unseen" onClick={() => void client.openFullscreen(`/sources/${note.source!.id}`).catch(() => {})}>Open {note.source.title}</button>}</div></article>)}
    {data.notes.length > shown.length && <button type="button" className="more" onClick={() => setAll(true)}>Show {data.notes.length - shown.length} more</button>}
    {!data.notes.length && <p className="view-empty">No notes match.</p>}
  </ViewCard></Desk>;
}
